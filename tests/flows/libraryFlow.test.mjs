import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteField, serverTimestamp, setLogLevel } from 'firebase/firestore';
import { criarSimulacao } from './libraryHarness.mjs';

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Execute por npm run test:flow. O emulador local é obrigatório.');
setLogLevel('silent');
let env;
const report = [];
before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-biblioteca-permissoes', firestore: {
    rules: await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8')
  } });
});
after(async () => {
  await writeFile('/tmp/biblioteca-validacao-fluxo.json', JSON.stringify(report, null, 2));
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [uid, perfil] of [['professor', 'professor'], ['aluno', 'aluno']]) {
      await setDoc(doc(db, 'usuarios', uid), { uid, nome: `Usuário Simulado ${perfil}`, email: `${uid}@${perfil === 'aluno' ? 'estudante' : 'educar'}.rs.gov.br`, perfil, ativo: true, bloqueado: false, matricula: 'SIMULADA', turma: '1º A' });
    }
    await setDoc(doc(db, 'configuracoes/sistema'), { diasEmprestimo: 7, maxLivrosPorAluno: 3 });
  });
});
function resumo(state) {
  const l = state.acervo[0];
  return { total: l?.quantidadeTotal ?? 0, disponiveis: l?.quantidadeDisponivel ?? 0,
    reservados: l?.quantidadeReservada ?? 0, emprestados: l?.quantidadeEmprestada ?? 0,
    reservas: state.reservas.map(r => ({ id: r.id, status: r.status })),
    emprestimos: state.emprestimos.map(e => ({ id: e.id, status: e.status })) };
}
async function executar(fn) {
  try { return { ok: true, resultado: await fn() }; }
  catch (error) { return { ok: false, erro: error.code || error.message }; }
}

test('cadastro de livro confirma catálogo e dois exemplares no acervo', async () => {
  const app = await criarSimulacao(env);
  const result = await app.cadastrar(2);
  const state = resumo(await app.estado());
  report.push({ cenario: 'Cadastro', resultado: result.estado, estado: state });
  assert.equal(result.estado, 'sucesso');
  assert.equal(app.catalogo.length, 1);
  assert.equal(state.total, 2); assert.equal(state.disponiveis, 2);
  assert.equal(state.reservados, 0); assert.equal(state.emprestados, 0);
});

test('professor reserva para si, cancela, reserva novamente, retira e devolve', async () => {
  const app = await criarSimulacao(env);
  const livro = await app.cadastrar(1);
  const primeira = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  await app.ReservaService.cancelarReserva(primeira.id);
  const reserva = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  await assert.rejects(app.ReservaService.solicitarReserva({ supabaseId: livro.id }), /reserva ativa/);
  const emprestimo = await app.ReservaService.aprovarReserva({ reservaId: reserva.id, professorId: 'professor' });
  const pessoais = await app.EmprestimoService.listarEmprestimosAluno('professor');
  assert.equal(pessoais.length, 1);
  assert.equal(pessoais[0].usuarioId, 'professor');
  await app.EmprestimoService.registrarDevolucao(emprestimo.id);
  const final = await app.estado();
  assert.equal(final.acervo[0].quantidadeDisponivel, 1);
  assert.equal(final.emprestimos[0].status, 'DEVOLVIDO');
  assert.equal(final.reservas.find(r => r.id === reserva.id).status, 'CONCLUIDA');
});

test('livro legado sem campo ativo permite reserva, liberação e devolução', async () => {
  const app = await criarSimulacao(env);
  const livro = await app.cadastrar(1);
  const inicial = await app.estado();
  await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'acervo', inicial.acervo[0].id), { ativo: deleteField() }));
  app.entrar('aluno');
  const reserva = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  app.entrar('professor');
  const emprestimo = await app.ReservaService.aprovarReserva({ reservaId: reserva.id, professorId: 'professor' });
  await app.EmprestimoService.registrarDevolucao(emprestimo.id);
  const final = await app.estado();
  assert.equal(final.acervo[0].quantidadeDisponivel, 1);
  assert.equal(final.reservas[0].status, 'CONCLUIDA');
});

test('ID do catálogo gravado como texto no acervo mantém reserva e liberação', async () => {
  const app = await criarSimulacao(env);
  const livro = await app.cadastrar(1);
  const inicial = await app.estado();
  await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'acervo', inicial.acervo[0].id), { supabaseId: String(livro.id) }));
  const listagem = await app.LivroService.listarAcervo();
  assert.equal(listagem[0].firestoreId, inicial.acervo[0].id);
  app.entrar('aluno');
  const reserva = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  app.entrar('professor');
  const emprestimo = await app.ReservaService.aprovarReserva({ reservaId: reserva.id, professorId: 'professor' });
  await app.EmprestimoService.registrarDevolucao(emprestimo.id);
  assert.equal((await app.estado()).acervo[0].quantidadeDisponivel, 1);
});

