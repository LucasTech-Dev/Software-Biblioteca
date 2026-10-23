import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) }); });
after(async () => { await browser?.close(); });

async function abrir(t, pagina, config = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.addInitScript(config => { window.__authError = config.authError || 'auth/operation-not-allowed'; }, config);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-auth.js')) return js(`
      async function recusar() { window.__authCalls = (window.__authCalls || 0) + 1; throw { code: window.__authError }; }
      export const createUserWithEmailAndPassword = recusar;
      export const signInWithEmailAndPassword = recusar;
      export async function deleteUser() {}
      export async function signOut() {}
      export async function sendEmailVerification() { window.__verificationCalls = (window.__verificationCalls || 0) + 1; }
      export async function reload() {}
      export function onAuthStateChanged(auth, fn) { queueMicrotask(() => fn(auth.currentUser)); }
    `);
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-firestore.js')) return js(`
      export function doc() {} export async function getDoc() {} export async function getDocFromServer() { return { exists: () => true, data: () => ({ perfil: 'aluno', ativo: true, bloqueado: false }) }; }
      export async function setDoc() {} export function serverTimestamp() {}
    `);
    if (url.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (url.pathname === '/firebase/auth.js') return js("export const auth = { currentUser: { uid: 'teste', email: 'teste@estudante.rs.gov.br', emailVerified: false, async getIdToken() {} } };");
    if (url.pathname === '/firebase/firestore.js') return js('export const db = {};');
    try {
      const body = await readFile(new URL(`../..${url.pathname}`, import.meta.url));
      return route.fulfill({ body, contentType: url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.png') ? 'image/png' : 'text/html' });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`http://biblioteca.test/pages/${pagina}.html`);
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-loading'));
  return page;
}

test('clique real em Entrar dispara autenticação e permite nova tentativa', async t => {
  const page = await abrir(t, 'login');
  await page.locator('#inp-id').fill('pessoa@educar.rs.gov.br');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#btn-entrar').click();
  await page.waitForFunction(() => window.__authCalls === 1);
  assert.equal(await page.locator('#btn-entrar').isEnabled(), true);
  await page.locator('.app-alert-modal__button').click();
  await page.locator('#btn-entrar').click();
  await page.waitForFunction(() => window.__authCalls === 2);
});

test('clique real em Criar conta preserva submit e dispara autenticação', async t => {
  const page = await abrir(t, 'cadastro');
  await page.locator('#inp-nome').fill('Professor Teste');
  await page.locator('#inp-email').fill('pessoa@educar.rs.gov.br');
  await page.locator('#inp-id').fill('123');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#inp-confirma').fill('Senha123');
  await page.locator('#btn-cadastrar').click();
  await page.waitForFunction(() => window.__authCalls === 1);
  assert.match(await page.locator('#msg-feedback').textContent(), /desativado/);
  assert.equal(await page.locator('#btn-cadastrar').isEnabled(), true);
});


test('reenvio de confirmação funciona com PageGuard e bloqueia repetição', async t => {
  const page = await abrir(t, 'verificarEmail');
  await page.locator('#btn-resend-verification').click();
  await page.waitForFunction(() => window.__verificationCalls === 1);
  assert.match(await page.locator('#verification-feedback').textContent(), /E-mail enviado/);
  assert.equal(await page.locator('#btn-resend-verification').isDisabled(), true);
});


for (const authError of ['auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/wrong-password', 'auth/user-not-found']) {
  test(`login apresenta e-mail ou senha incorretos sem depender de modal: ${authError}`, async t => {
    const page = await abrir(t, 'login', { authError });
    await page.evaluate(() => { window.showAppMessage = undefined; });
    await page.locator('#inp-id').fill('pessoa@educar.rs.gov.br');
    await page.locator('#inp-senha').fill('SenhaErrada');
    await page.locator('#btn-entrar').click();
    await page.getByRole('alert').filter({ hasText: 'E-mail ou senha incorretos.' }).waitFor();
    assert.equal(await page.locator('#inp-id').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#inp-senha').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#btn-entrar').isEnabled(), true);
    assert.equal(await page.locator('#btn-entrar').textContent(), 'Entrar');
    await page.locator('#inp-senha').fill('OutraSenha');
    assert.equal(await page.locator('#msg-feedback').textContent(), '');
    assert.equal(await page.locator('#inp-senha').getAttribute('aria-invalid'), 'false');
    await page.locator('#btn-entrar').click();
    await page.waitForFunction(() => window.__authCalls === 2);
    assert.match(await page.locator('#msg-feedback').textContent(), /E-mail ou senha incorretos/);
  });
}

test('erro inesperado também aparece no formulário quando o modal não está disponível', async t => {
  const page = await abrir(t, 'login', { authError: 'auth/erro-desconhecido' });
  await page.evaluate(() => { window.showAppMessage = undefined; });
  await page.locator('#inp-id').fill('pessoa@educar.rs.gov.br');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#btn-entrar').click();
  await page.getByRole('alert').filter({ hasText: 'Não foi possível entrar. Tente novamente.' }).waitFor();
  assert.equal(await page.locator('#btn-entrar').isEnabled(), true);
});
