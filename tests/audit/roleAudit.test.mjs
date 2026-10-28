// Regressões dos fluxos internos: expectativas do comportamento corrigido.
import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { criarSimulacao } from '../flows/libraryHarness.mjs';
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Emulador obrigatório.');
let env;
before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-biblioteca-permissoes', firestore: {
  rules: await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8') } }); });
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    for (const perfil of ['aluno', 'professor', 'outro']) await setDoc(doc(ctx.firestore(), 'usuarios', perfil), {
      uid: perfil, email: `${perfil}@${perfil === 'professor' ? 'educar' : 'estudante'}.rs.gov.br`, nome: perfil, perfil: perfil === 'professor' ? 'professor' : 'aluno', ativo: true, bloqueado: false });
    await setDoc(doc(ctx.firestore(), 'configuracoes/sistema'), { diasEmprestimo: 7, maxLivrosPorAluno: 3 });
  });
});
const banco = uid => env.authenticatedContext(uid, { email_verified: true }).firestore();
async function preparar() {
  const app = await criarSimulacao(env), livro = await app.cadastrar(2);
  const emprestimo = await app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno' }, supabaseId: livro.id });
  const { default: Resumo } = await app.importarServico('ResumoService');
  const { default: Usuario } = await app.importarServico('UsuarioService');
  return { app, livro, emprestimo, Resumo, Usuario };
}

test('aluno envia resumo do próprio empréstimo; professor aprova e credita uma moeda sob concorrência', async () => {
  const { app, emprestimo, Resumo } = await preparar(); app.entrar('aluno');
  assert.equal(await Resumo.obterResumoPorEmprestimo(emprestimo.id), null);
  const envios = await Promise.allSettled([1, 2].map(() => Resumo.enviarResumo({ emprestimoId: emprestimo.id, alunoId: 'aluno', resumo: 'Leitura concluída.' })));
  assert.equal(envios.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await Resumo.obterResumosPorAluno('aluno')).length, 1);
  app.entrar('professor');
  const aprovacoes = await Promise.allSettled([1, 2].map(() => Resumo.aprovarResumo(emprestimo.id, 'aluno')));
  assert.equal(aprovacoes.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await getDoc(doc(banco('professor'), 'usuarios/aluno'))).data().moedas, 1);
  assert.equal((await Resumo.obterResumoPorEmprestimo(emprestimo.id)).status, 'aprovado');
});

test('regras recusam moeda avulsa, aprovação sem crédito, autoaprovação e resumo de terceiros', async () => {
  const { app, emprestimo, Resumo } = await preparar(); app.entrar('aluno');
  await Resumo.enviarResumo({ emprestimoId: emprestimo.id, alunoId: 'aluno', resumo: 'Resumo.' });
  await assertFails(updateDoc(doc(banco('aluno'), 'resumos', emprestimo.id), { status: 'aprovado', aprovadoEm: serverTimestamp() }));
  await assertFails(updateDoc(doc(banco('professor'), 'usuarios/aluno'), { moedas: 1 }));
  await assertFails(updateDoc(doc(banco('professor'), 'usuarios/aluno'), { moedas: 1, ultimoResumoPremiado: emprestimo.id }));
  await assertFails(updateDoc(doc(banco('professor'), 'resumos', emprestimo.id), { status: 'aprovado', aprovadoEm: serverTimestamp() }));
  await assertFails(getDoc(doc(banco('outro'), 'resumos', emprestimo.id)));
  await assertFails(setDoc(doc(banco('outro'), 'resumos', emprestimo.id), { alunoId: 'outro', resumo: 'Forjado' }));
  // Qualquer falha da transação impede crédito e aprovação, inclusive saldo adulterado.
  const professor = banco('professor'), batch = writeBatch(professor);
  batch.update(doc(professor, 'resumos', emprestimo.id), { status: 'aprovado', aprovadoEm: serverTimestamp() });
  batch.update(doc(professor, 'usuarios/aluno'), { moedas: 100, ultimoResumoPremiado: emprestimo.id });
  await assertFails(batch.commit());
  assert.equal((await getDoc(doc(banco('aluno'), 'resumos', emprestimo.id))).data().status, 'aguardando');
});

test('ocultar histórico é preferência pessoal, recusa registros ativos e preserva o documento operacional', async () => {
  const { app, emprestimo, Usuario } = await preparar(); app.entrar('aluno');
  await assert.rejects(Usuario.ocultarEmprestimos('aluno', [emprestimo.id]), /encerrados/);
  app.entrar('professor'); await app.EmprestimoService.registrarDevolucao(emprestimo.id);
  await Usuario.ocultarEmprestimos('professor', [emprestimo.id]);
  assert.deepEqual((await getDoc(doc(banco('professor'), 'usuarios/professor'))).data().emprestimosOcultos, [emprestimo.id]);
  assert.equal((await getDoc(doc(banco('aluno'), 'emprestimos', emprestimo.id))).data().visivelAluno, true);
  app.entrar('aluno'); await Usuario.ocultarEmprestimos('aluno', [emprestimo.id]);
  assert.deepEqual((await getDoc(doc(banco('aluno'), 'usuarios/aluno'))).data().emprestimosOcultos, [emprestimo.id]);
  await assert.rejects(Usuario.ocultarEmprestimos('professor', [emprestimo.id]), /preferências/);
});

test('aluno oculta reserva cancelada sem editar a reserva', async () => {
  const { app, livro, Usuario } = await preparar(); app.entrar('aluno');
  const reserva = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  await app.ReservaService.cancelarReserva(reserva.id); await Usuario.ocultarReservas('aluno', [reserva.id]);
  const perfil = (await getDoc(doc(banco('aluno'), 'usuarios/aluno'))).data();
  assert.deepEqual(perfil.reservasOcultas, [reserva.id]);
  assert.equal((await getDoc(doc(banco('aluno'), 'reservas', reserva.id))).data().status, 'CANCELADA');
});

test('alterar senha usa o SDK de autenticação e valida comprimento', async () => {
  const { Usuario } = await preparar();
  await assert.rejects(Usuario.alterarSenha('123'), /6 caracteres/);
  await Usuario.alterarSenha('SenhaSimulada123');
});

test('professor não empresta para aluno bloqueado ou inexistente; regras também recusam bypass', async () => {
  const { app, livro } = await preparar();
  await updateDoc(doc(banco('professor'), 'usuarios/aluno'), { bloqueado: true });
  await assert.rejects(app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno' }, supabaseId: livro.id }), /bloqueado/);
  await assert.rejects(app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'inexistente' }, supabaseId: livro.id }), /inválido/);
  await assertFails(setDoc(doc(banco('professor'), 'emprestimos/forjado'), { usuarioId: 'aluno', status: 'EMPRESTADO' }));
  assert.equal((await app.estado()).emprestimos.length, 1);
});

test('excluir empréstimo ativo é recusado no serviço e nas regras; devolução permanece possível', async () => {
  const { app, emprestimo } = await preparar();
  await assert.rejects(app.EmprestimoService.excluir(emprestimo.id), /ativos/);
  const { deleteDoc } = await import('firebase/firestore');
  await assertFails(deleteDoc(doc(banco('professor'), 'emprestimos', emprestimo.id)));
  await app.EmprestimoService.registrarDevolucao(emprestimo.id);
  const state = await app.estado(); assert.equal(state.acervo[0].quantidadeDisponivel, 2);
});