test('fluxo completo: cadastro → reserva pelo aluno → retirada pelo professor → devolução', async t => {
  const app = await criarSimulacao(env);
  const cadastro = await app.cadastrar(2);
  const etapas = [{ etapa: 'Cadastro', ok: true, estado: resumo(await app.estado()) }];
  app.entrar('aluno');
  const reserva = await executar(() => app.ReservaService.solicitarReserva({ supabaseId: cadastro.id }));
  let state = await app.estado();
  etapas.push({ etapa: 'Reserva', ...reserva, estado: resumo(state) });
  // Continua auditando os efeitos parciais, caso o serviço já tenha criado
  // uma reserva antes de apresentar erro. Tudo ocorre somente no emulador.
  const criada = state.reservas[0];
  app.entrar('professor');
  if (criada) {
    const retirada = await executar(() => app.ReservaService.aprovarReserva({ reservaId: criada.id, professorId: 'professor', nomeProfessor: 'Professor Simulado', dataRetirada: '2026-10-22', dataEntrega: '2026-10-29' }));
    state = await app.estado(); etapas.push({ etapa: 'Retirada', ...retirada, estado: resumo(state) });
    if (state.emprestimos[0]) {
      const devolucao = await executar(() => app.EmprestimoService.registrarDevolucao(state.emprestimos[0].id));
      state = await app.estado(); etapas.push({ etapa: 'Devolução', ...devolucao, estado: resumo(state) });
    }
  }
  report.push({ cenario: 'Fluxo completo', etapas, operacoesRecusadas: app.operacoes.filter(o => !o.ok) });
  t.diagnostic(JSON.stringify(etapas));
  const erros = etapas.flatMap(e => [
    ...(!e.ok ? [`${e.etapa}: ${e.erro}`] : []),
    ...(e.estado.disponiveis + e.estado.reservados + e.estado.emprestados !== e.estado.total ? [`${e.etapa}: contadores de estoque não fecham`] : [])
  ]);
  assert.equal(etapas.length, 4, 'todas as etapas devem ser executadas');
  assert.deepEqual(erros, [], 'nenhuma etapa deve falhar ou deixar estoque inconsistente');
  assert.equal(state.emprestimos[0].status, 'DEVOLVIDO');
  assert.equal(state.acervo[0].quantidadeDisponivel, 2);
});

test('retirada direta sem reserva deve baixar um exemplar disponível', async t => {
  const app = await criarSimulacao(env);
  const cadastro = await app.cadastrar(2);
  const retirada = await executar(() => app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno', nome: 'Aluno Simulado' }, supabaseId: cadastro.id, professorId: 'professor' }));
  const state = resumo(await app.estado());
  report.push({ cenario: 'Retirada direta', ...retirada, estado: state });
  t.diagnostic(JSON.stringify(state));
  assert.equal(retirada.ok, true);
  assert.equal(state.disponiveis, 1, 'retirada deve reduzir disponibilidade');
  assert.equal(state.emprestados, 1);
  assert.equal(state.disponiveis + state.reservados + state.emprestados, state.total);
});

test('falha de reserva não deve deixar pedidos duplicados na repetição', async t => {
  const app = await criarSimulacao(env);
  const cadastro = await app.cadastrar(2);
  app.entrar('aluno');
  const tentativas = [];
  for (let i = 0; i < 2; i++) tentativas.push(await executar(() => app.ReservaService.solicitarReserva({ supabaseId: cadastro.id })));
  const state = resumo(await app.estado());
  report.push({ cenario: 'Repetição de reserva', tentativas, estado: state });
  t.diagnostic(JSON.stringify({ tentativas, state }));
  assert.ok(state.reservas.length <= 1, 'o mesmo aluno não deve acumular reservas pendentes duplicadas do mesmo livro');
});


test('devolução isolada mantém estoque correto e rejeita segunda devolução', async () => {
  const app = await criarSimulacao(env);
  const cadastro = await app.cadastrar(2);
  const antes = await app.estado();
  // Pré-condição controlada para testar a devolução separadamente dos erros
  // já detectados na reserva/retirada. Somente a preparação usa bypass.
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await updateDoc(doc(db, 'acervo', antes.acervo[0].id), { quantidadeDisponivel: 1, quantidadeEmprestada: 1 });
    await setDoc(doc(db, 'emprestimos/retirada-isolada'), {
      supabaseId: cadastro.id, livroId: antes.acervo[0].id, usuarioId: 'aluno',
      nomeUsuario: 'Aluno Simulado', tituloLivro: 'Livro de Validação do Fluxo',
      status: 'EMPRESTADO', criadoEm: serverTimestamp(), visivelAluno: true
    });
  });
  const primeira = await executar(() => app.EmprestimoService.registrarDevolucao('retirada-isolada'));
  const segunda = await executar(() => app.EmprestimoService.registrarDevolucao('retirada-isolada'));
  const final = await app.estado();
  const state = resumo(final);
  report.push({ cenario: 'Devolução isolada', primeira, segunda, estado: state, notificacoes: final.notificacoes.length, logs: final.logs.length });
  assert.equal(primeira.ok, true);
  assert.equal(segunda.ok, false);
  assert.match(segunda.erro, /já foi devolvido/);
  assert.equal(state.disponiveis, 2);
  assert.equal(state.emprestados, 0);
  assert.equal(state.emprestimos[0].status, 'DEVOLVIDO');
  assert.equal(final.notificacoes.length, 1);
});

