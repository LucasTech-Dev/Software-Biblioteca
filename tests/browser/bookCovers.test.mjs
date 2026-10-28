import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) }); });
after(async () => { await browser?.close(); });
const book = { id: 12, supabaseId: 12, titulo: 'Dom Casmurro', autores: ['Machado de Assis'], isbn: '9788535902778', categoria: 'Literatura', capa: '' };
async function abrir(t, config = {}) {
  const page = await browser.newPage(); page.setDefaultTimeout(config.apiDelay ? 20000 : 10000); t.after(() => page.close());
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 60; c.height = 90;
    c.getContext('2d').fillRect(0, 0, 60, 90); return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await page.addInitScript(config => { window.__config = config; window.__searchCalls = 0; window.__brasilCalls = 0; window.__writes = []; }, config);
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (u.hostname === 'images.test' && ((config.brokenOpen && u.pathname === '/auto.jpg') || (config.brokenBrasil && u.pathname === '/brasil.jpg'))) return route.fulfill({ status: 404, body: '' });
    if (u.hostname === 'images.test') return route.fulfill({ body: png, contentType: 'image/png' });
    if (u.hostname === 'covers.openlibrary.org') return u.pathname.startsWith('/b/id/')
      ? route.fulfill({ body: png, contentType: 'image/png' })
      : route.fulfill({ status: 404, body: '' });
    if (u.hostname === 'openlibrary.org') {
      await page.evaluate(() => window.__searchCalls++);
      if (config.apiDelay) await new Promise(resolve => setTimeout(resolve, config.apiDelay));
      const data = u.pathname === '/api/books' ? {
        'ISBN:9788535902778': { title: book.titulo, authors: [{ name: book.autores[0] }], cover: config.noISBNCover ? {} : { large: 'https://images.test/auto.jpg' } }
      } : { docs: [{ title: book.titulo, author_name: [config.wrongAuthor ? 'Outro autor' : book.autores[0]], cover_i: 123 }] };
      if (u.pathname === '/search.json' && !config.wrongAuthor) data.docs[0].cover_i = 123;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    }
    if (u.hostname === 'brasilapi.com.br') {
      await page.evaluate(() => window.__brasilCalls++);
      return route.fulfill({ status: config.brasilCover ? 200 : 404, contentType: 'application/json', body: JSON.stringify(config.brasilCover ? { isbn: book.isbn, title: book.titulo, authors: book.autores, cover_url: 'https://images.test/brasil.jpg' } : {}) });
    }
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-auth.js')) return js(`
      export function onAuthStateChanged(auth, fn) { queueMicrotask(() => fn(auth.currentUser)); }
      export async function reload() {} export async function signOut() {}
    `);
    if (u.hostname === 'www.gstatic.com' && u.pathname.endsWith('/firebase-firestore.js')) return js(`
      export function doc() { return {}; }
      export async function getDocFromServer() { return { exists: () => true, data: () => ({ perfil: window.__config.role || 'professor', ativo: true, bloqueado: false }) }; }
    `);
    if (u.hostname === 'biblioteca.test' && u.pathname === '/assets/images/livro-sem-capa.png') return route.fulfill({ body: await readFile(new URL('../../assets/images/livro-sem-capa.png', import.meta.url)), contentType: 'image/png' });
    if (u.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (u.pathname === '/script/verifiedPageGuard.js') return js('window.PageGuard.ready();');
    if (u.pathname === '/firebase/auth.js') return js(`export const auth = { currentUser: { uid: 'teste', email: 'teste@educar.rs.gov.br', emailVerified: true, async getIdToken() {} } };`);
    if (u.pathname === '/firebase/firestore.js') return js('export const db = {};');
    if (u.pathname === '/firebase/services/LivroService.js') return js(`export default { async listarAcervo() { return [${JSON.stringify({ ...book, ...config.book })}]; } };`);
    if (u.pathname === '/firebase/services/ReservaService.js') return js('export default { async solicitarReserva() {} };');
    if (u.pathname === '/firebase/services/QuantidadeService.js') return js(`export default { async salvar(id, quantidade) {
      if (window.__config.quantityError) throw new Error('Quantidade não pode ser menor que os exemplares reservados.');
      window.__quantidadeSalva = { id, quantidade };
    } };`);
    if (u.pathname === '/firebase/services/CapasService.js') return js(`export default { async salvar(id, imagem) {
      if (window.__config.saveError) throw { code: 'permission-denied' };
      window.__writes.push({ id, imagem });
    } };`);
    try {
      return route.fulfill({ body: await readFile(new URL(`../..${u.pathname}`, import.meta.url)), contentType: u.pathname.endsWith('.js') ? 'text/javascript' : u.pathname.endsWith('.css') ? 'text/css' : 'text/html' });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`http://biblioteca.test/pages/${config.pageName || 'acervo'}.html`);
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-loading'));
  return { page, png };
}

