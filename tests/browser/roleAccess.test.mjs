// Regressões das falhas de segurança e navegação identificadas na auditoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import vm from 'node:vm';
let browser;
before(async () => { browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/opt/google/chrome/chrome' }); });
after(async () => browser?.close());

test('nome do aluno é exibido como texto sem executar HTML na tabela', async t => {
  const source = await readFile(new URL('../../script/emprestimos.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function normalizarStatus'), source.indexOf('function formatar('));
  const page = await browser.newPage(); t.after(() => page.close());
  await page.setContent('<table><tbody id="alvo"></tbody></table>');
  await page.evaluate(code => {
    const render = new Function('tbody', 'modoDevolucao', 'filtroAtivo', code + '; return renderTabela;')(
      document.getElementById('alvo'), false, 'todos');
    render([{ nomeUsuario: '<img src="data:image/png;base64,invalida" onerror="window.__auditoriaXss=true">', status: 'EMPRESTADO' }]);
  }, code);
  assert.equal(await page.locator('#alvo img').count(), 0);
  assert.match(await page.locator('#alvo').textContent(), /<img/);
  assert.equal(await page.evaluate(() => window.__auditoriaXss), undefined);
});

test('filtro do professor preserva ativos ocultados pelo aluno e exclui devolvidos', async () => {
  const source = await readFile(new URL('../../script/emprestimos.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function normalizarStatus'), source.indexOf('function renderTabela'));
  const contexto = { filtroAtivo: 'todos', modoDevolucao: false };
  vm.createContext(contexto); vm.runInContext(code, contexto);
  const lista = contexto.obterListaFiltrada([
    { id: 'devolvido', status: 'DEVOLVIDO', visivelAluno: true },
    { id: 'ativo-oculto', status: 'EMPRESTADO', visivelAluno: false }
  ]);
  assert.equal(lista.length, 1); assert.equal(lista[0].id, 'ativo-oculto');
});

test('aluno é redirecionado ao acessar portal exclusivo de professor', async t => {
  const page = await browser.newPage(); t.after(() => page.close()); page.setDefaultTimeout(6000);
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-auth.js')) return js(`
      export const onAuthStateChanged = (auth, fn) => queueMicrotask(() => fn(auth.currentUser));
      export async function reload() {} export async function signOut() {}
    `);
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-firestore.js')) return js(`
      export const doc = () => ({});
      export async function getDocFromServer() { return { exists: () => true, data: () => ({ perfil: 'aluno', ativo: true, bloqueado: false }) }; }
    `);
    if (u.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (u.pathname === '/firebase/auth.js') return js(`export const auth = { currentUser: { uid: 'aluno', emailVerified: true, async getIdToken() {} } };`);
    if (u.pathname === '/firebase/firestore.js') return js('export const db = {};');
    try { return route.fulfill({ body: await readFile(new URL(`../..${u.pathname}`, import.meta.url)),
      contentType: u.pathname.endsWith('.js') ? 'text/javascript' : u.pathname.endsWith('.css') ? 'text/css' : 'text/html' }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://biblioteca.test/pages/telaProfessor.html');
  await page.waitForURL('**/indexTelaAluno*');
  assert.match(new URL(page.url()).pathname, /indexTelaAluno/);
  assert.equal(await page.getByText('Administração', { exact: true }).count(), 0);
});
