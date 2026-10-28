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

// HTML, PageGuard, controller, fluxo e enriquecimento reais. Somente serviços
// externos são simulados; nenhuma leitura ou escrita chega aos bancos reais.
async function pagina(t, config = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1800 } });
  page.setDefaultTimeout(4000);
  t.after(() => page.close());
  const erros = [], requests = [], estados = [];
  page.on('pageerror', error => erros.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (config.apiError && message.text().includes('status of 503')) return;
    if (config.capaOpenQuebrada && message.text().includes('404')) return;
    erros.push(message.text());
  });
  await page.addInitScript(config => {
    window.__config = config;
    window.__calls = { perfil: 0, buscar: 0, writes: 0, catalogoReads: 0, acervoReads: 0 };
    window.__records = { catalogo: config.existing ? { id: 123, titulo: 'Dom Casmurro', autores: ['Machado de Assis'] } : null, acervo: null };
  }, config);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (url.hostname === 'openlibrary.org' || url.hostname === 'brasilapi.com.br') {
      requests.push(url.href);
      estados.push(await page.locator('#search-book').evaluate(button => ({ disabled: button.disabled, text: button.textContent })));
      if (config.apiError) return route.fulfill({ status: 503, body: 'indisponível' });
      if (config.delay) await new Promise(resolve => setTimeout(resolve, config.delay));
      const livro = { title: 'Dom Casmurro', authors: [{ name: 'Machado de Assis' }], ...(config.capaOpenQuebrada ? { cover: { large: 'https://capas.test/quebrada.jpg' } } : {}) };
      const data = config.empty ? (url.pathname === '/search.json' ? { docs: [] } : {})
        : url.pathname === '/search.json' ? { docs: [{ title: livro.title, author_name: ['Machado de Assis'] }] }
        : url.hostname === 'openlibrary.org' ? { 'ISBN:9788535902778': livro }
        : { title: livro.title, authors: ['Machado de Assis'], isbn: '9788535902778', ...(config.complemento ? { cover_url: 'https://capas.test/capa.jpg', synopsis: 'Sinopse vinda da BrasilAPI' } : {}) };
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
    }
    if (url.hostname === 'capas.test' && url.pathname === '/quebrada.jpg') return route.fulfill({ status: 404, body: '' });
    if (url.hostname === 'capas.test') return route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="90"><rect width="60" height="90" fill="blue"/></svg>', contentType: 'image/svg+xml' });
    if (url.hostname === 'www.gstatic.com' && url.pathname.endsWith('/firebase-firestore.js')) return js(`
      export const doc = (...args) => args;
      export async function getDocFromServer() {
        return { exists: () => true, data: () => ({ perfil: window.__config.role || 'professor', ativo: true, bloqueado: false }) };
      }
    `);
    if (url.hostname === 'www.gstatic.com') return js(`
      export async function reload() {}
      export async function signOut(auth) { auth.currentUser = null; }

      export function onAuthStateChanged(auth, callback, error) {
        setTimeout(() => {
          // O cenário authError isola o tratamento de erro do controller do cadastro.
          if (window.__config.authError && error) return error(new Error('Falha de autenticação'));
          callback(auth.currentUser);
        }, window.__config.authDelay || 0);
      }
    `);
    if (url.hostname === 'cdn.jsdelivr.net') return route.fulfill({
      contentType: 'text/css', body: await readFile(new URL('../../style/output.css', import.meta.url), 'utf8')
    });
    if (url.hostname !== 'biblioteca.test') return route.fulfill({ body: '' });
    if (url.pathname === '/firebase/firestore.js') return js('export const db = {};');
    if (url.pathname === '/firebase/auth.js') return js(`
      export const auth = window.__auth = { currentUser: window.__config.signedOut ? null : { uid: 'professor-teste', emailVerified: true, async getIdToken() { return 'token-simulado'; } } };
    `);
    if (url.pathname === '/firebase/services/UsuarioService.js') return js(`
      export default { async obterUsuario() {
        window.__calls.perfil++;
        if (window.__config.profileError) throw new Error('Perfil indisponível');
        return { perfil: window.__config.role || 'professor' };
      } };
    `);
    if (['/firebase/services/LivroService.js', '/firebase/services/SupabaseLivroService.js'].includes(url.pathname)) return js(`
      export default {
        async buscarDuplicados() { return window.__records.catalogo ? [window.__records.catalogo] : []; },
        async existeNoAcervo() { return false; },
        async criarLivro(livro) {
          window.__calls.writes++;
          if (window.__config.insertError) throw Object.assign(new Error('Permissão de inserção recusada'), { code: '42501' });
          if (window.__config.insertUncertain) throw new Error('Resposta de rede perdida');
          return window.__records.catalogo = { ...livro, id: 123 };
        },
        async adicionarAoAcervo(dados) {
          window.__calls.writes++;
          if (window.__config.savePending) await new Promise(resolve => { window.__releaseSave = resolve; });
          if (window.__config.acervoError) throw new Error('Não foi possível vincular ao Firebase');
          window.__records.acervo = { id: 'doc-123', supabaseId: dados.supabaseId, quantidadeTotal: dados.quantidade, ativo: true };
        },
        async buscarPorId() {
          window.__calls.catalogoReads++;
          if (window.__config.catalogoReadError) throw new Error('Consulta ao catálogo indisponível');
          return window.__records.catalogo;
        },
        async buscarRegistroAcervo(id, options) {
          window.__calls.acervoReads++;
          if (!options.exigirServidor) throw new Error('Verificação deve exigir resposta do servidor');
          if (window.__config.acervoReadError) throw new Error('Consulta ao Firebase indisponível');
          return window.__records.acervo;
        }
      };
    `);
    try {
      let body = await readFile(new URL(`../..${url.pathname}`, import.meta.url), 'utf8');
      if (url.pathname === '/script/bookRegistration.js') body += `
        const buscarOriginal = BookRegistration.prototype.buscar;
        BookRegistration.prototype.buscar = function (...args) {
          window.__calls.buscar++;
          return buscarOriginal.apply(this, args);
        };
      `;
      return route.fulfill({ contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/html', body });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://biblioteca.test/pages/addLivros.html');
  if (config.role === 'aluno') {
    await page.waitForURL('**/indexTelaAluno*');
    return { page, requests };
  }
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-loading'));
  await page.locator('#add-titulo').fill('Dom Casmurro');
  await page.locator('#add-autor').fill('Machado de Assis');
  t.after(() => assert.deepEqual(erros, [], 'Console e módulos sem erros'));
  return { page, requests, estados, button: page.locator('#search-book'), calls: () => page.evaluate(() => window.__calls) };
}

for (const isbn of ['', '9788535902778']) for (const acao of ['click', 'Enter']) {
  test(`professor: ${acao}, ${isbn ? 'com' : 'sem'} ISBN dispara uma busca e abre prévia`, async t => {
    const x = await pagina(t, { delay: 1200 });
    assert.equal(await x.button.isEnabled(), true);
    await x.page.locator('#add-isbn').fill(isbn);
    await x.page.evaluate(() => {
      window.__events = [];
      const button = document.querySelector('#search-book');
      document.addEventListener('click', event => {
        if (event.target === button) window.__events.push(`captura: disabled=${button.disabled}`);
      }, true);
      button.addEventListener('click', () => window.__events.push('clique no botão'));
      document.querySelector('#book-form').addEventListener('submit', () => window.__events.push('submit'));
    });
    if (acao === 'click') await x.button.click();
    else await x.page.locator('#add-autor').press('Enter');
    await x.page.waitForFunction(() => !document.querySelector('#modal-overlay').hidden);
    assert.deepEqual(await x.page.evaluate(() => window.__events), ['captura: disabled=false', 'clique no botão', 'submit']);
    assert.equal(x.estados.length, isbn ? 2 : 1, 'requisições efetivamente enviadas pelo fetch nativo');
    assert.equal(x.estados[0].disabled, true);
    assert.match(x.estados[0].text, /Buscando informações/);
    assert.equal((await x.calls()).buscar, 1);
    assert.equal((await x.calls()).perfil, 2, 'autorização inicial e antes da consulta');
    assert.equal(x.requests.length, isbn ? 2 : 1);
    assert.equal(await x.button.isEnabled(), true);
    assert.equal((await x.calls()).writes, 0);
    await x.page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), true);
    assert.equal((await x.calls()).writes, 0);
  });
}