test('preserva imagem existente e não consulta fonte externa', async t => {
  const { page } = await abrir(t, { book: { capa: 'https://images.test/salva.jpg' } });
  await page.locator('#books-grid img[data-book-cover]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#books-grid img').getAttribute('src'), 'https://images.test/salva.jpg');
  assert.equal(await page.evaluate(() => window.__searchCalls), 0);
});

test('professor ajusta quantidade pelo acervo e aluno não recebe esse controle', async t => {
  const { page } = await abrir(t, { book: { firestoreId: 'fisico', quantidadeTotal: 2, quantidadeDisponivel: 2 } });
  await page.locator('.book-card').click();
  await page.locator('.quantity-editor summary').click();
  await page.locator('.quantity-editor input').fill('4');
  await page.getByRole('button', { name: 'Salvar quantidade', exact: true }).click();
  await page.waitForFunction(() => window.__quantidadeSalva?.quantidade === 4);
  assert.equal((await page.evaluate(() => window.__quantidadeSalva)).id, 12);
  const aluno = await abrir(t, { role: 'aluno' });
  await aluno.page.locator('.book-card').click();
  await aluno.page.getByRole('button', { name: 'Reservar Livro' }).waitFor();
  assert.equal(await aluno.page.locator('.quantity-editor').count(), 0);
});

test('redução recusada informa o motivo e permite corrigir sem confirmar sucesso', async t => {
  const { page } = await abrir(t, { quantityError: true });
  await page.locator('.book-card').click();
  await page.locator('.quantity-editor summary').click();
  await page.locator('.quantity-editor input').fill('0');
  const save = page.getByRole('button', { name: 'Salvar quantidade', exact: true });
  await save.click();
  await page.locator('.quantity-editor [role="status"]').getByText(/não pode ser menor/).waitFor();
  assert.equal(await save.isDisabled(), false);
  assert.equal(await page.evaluate(() => window.__quantidadeSalva), undefined);
});

test('falha da imagem por ISBN recupera capa alternativa e reutiliza cache no modal', async t => {
  const { page } = await abrir(t);
  await page.locator('#books-grid img').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#books-grid img').getAttribute('src'), 'https://images.test/auto.jpg');
  await page.locator('.book-card').click();
  await page.locator('#modal-body .modal-cover img').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.__searchCalls), 1);
});

test('não usa capa de outro autor e mantém catálogo utilizável', async t => {
  const { page } = await abrir(t, { book: { isbn: '' }, wrongAuthor: true });
  await page.locator('#books-grid img').waitFor({ state: 'visible' });
  assert.match(await page.locator('#books-grid img').getAttribute('src'), /assets\/images\/livro-sem-capa.png$/);
  assert.equal(await page.locator('#books-grid img').getAttribute('alt'), 'Imagem padrão para livro sem capa');
  await page.locator('.book-card').click();
  assert.equal(await page.locator('#modal-overlay').evaluate(el => el.classList.contains('open')), true);
});

