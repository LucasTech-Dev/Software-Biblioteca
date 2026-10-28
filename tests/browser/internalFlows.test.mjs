import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) }); });
after(async () => browser?.close());
async function abrir(t, pagina, config = {}) {
  const page = await browser.newPage({ acceptDownloads: true }); page.setDefaultTimeout(7000); t.after(() => page.close());
  const erros = []; page.on('pageerror', e => erros.push(e.message));
  await page.addInitScript(config => {
    window.__config = config; window.__queries = []; window.__cancelamentos = []; window.__aprovacoes = [];
    window.__perfil = { uid: config.role || 'aluno', email: 'teste@estudante.rs.gov.br', nome: 'Aluno <Teste>', perfil: config.role || 'aluno', ativo: true, bloqueado: false };
    window.__reservas = config.reserva ? [{ id: 'reserva', usuarioId: 'aluno', supabaseId: 1, titulo: 'Livro reservado', status: 'PENDENTE' }] : [];
    window.__emprestimos = config.emprestimo ? [{ id: 'emprestimo', usuarioId: 'aluno', tituloLivro: 'Livro de leitura', nomeUsuario: '<img src=x onerror="window.__xss=true">', status: 'EMPRESTADO', visivelAluno: false, prazoEntrega: config.dataMaliciosa || null }] : [];
  }, config);
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()), js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-auth.js')) return js(`
      export const onAuthStateChanged = (auth, fn) => queueMicrotask(() => fn(auth.currentUser));
      export async function reload() {} export async function signOut() {}
      export async function updatePassword() { window.__senhaAtualizada = true; }
    `);
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-firestore.js')) return js(`
      export const collection = (db, nome) => ({ nome }); export const doc = (db, nome, id) => ({ nome, id });
      export const where = (campo, op, valor) => ({ campo, op, valor }); export const query = (ref, ...filtros) => ({ ...ref, filtros });
      export async function getDocFromServer() { return { exists: () => true, data: () => window.__perfil }; }
      export async function getDocs(ref) {
        window.__queries.push(ref);
        const dados = ref.nome === 'reservas' ? window.__reservas : window.__emprestimos;
        return { empty: !dados.length, docs: dados.map(d => ({ id: d.id, data: () => d })) };
      }
    `);
    if (u.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (u.pathname === '/firebase/auth.js') return js(`export const auth = { currentUser: { uid: window.__perfil.uid, emailVerified: true, async getIdToken() {} } };`);
    if (u.pathname === '/firebase/firestore.js') return js('export const db = {};');
    if (u.pathname === '/firebase/services/UsuarioService.js') return js(`export default {
      async obterUsuario() { return window.__perfil; }, async obterUsuarioAtual() { return window.__perfil; }, async listarTodos() { return []; },
      async ocultarEmprestimos() {}, async ocultarReservas() {}
    };`);
    if (u.pathname === '/firebase/services/EmprestimoService.js') return js(`export default {
      async listarEmprestimosProfessor() { return window.__emprestimos; }, async listarHistoricoUsuario() { return []; }
    };`);
    if (u.pathname === '/firebase/services/ReservaService.js') return js(`export default {
      async aprovarReserva(dados) { window.__aprovacoes.push(dados); window.__reservas = []; },
      async listarReservasProfessor() { return window.__reservas; }, async cancelarReserva(id) {
        window.__cancelamentos.push(id); window.__reservas.find(r => r.id === id).status = 'CANCELADA';
      }
    };`);
    if (u.pathname === '/firebase/services/ResumoService.js') return js(`export default {
      async obterResumosPorAluno() { if (window.__config.resumoError) throw new Error('Resumo indisponível'); return []; },
      async obterResumoPorEmprestimo() { return null; }
    };`);
    if (u.pathname === '/firebase/services/LivroService.js') return js(`export default { async listarAcervo() { return [{ id: 1, titulo: 'Livro', quantidadeTotal: 2 }]; } };`);
    if (u.pathname === '/firebase/services/ConfiguracaoService.js') return js(`export default {
      async obterRegras() { return { diasEmprestimo: 7, maxLivrosPorAluno: 3 }; },
      async registrarExportacao(size) { window.__tamanhoExportacao = size; }
    };`);
    if (u.pathname === '/firebase/services/logServices.js') return js(`export async function listarLogs() { return []; } export async function criarLog() {} export async function limparTodosLogs() {}`);
    try { return route.fulfill({ body: await readFile(new URL(`../..${u.pathname}`, import.meta.url)),
      contentType: u.pathname.endsWith('.js') ? 'text/javascript' : u.pathname.endsWith('.css') ? 'text/css' : 'text/html' }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`http://biblioteca.test/pages/${pagina}.html`);
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-loading'));
  t.after(() => assert.deepEqual(erros, [], 'Sem erros de execução na página'));
  return page;
}