test('perfil de aluno é redirecionado sem expor formulário de cadastro', async t => {
  const x = await pagina(t, { role: 'aluno' });
  assert.match(new URL(x.page.url()).pathname, /indexTelaAluno/);
  assert.equal(await x.page.locator('#search-book').count(), 0);
  assert.equal(x.requests.length, 0);
});

test('falha de perfil mantém bloqueio e informa erro', async t => {
  const x = await pagina(t, { profileError: true });
  assert.equal(await x.button.isDisabled(), true);
  assert.match(await x.page.locator('#book-status').textContent(), /Perfil indisponível/);
});

test('falha no observador de autenticação do cadastro exibe erro e bloqueia a busca', async t => {
  const x = await pagina(t, { authError: true });
  assert.equal(await x.button.isDisabled(), true);
  assert.match(await x.page.locator('#book-status').textContent(), /Falha de autenticação/);
  assert.equal((await x.calls()).perfil, 0);
  assert.equal(x.requests.length, 0);
});

test('PageGuard mantém o bloqueio automático dos demais botões', async t => {
  const x = await pagina(t);
  await x.page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'outro-botao'; button.textContent = 'Outro botão';
    document.body.prepend(button);
    document.addEventListener('click', event => {
      if (event.target === button) window.__outroBloqueado = button.disabled;
    }, true);
  });
  await x.page.locator('#outro-botao').click();
  assert.equal(await x.page.evaluate(() => window.__outroBloqueado), true);
  await x.page.waitForFunction(() => !document.querySelector('#outro-botao').disabled);
});