test('professor envia arquivo com prévia e salva capa compartilhada sem alterar estoque', async t => {
  const { page, png } = await abrir(t, { book: { capa: 'https://images.test/salva.jpg' } });
  await page.locator('.book-card').click();
  await page.locator('.cover-editor summary').click();
  await page.locator('input[name="arquivo"]').setInputFiles({ name: 'capa.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => document.querySelector('.cover-editor-preview').naturalWidth > 5);
  await page.locator('.cover-editor button').click();
  await page.waitForFunction(() => window.__writes.length === 1);
  const write = await page.evaluate(() => window.__writes[0]);
  assert.equal(write.id, 12);
  assert.match(write.imagem, /^data:image\/jpeg;base64,/);
  assert.ok(write.imagem.length <= 240000);
  assert.match(await page.locator('.cover-editor-status').textContent(), /Capa salva/);
  assert.equal(await page.locator('#books-grid img').getAttribute('src'), write.imagem);
});

test('aluno não recebe controles de edição', async t => {
  const { page } = await abrir(t, { role: 'aluno', book: { capa: 'https://images.test/salva.jpg' } });
  await page.locator('.book-card').click();
  assert.equal(await page.locator('.cover-editor').isVisible(), false);
  assert.equal(await page.evaluate(() => window.__writes.length), 0);
});

test('falha ao salvar informa o erro sem substituir capa existente', async t => {
  const { page } = await abrir(t, { saveError: true, book: { capa: 'https://images.test/salva.jpg' } });
  await page.locator('.book-card').click();
  await page.locator('.cover-editor summary').click();
  await page.locator('input[name="url"]').fill('https://images.test/nova.jpg');
  await page.waitForFunction(() => document.querySelector('.cover-editor-preview').naturalWidth > 5);
  await page.locator('.cover-editor button').click();
  await page.waitForFunction(() => document.querySelector('.cover-editor-status').textContent.includes('não permite'));
  assert.equal(await page.locator('#books-grid img').getAttribute('src'), 'https://images.test/salva.jpg');
  assert.equal(await page.evaluate(() => window.__writes.length), 0);
});


test('livro sem ISBN recebe capa por título e autor com aviso sobre edição', async t => {
  const { page } = await abrir(t, { book: { isbn: '' } });
  const image = page.locator('#books-grid img');
  await image.waitFor({ state: 'visible' });
  assert.match(await image.getAttribute('src'), /covers.openlibrary.org\/b\/id\/123-M.jpg/);
  assert.match(await image.getAttribute('title'), /edição pode variar/);
});

test('arquivo incompatível é recusado antes de salvar', async t => {
  const { page } = await abrir(t, { book: { capa: 'https://images.test/salva.jpg' } });
  await page.locator('.book-card').click();
  await page.locator('.cover-editor summary').click();
  await page.locator('input[name="arquivo"]').setInputFiles({ name: 'capa.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await page.waitForFunction(() => document.querySelector('.cover-editor-status').textContent.includes('JPG'));
  assert.equal(await page.evaluate(() => window.__writes.length), 0);
});


test('Busca também carrega capa e oferece edição somente para professor', async t => {
  const { page } = await abrir(t, { pageName: 'busca', book: { capa: 'https://images.test/salva.jpg' } });
  const image = page.locator('#bookList img[data-book-cover]');
  await image.waitFor({ state: 'visible' });
  assert.equal(await image.getAttribute('src'), 'https://images.test/salva.jpg');
  await page.locator('#bookList .book-card').click();
  await page.locator('.cover-editor summary').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#modal-body .modal-cover img').getAttribute('src'), 'https://images.test/salva.jpg');
});


test('capa inválida da Open Library tenta BrasilAPI e reutiliza a alternativa no modal', async t => {
  const { page } = await abrir(t, { brokenOpen: true, brasilCover: true });
  const image = page.locator('#books-grid img');
  await page.waitForFunction(() => document.querySelector('#books-grid img')?.getAttribute('src') === 'https://images.test/brasil.jpg' && !document.querySelector('#books-grid img').hidden);
  assert.match(await image.getAttribute('title'), /BrasilAPI/);
  assert.equal(await page.evaluate(() => window.__brasilCalls), 1);
  const consultas = await page.evaluate(() => window.__searchCalls);
  await page.locator('.book-card').click();
  await page.locator('#modal-body img[data-book-cover]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#modal-body img[data-book-cover]').getAttribute('src'), 'https://images.test/brasil.jpg');
  assert.equal(await page.evaluate(() => window.__searchCalls), consultas);
});

test('ambas as URLs de ISBN falham e a busca por título recupera capa da obra', async t => {
  const { page } = await abrir(t, { brokenOpen: true, brasilCover: true, brokenBrasil: true });
  await page.waitForFunction(() => document.querySelector('#books-grid img')?.getAttribute('src')?.includes('/b/id/123-M.jpg') && !document.querySelector('#books-grid img').hidden);
  assert.match(await page.locator('#books-grid img').getAttribute('title'), /edição pode variar/);
});

test('resposta acima do limite antigo de oito segundos ainda carrega capa', { timeout: 25000 }, async t => {
  const { page } = await abrir(t, { apiDelay: 8500 });
  const image = page.locator('#books-grid img');
  await image.waitFor({ state: 'visible' });
  assert.equal(await image.getAttribute('src'), 'https://images.test/auto.jpg');
});
