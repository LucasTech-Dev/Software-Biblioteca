import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    headless: true
  });
});
after(async () => { await browser?.close(); });

async function abrirCadastro(t, config = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
  page.setDefaultTimeout(4000);
  t.after(() => page.close());
  await page.addInitScript(config => {
    window.__config = config;
    window.__authCalls = 0;
    window.__googleAuthCalls = 0;
    window.__writes = [];
    window.__providerParams = null;
    window.__signedOut = false;
  }, config);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-auth.js')) return js(`
      export async function createUserWithEmailAndPassword(auth, email, password) {
        window.__authCalls++;
        if (window.__config.authErrorCode) throw Object.assign(new Error('Firebase auth error'), { code: window.__config.authErrorCode });
        const user = {
          uid: 'cadastro-teste', email, emailVerified: window.__verified,
          async getIdToken() {},
        };
        window.__auth = auth;
        auth.currentUser = user;
        return { user };
      }
      export async function sendEmailVerification() { window.__verificationSent = true; }
      export async function deleteUser() { window.__deleted = true; }
      export class GoogleAuthProvider {
        setCustomParameters(params) { window.__providerParams = params; }
      }
      export async function signInWithPopup(auth) {
        window.__googleAuthCalls++;
        if (window.__config.authErrorCode) throw Object.assign(new Error('Firebase auth error'), { code: window.__config.authErrorCode });
        const user = {
          uid: 'professor-teste', email: window.__config.googleEmail || 'professor@educar.rs.gov.br',
          emailVerified: window.__config.googleVerified !== false, displayName: 'Professor Google',
          async getIdToken() {},
        };
        auth.currentUser = user;
        return { user };
      }
      export async function signOut(auth) { window.__signedOut = true; auth.currentUser = null; }
    `);
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-firestore.js')) return js(`
      export function doc(db, ...parts) { return { db, parts }; }
      export async function setDoc(ref, data) { window.__writes.push({ ref, data }); }
      export async function getDoc() { return { exists: () => Boolean(window.__config.existingProfile) }; }
      export function serverTimestamp() { return 'timestamp-teste'; }
    `);
    if (url.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (url.pathname === '/firebase/auth.js') return js(`export const auth = window.__auth = { currentUser: null };`);
    if (url.pathname === '/firebase/firestore.js') return js(`export const db = {};`);
    try {
      const body = await readFile(new URL(`../..${url.pathname}`, import.meta.url), 'utf8');
      const contentType = url.pathname.endsWith('.js') ? 'text/javascript'
        : url.pathname.endsWith('.css') ? 'text/css' : 'text/html';
      return route.fulfill({ contentType, body });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto('http://biblioteca.test/pages/cadastro.html');
  return page;
}

test('perfil de aluno é automático, turma aparece e perfil salvo é aluno', async t => {
  const page = await abrirCadastro(t);
  await page.locator('#inp-email').fill('aluno@estudante.rs.gov.br');
  assert.equal(await page.locator('#opt-aluno').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#opt-aluno').isDisabled(), true);
  assert.equal(await page.locator('#wrap-turma').isVisible(), true);
  assert.equal(await page.locator('#inp-turma').getAttribute('required'), '');

  await page.locator('#inp-nome').fill('Aluno Teste');
  await page.locator('#inp-id').fill('12345');
  await page.locator('#inp-turma').selectOption('1º A');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#inp-confirma').fill('Senha123');
  await page.evaluate(() => window.handleCadastro());

  const dados = await page.evaluate(() => ({ authCalls: window.__authCalls, profile: window.__writes[0]?.data }));
  assert.equal(dados.authCalls, 1);
  assert.equal(dados.profile.perfil, 'aluno');
  assert.equal(dados.profile.turma, '1º A');
  assert.equal(dados.profile.email, 'aluno@estudante.rs.gov.br');
});

test('professor cadastra com senha sem Google e envia confirmação após criar conta', async t => {
  const page = await abrirCadastro(t);
  await page.locator('#inp-email').fill('professor@educar.rs.gov.br');
  assert.equal(await page.locator('#opt-professor').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#wrap-turma').isVisible(), false);
  await page.locator('#inp-nome').fill('Professor Teste');
  await page.locator('#inp-id').fill('P-123');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#inp-confirma').fill('Senha123');
  await page.evaluate(() => window.handleCadastro());
  assert.equal(await page.evaluate(() => window.__authCalls), 1);
  assert.equal(await page.evaluate(() => window.__googleAuthCalls), 0);
  const dados = await page.evaluate(() => window.__writes[0]?.data);
  assert.equal(dados.perfil, 'professor');
  assert.equal('turma' in dados, false);
  assert.equal(await page.evaluate(() => window.__verificationSent), true);
});

test('e-mail sem domínio reconhecido não seleciona perfil nem cadastra', async t => {
  const page = await abrirCadastro(t);
  await page.locator('#inp-email').fill('pessoa@exemplo.com');
  assert.equal(await page.locator('#opt-professor').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#opt-aluno').getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => window.handleCadastro());
  assert.equal(await page.evaluate(() => window.__authCalls), 0);
});

test('erros do Firebase mostram orientação específica em vez da mensagem genérica', async t => {
  const page = await abrirCadastro(t, { authErrorCode: 'auth/operation-not-allowed' });
  await page.locator('#inp-email').fill('professor@educar.rs.gov.br');
  await page.locator('#inp-nome').fill('Professor Teste');
  await page.locator('#inp-id').fill('P-123');
  await page.locator('#inp-senha').fill('Senha123');
  await page.locator('#inp-confirma').fill('Senha123');
  await page.evaluate(() => window.handleCadastro());
  assert.match(await page.locator('#msg-feedback').textContent(), /provedor de autenticação necessário está desativado/i);
  assert.doesNotMatch(await page.locator('#msg-feedback').textContent(), /^Erro ao criar conta\.$/);
});

test('controles mostram e ocultam senha e confirmação independentemente', async t => {
  const page = await abrirCadastro(t);
  await page.locator('#toggle-senha').click();
  assert.equal(await page.locator('#inp-senha').getAttribute('type'), 'text');
  assert.equal(await page.locator('#toggle-senha').getAttribute('aria-pressed'), 'true');
  await page.locator('#toggle-senha').click();
  assert.equal(await page.locator('#inp-senha').getAttribute('type'), 'password');

  await page.locator('#toggle-confirma').click();
  assert.equal(await page.locator('#inp-confirma').getAttribute('type'), 'text');
  assert.equal(await page.locator('#toggle-confirma').getAttribute('aria-pressed'), 'true');
});