test('PageGuard e submissões repetidas não duplicam consultas nem reabilitam botão ocupado', async t => {
  const x = await pagina(t, { delay: 300 });
  await x.button.click();
  await x.page.locator('#book-form').evaluate(form => {
    form.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
    form.dispatchEvent(new SubmitEvent('submit', { cancelable: true }));
  });
  await x.page.waitForFunction(() => !document.querySelector('#modal-overlay').hidden);
  assert.equal((await x.calls()).buscar, 1);
  assert.equal(x.requests.length, 1);
});

for (const config of [{ apiError: true }, { empty: true }]) test(`sem resultados (${config.apiError ? 'erro de API' : 'não encontrado'}) permite continuar sem gravação antecipada`, async t => {
  const x = await pagina(t, config);
  await x.button.click();
  await x.page.waitForFunction(() => !document.querySelector('#modal-overlay').hidden);
  if (config.apiError) assert.match(await x.page.locator('#modal-body').textContent(), /Open Library indisponível: HTTP 503/);
  await x.page.getByRole('button', { name: 'Continuar cadastro', exact: true }).click();
  assert.equal(await x.page.locator('#modal-title').textContent(), 'Confirmação final');
  assert.equal((await x.calls()).writes, 0);
  await x.page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  assert.equal((await x.calls()).writes, 0);
});

test('perda de permissão antes da busca informa erro e restaura o botão', async t => {
  const x = await pagina(t);
  await x.page.evaluate(() => { window.__config.role = 'aluno'; });
  await x.button.click();
  await x.page.waitForFunction(() => document.querySelector('#book-status').textContent.includes('Apenas professores'));
  assert.equal(await x.button.textContent(), 'Buscar informações do livro');
  assert.equal((await x.calls()).writes, 0);
  assert.equal(x.requests.length, 0);
});

test('confirmação final revalida permissão antes de qualquer escrita', async t => {
  const x = await pagina(t, { empty: true });
  await x.button.click();
  await x.page.getByRole('button', { name: 'Continuar cadastro', exact: true }).click();
  await x.page.evaluate(() => { window.__config.role = 'aluno'; });
  await x.page.getByRole('button', { name: 'Sim, cadastrar livro', exact: true }).click();
  await x.page.waitForFunction(() => document.querySelector('#modal-body').textContent.includes('Apenas professores'));
  assert.equal((await x.calls()).writes, 0);
  assert.equal((await x.calls()).perfil, 3);
});

async function confirmar(x, quantidade = '1') {
  await x.button.click();
  await x.page.waitForFunction(() => !document.querySelector('#modal-overlay').hidden);
  if (await x.page.locator('input[name="book-candidate"]').count()) {
    await x.page.locator('input[name="book-candidate"]').first().check();
  }
  await x.page.getByRole('button', { name: /^(Continuar cadastro|Confirmar informações)$/ }).click();
  assert.equal((await x.calls()).writes, 0, 'as duas confirmações precedem qualquer escrita');
  await x.page.locator('#book-quantity').fill(quantidade);
  await x.page.getByRole('button', { name: 'Sim, cadastrar livro', exact: true }).click();
}

