import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { criarSimulacao } from './libraryHarness.mjs';
let env;
before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-biblioteca-permissoes', firestore: { rules: await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8') } }); });
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    for (const perfil of ['professor', 'aluno']) await setDoc(doc(ctx.firestore(), 'usuarios', perfil), { uid: perfil, email: `${perfil}@${perfil === 'professor' ? 'educar' : 'estudante'}.rs.gov.br`, perfil, ativo: true, bloqueado: false });
    await setDoc(doc(ctx.firestore(), 'configuracoes/sistema'), { maxLivrosPorAluno: 3, diasEmprestimo: 7 });
  });
});
test('aumenta e reduz o total preservando reserva e bloqueia redução abaixo do ocupado', async () => {
  const app = await criarSimulacao(env), livro = await app.cadastrar(2);
  const Q = (await app.importarServico('QuantidadeService')).default;
  app.entrar('aluno'); await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  await assert.rejects(Q.salvar(livro.id, 4), /professores/);
  app.entrar('professor'); await Q.salvar(livro.id, 4);
  let l = (await app.estado()).acervo[0];
  assert.equal(l.quantidadeDisponivel, 3); assert.equal(l.quantidadeReservada, 1);
  assert.equal(app.catalogo[0].quantidade, 4);
  await assert.rejects(Q.salvar(livro.id, 0), /não pode ser menor/);
  await Q.salvar(livro.id, 1);
  l = (await app.estado()).acervo[0]; assert.equal(l.quantidadeDisponivel, 0); assert.equal(l.quantidadeTotal, 1);
});
test('catálogo com mais de mil livros é lido integralmente e pode inicializar livro sem acervo', async () => {
  const app = await criarSimulacao(env);
  for (let id = 1; id <= 1005; id++) app.catalogo.push({ id, titulo: `Livro ${id}`, quantidade: 1, quantidade_versao: 0 });
  assert.equal((await app.LivroService.buscarCatalogo()).length, 1005);
  const Q = (await app.importarServico('QuantidadeService')).default;
  await Promise.all([Q.salvar(1005, 1), Q.salvar(1005, 1)]);
  const s = await app.estado();
  assert.equal(s.acervo.length, 1); assert.equal(s.acervo[0].quantidadeDisponivel, 1);
});
test('falha do Supabase deixa pendência persistente e salvar novamente recupera sem duplicar estoque', async () => {
  const app = await criarSimulacao(env), livro = await app.cadastrar(1);
  const Q = (await app.importarServico('QuantidadeService')).default;
  app.falharSincronizacaoQuantidade(true);
  await assert.rejects(Q.salvar(livro.id, 3), /Supabase está pendente/);
  let l = (await app.estado()).acervo[0];
  assert.equal(l.quantidadeTotal, 3); assert.equal(l.quantidadeSyncPendente, true);
  app.falharSincronizacaoQuantidade(false); await Q.salvar(livro.id, 3);
  l = (await app.estado()).acervo[0];
  assert.equal(l.quantidadeTotal, 3); assert.equal(l.quantidadeSyncPendente, false);
  assert.equal(app.catalogo[0].quantidade, 3);
});

test('lote não cria estoque nem altera quantidades quando a função do Supabase não está instalada', async () => {
  const app = await criarSimulacao(env);
  app.catalogo.push({ id: 1, titulo: 'Livro', quantidade: 1, quantidade_versao: 0 });
  app.removerRpcQuantidade(true);
  const Q = (await app.importarServico('QuantidadeService')).default;
  await assert.rejects(Q.inicializarCatalogo(), /arquivo supabase.quantidades.sql completo/);
  assert.equal((await app.estado()).acervo.length, 0);
  assert.equal(app.catalogo[0].quantidade_versao, 0);
});