test('reservas simultâneas do mesmo aluno geram apenas um pedido e uma baixa', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(2); app.entrar('aluno');
  const resultados = await Promise.allSettled(Array.from({ length: 3 }, () => app.ReservaService.solicitarReserva({ supabaseId: livro.id })));
  const state = await app.estado();
  assert.equal(resultados.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(state.reservas.length, 1); assert.equal(state.acervo[0].quantidadeDisponivel, 1);
  assert.equal(state.acervo[0].quantidadeReservada, 1);
});

test('cancelamento e recusa liberam estoque e permitem nova reserva', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(1); app.entrar('aluno');
  const primeira = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  await app.ReservaService.cancelarReserva(primeira.id);
  const segunda = await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  app.entrar('professor'); await app.ReservaService.recusarReserva(segunda.id, 'professor');
  const state = await app.estado();
  assert.equal(state.acervo[0].quantidadeDisponivel, 1); assert.equal(state.acervo[0].quantidadeReservada, 0);
  assert.deepEqual(state.reservas.map(r => r.status).sort(), ['CANCELADA', 'RECUSADA']);
});

test('retiradas e devoluções concorrentes não duplicam o último exemplar', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(1);
  const resultados = await Promise.allSettled([1, 2].map(() => app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno' }, supabaseId: livro.id, professorId: 'professor' })));
  assert.equal(resultados.filter(r => r.status === 'fulfilled').length, 1);
  let state = await app.estado(); assert.equal(state.emprestimos.length, 1);
  const devolucoes = await Promise.allSettled([1, 2].map(() => app.EmprestimoService.registrarDevolucao(state.emprestimos[0].id)));
  assert.equal(devolucoes.filter(r => r.status === 'fulfilled').length, 1);
  state = await app.estado(); assert.equal(state.acervo[0].quantidadeDisponivel, 1);
  assert.equal(state.notificacoes.length, 1);
});

test('sem estoque e estoque inconsistente não deixam gravações parciais', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(1);
  await app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno' }, supabaseId: livro.id });
  app.entrar('aluno');
  await assert.rejects(app.ReservaService.solicitarReserva({ supabaseId: livro.id }), /exemplares disponíveis/);
  let state = await app.estado(); assert.equal(state.reservas.length, 0);
  await env.withSecurityRulesDisabled(async ctx => updateDoc(doc(ctx.firestore(), 'acervo', state.acervo[0].id), { quantidadeDisponivel: 1 }));
  app.entrar('professor');
  await assert.rejects(app.EmprestimoService.registrarDevolucao(state.emprestimos[0].id), /Estoque inconsistente/);
  state = await app.estado(); assert.equal(state.emprestimos[0].status, 'EMPRESTADO'); assert.equal(state.notificacoes.length, 0);
});

test('aprovação simultânea cria um único empréstimo e devolução permite reservar novamente', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(2); app.entrar('aluno');
  const reserva = await app.ReservaService.solicitarReserva({ supabaseId: livro.id }); app.entrar('professor');
  const aprovadas = await Promise.allSettled([1, 2].map(() => app.ReservaService.aprovarReserva({ reservaId: reserva.id, professorId: 'professor' })));
  assert.equal(aprovadas.filter(r => r.status === 'fulfilled').length, 1);
  let state = await app.estado(); assert.equal(state.emprestimos.length, 1);
  assert.equal(state.acervo[0].quantidadeDisponivel, 1); assert.equal(state.acervo[0].quantidadeReservada, 0);
  await app.EmprestimoService.registrarDevolucao(state.emprestimos[0].id);
  app.entrar('aluno'); await app.ReservaService.solicitarReserva({ supabaseId: livro.id });
  state = await app.estado(); assert.equal(state.reservas.filter(r => r.status === 'PENDENTE').length, 1);
});

test('limite de empréstimos resiste a retiradas simultâneas com exemplares disponíveis', async () => {
  const app = await criarSimulacao(env); const livro = await app.cadastrar(2);
  await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'configuracoes/sistema'), { maxLivrosPorAluno: 1 }));
  const resultados = await Promise.allSettled([1, 2].map(() => app.EmprestimoService.criarEmprestimo({ usuario: { uid: 'aluno' }, supabaseId: livro.id })));
  assert.equal(resultados.filter(r => r.status === 'fulfilled').length, 1);
  const state = await app.estado(); assert.equal(state.emprestimos.length, 1); assert.equal(state.acervo[0].quantidadeDisponivel, 1);
});