for (const existing of [false, true]) test(`sucesso confirmado (${existing ? 'reutilizado' : 'novo'}) permanece no modal e fecha exatamente em 5 segundos`, async t => {
  const x = await pagina(t, { empty: true, existing });
  await x.page.clock.install();
  await x.page.clock.pauseAt(new Date());
  await confirmar(x, '3');
  await x.page.waitForFunction(() => document.querySelector('#modal-title').textContent === 'Livro adicionado com sucesso!');
  const texto = await x.page.locator('#modal-body').textContent();
  for (const esperado of ['Dom Casmurro', 'Machado de Assis', '123', 'Exemplares adicionados',
    'Catálogo Supabase verificado', 'Vínculo ao acervo Firebase verificado', 'Quantidade de exemplares verificada',
    'Fechando automaticamente em 5 segundos']) assert.ok(texto.includes(esperado), esperado);
  const calls = await x.calls();
  assert.equal(calls.catalogoReads, 1); assert.equal(calls.acervoReads, 1);
  assert.equal(calls.writes, existing ? 1 : 2);
  assert.equal(await x.page.locator('#add-titulo').inputValue(), '');
  assert.equal(await x.page.locator('#book-status').textContent(), '');
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
  await x.page.clock.runFor(4999);
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
  await x.page.clock.runFor(1);
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), true);
  assert.equal(await x.button.evaluate(el => el === document.activeElement), true);
  assert.equal((await x.calls()).writes, calls.writes);
});

test('carregamento bloqueia confirmação, Escape e cliques duplicados até terminar', async t => {
  const x = await pagina(t, { empty: true, savePending: true });
  await x.page.clock.install(); await x.page.clock.pauseAt(new Date());
  await confirmar(x);
  await x.page.waitForFunction(() => typeof window.__releaseSave === 'function');
  const dialog = x.page.getByRole('dialog');
  assert.equal(await dialog.getAttribute('aria-busy'), 'true');
  assert.match(await dialog.textContent(), /Cadastrando livro/);
  assert.equal(await x.page.getByRole('button', { name: 'Sim, cadastrar livro', exact: true }).isDisabled(), true);
  await x.page.clock.runFor(31000);
  assert.equal(await x.page.getByRole('button', { name: 'Sim, cadastrar livro', exact: true }).isDisabled(), true,
    'bloqueio deve durar até o fim da operação, inclusive além do timeout global do PageGuard');
  await x.page.locator('#modal-body').evaluate(body => body.querySelector('.book-actions button:last-child').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await x.page.keyboard.press('Escape');
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
  assert.equal((await x.calls()).writes, 2);
  await x.page.evaluate(() => window.__releaseSave());
  await x.page.waitForFunction(() => document.querySelector('#modal-title').textContent === 'Livro adicionado com sucesso!');
  assert.equal((await x.calls()).writes, 2);
});

test('resultado confirmado exibe o ISBN informado', async t => {
  const x = await pagina(t);
  await x.page.locator('#add-isbn').fill('9788535902778');
  await confirmar(x);
  await x.page.waitForFunction(() => document.querySelector('#modal-title').textContent === 'Livro adicionado com sucesso!');
  assert.match(await x.page.locator('#modal-body').textContent(), /9788535902778/);
});

for (const [config, titulo, trecho] of [
  [{ insertError: true }, 'Não foi possível concluir o cadastro', 'gravação foi recusada'],
  [{ acervoError: true }, 'Não foi possível concluir o cadastro', 'mas não vinculado ao acervo Firebase'],
  [{ catalogoReadError: true }, 'Não foi possível confirmar o cadastro', 'Consulta ao catálogo indisponível'],
  [{ acervoReadError: true }, 'Não foi possível confirmar o cadastro', 'Consulta ao Firebase indisponível'],
  [{ insertUncertain: true }, 'Não foi possível confirmar o cadastro', 'resposta pode ter sido perdida']
]) test(`resultado persistente: ${Object.keys(config)[0]}`, async t => {
  const x = await pagina(t, { empty: true, ...config });
  await x.page.clock.install(); await x.page.clock.pauseAt(new Date());
  await confirmar(x);
  await x.page.waitForFunction(titulo => document.querySelector('#modal-title').textContent === titulo, titulo);
  assert.match(await x.page.locator('#modal-body').textContent(), new RegExp(trecho, 'i'));
  assert.equal(await x.page.locator('#modal-body [role="alert"]').count(), 1);
  assert.equal(await x.page.locator('#add-titulo').inputValue(), 'Dom Casmurro');
  const writes = (await x.calls()).writes;
  await x.page.clock.runFor(30000);
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
  assert.equal((await x.calls()).writes, writes);
  await x.page.getByRole('button', { name: 'Fechar', exact: true }).click();
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), true);
});