test('aluno sem reservas vê empréstimo ativo mesmo com antiga flag de ocultação', async t => {
  const page = await abrir(t, 'meusEmprestimos', { emprestimo: true });
  await page.getByText('Livro de leitura', { exact: true }).waitFor();
  const queries = await page.evaluate(() => window.__queries);
  assert.equal(queries.length, 2); assert.ok(queries.every(q => q.filtros[0].campo === 'usuarioId'));
});

test('professor acessa seus empréstimos sem ser redirecionado pelo perfil', async t => {
  const page = await abrir(t, 'meusEmprestimos', { role: 'professor', emprestimo: true });
  await page.getByText('Livro de leitura', { exact: true }).waitFor();
  assert.match(page.url(), /meusEmprestimos/);
  const queries = await page.evaluate(() => window.__queries);
  assert.ok(queries.every(q => q.filtros[0].valor === 'professor'));
});

test('falha em resumos preserva empréstimos carregados e informa indisponibilidade', async t => {
  const page = await abrir(t, 'meusEmprestimos', { emprestimo: true, resumoError: true });
  await page.getByText('Livro de leitura', { exact: true }).waitFor();
  await page.getByText(/resumos estão indisponíveis/).waitFor();
});

test('aluno cancela reserva pendente pelo botão e a lista é atualizada', async t => {
  const page = await abrir(t, 'meusEmprestimos', { reserva: true });
  await page.getByRole('button', { name: 'Cancelar reserva', exact: true }).click();
  await page.locator('.app-confirm-accept').click();
  await page.waitForFunction(() => window.__cancelamentos.length === 1);
  await page.getByText('CANCELADA', { exact: true }).waitFor();
});

test('professor pesquisa por aluno e a tabela mantém texto seguro e ação de devolução', async t => {
  const page = await abrir(t, 'emprestimos', { role: 'professor', emprestimo: true });
  await page.locator('#searchInput').fill('img');
  assert.equal(await page.locator('tbody img').count(), 0);
  assert.match(await page.locator('tbody').textContent(), /<img/);
  await page.locator('[data-filter="devolucao"]').click();
  await page.locator('tbody tr').click();
  await page.locator('#modalDevolucao.show').waitFor();
});

test('professor libera reserva pela tela com o serviço de reservas e as datas escolhidas', async t => {
  const page = await abrir(t, 'emprestimos', { role: 'professor', reserva: true });
  await page.locator('[data-filter="esperando"]').click();
  await page.locator('tbody tr').click();
  await page.locator('#dataRetirada').fill('2026-10-28');
  await page.locator('#dataEntrega').fill('2026-11-04');
  await page.locator('#btnConfirmarModal').click();
  await page.waitForFunction(() => window.__aprovacoes.length === 1);
  const [dados] = await page.evaluate(() => window.__aprovacoes);
  assert.equal(dados.reservaId, 'reserva');
  assert.equal(dados.professorId, 'professor');
  assert.equal(dados.nomeProfessor, 'Aluno <Teste>');
  assert.equal(dados.dataRetirada.toISOString().slice(0, 10), '2026-10-28');
  assert.equal(dados.dataEntrega.toISOString().slice(0, 10), '2026-11-04');
  await page.waitForFunction(() => !document.querySelector('#modalAprovacao').classList.contains('show'));
});

test('exportação baixa JSON somente do acervo, sem perfis de usuários', async t => {
  const page = await abrir(t, 'administracao', { role: 'professor' });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#btnBackup').click()]);
  const dados = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(dados.formato, 'biblioteca-acervo'); assert.equal(dados.acervo[0].titulo, 'Livro');
  assert.equal(dados.usuarios, undefined); assert.equal(dados.emprestimos, undefined);
  assert.ok((await page.locator('body').textContent()).includes('não substitui um backup'));
});


test('datas legadas inválidas são exibidas como texto sem executar HTML', async t => {
  const payload = '<img src=x onerror="window.__xss=true">';
  const page = await abrir(t, 'meusEmprestimos', { emprestimo: true, dataMaliciosa: payload });
  await page.getByText('Livro de leitura', { exact: true }).waitFor();
  assert.equal(await page.locator('#loan-list img').count(), 0);
  assert.match(await page.locator('#loan-list').textContent(), /<img/);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
});