test('fechamento manual cancela timer e não fecha uma nova prévia', async t => {
  const x = await pagina(t, { empty: true });
  await x.page.clock.install(); await x.page.clock.pauseAt(new Date());
  await confirmar(x);
  await x.page.getByRole('button', { name: 'Fechar', exact: true }).click();
  await x.page.locator('#add-titulo').fill('Outro livro');
  await x.page.locator('#add-autor').fill('Outro autor');
  await x.button.click();
  await x.page.waitForFunction(() => !document.querySelector('#modal-overlay').hidden);
  await x.page.clock.runFor(10000);
  assert.equal(await x.page.locator('#modal-title').textContent(), 'Confira as informações do livro');
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
  assert.equal((await x.calls()).writes, 2);
});

test('pagehide cancela o timer do resultado', async t => {
  const x = await pagina(t, { empty: true });
  await x.page.clock.install(); await x.page.clock.pauseAt(new Date());
  await confirmar(x);
  await x.page.waitForFunction(() => document.querySelector('#modal-title').textContent === 'Livro adicionado com sucesso!');
  await x.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await x.page.clock.runFor(10000);
  assert.equal(await x.page.locator('#modal-overlay').evaluate(el => el.hidden), false);
});

test('resultado acessível no celular, foco contido e movimento reduzido', async t => {
  const x = await pagina(t, { empty: true });
  await x.page.setViewportSize({ width: 375, height: 667 });
  await x.page.emulateMedia({ reducedMotion: 'reduce' });
  await confirmar(x);
  await x.page.waitForFunction(() => document.querySelector('#modal-title').textContent === 'Livro adicionado com sucesso!');
  const dialog = x.page.getByRole('dialog');
  assert.equal(await dialog.getAttribute('aria-modal'), 'true');
  assert.equal(await dialog.getAttribute('aria-labelledby'), 'modal-title');
  assert.equal(await x.page.locator('#modal-body [role="status"]').count(), 1);
  assert.equal(await x.page.locator('.book-result').evaluate(el => getComputedStyle(el).animationName), 'none');
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 375);
  assert.ok(box.y >= 0 && box.y + box.height <= 667);
  assert.equal(await x.page.locator('#book-form').evaluate(el => el.inert), true);
  await x.page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
  await x.page.keyboard.press('Escape');
  assert.equal(await x.button.evaluate(el => el === document.activeElement), true);
});


test('prévia informa complemento da segunda API e confirmação mantém capa e sinopse', async t => {
  const x = await pagina(t, { complemento: true });
  await x.page.locator('#add-isbn').fill('9788535902778');
  await x.button.click();
  await x.page.locator('#modal-overlay').waitFor({ state: 'visible' });
  const primeiro = x.page.locator('#modal-body fieldset').first();
  assert.match(await primeiro.textContent(), /Dados complementados por BrasilAPI/);
  assert.match(await primeiro.textContent(), /Sinopse vinda da BrasilAPI/);
  await primeiro.locator('input[name="book-candidate"]').check();
  await x.page.getByRole('button', { name: 'Confirmar informações', exact: true }).click();
  assert.match(await x.page.locator('#modal-body').textContent(), /Sinopse vinda da BrasilAPI/);
  assert.equal(await x.page.locator('#modal-body img.book-cover').getAttribute('src'), 'https://capas.test/capa.jpg');
  assert.equal((await x.calls()).writes, 0);
});

test('prévia de cadastro tenta outra API quando a primeira URL de capa está quebrada', async t => {
  const x = await pagina(t, { complemento: true, capaOpenQuebrada: true });
  await x.page.locator('#add-isbn').fill('9788535902778');
  await x.button.click();
  await x.page.waitForFunction(() => {
    const img = document.querySelector('#modal-body fieldset img.book-cover');
    return img?.getAttribute('src') === 'https://capas.test/capa.jpg' && !img.hidden;
  });
  assert.equal((await x.calls()).writes, 0);
});
