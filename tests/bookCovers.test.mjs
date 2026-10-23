import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookCoverService, capaSegura, capaInicial } from '../firebase/services/BookCoverService.js';
import LivroMapper from '../firebase/services/LivroMapper.js';
const livro = { titulo: 'Dom Casmurro', autores: ['Machado de Assis'], isbn: '9788535902778' };
const url = 'https://covers.openlibrary.org/b/id/123-M.jpg';
const candidate = { titulo: livro.titulo, autores: livro.autores, isbn: livro.isbn, capa: url };
const storage = () => { const map = new Map(); return { getItem: k => map.get(k), setItem: (k, v) => map.set(k, v) }; };

test('preserva capa cadastrada e normaliza ISBN antes de montar endereço', () => {
  assert.equal(capaInicial({ ...livro, capa: url }), url);
  assert.match(capaInicial({ isbn: '0-306-40615-2' }), /9780306406157-M.jpg/);
  assert.equal(capaInicial({ isbn: 'undefined' }), '');
  assert.equal(capaInicial({ isbn: '123' }), '');
});

test('rejeita protocolos e formatos de imagens inseguros', () => {
  for (const value of ['javascript:alert(1)', 'http://site.test/capa.jpg', 'data:image/svg+xml;base64,abc', '<img>']) assert.equal(capaSegura(value), '');
  assert.ok(capaSegura('data:image/jpeg;base64,YWJjZA=='));
  assert.equal(capaSegura('data:image/jpeg;base64,' + 'A'.repeat(240000)), '');
});

test('capa manual prevalece sem alterar os exemplares ou dados bibliográficos', () => {
  const original = { id: 12, titulo: 'Livro', capa: 'https://origem.test/a.jpg' };
  const stock = { id: 'acervo', quantidadeTotal: 7 };
  const mapped = LivroMapper.mapear(original, stock, url);
  assert.equal(mapped.capa, url);
  assert.equal(mapped.quantidadeTotal, 7);
  assert.equal(mapped.titulo, 'Livro');
  assert.equal(original.capa, 'https://origem.test/a.jpg');
});

test('procura pelo ISBN e não faz busca por título se encontra capa', async () => {
  const calls = [];
  const service = new BookCoverService({ intervalMs: 0, enrichment: { async openLibrary(b) { calls.push(b); return [candidate]; } } });
  const result = await service.buscar(livro);
  assert.equal(result.url, url);
  assert.equal(result.edicaoConfirmada, true);
  assert.equal(calls.length, 1);
});

test('sem capa de ISBN busca por título e autor e informa possível variação da edição', async () => {
  const calls = [];
  const service = new BookCoverService({ intervalMs: 0, enrichment: { async openLibrary(b) {
    calls.push(b); return b.isbn ? [{ ...candidate, capa: '' }] : [{ ...candidate, isbn: null }];
  } } });
  const result = await service.buscar(livro);
  assert.equal(result.url, url);
  assert.equal(result.edicaoConfirmada, false);
  assert.equal(calls[1].isbn, '');
});

test('não escolhe capa de outro autor nem resultado ambíguo', async () => {
  for (const candidates of [[{ ...candidate, autores: ['Outro autor'] }], [candidate, { ...candidate, capa: 'https://outro.test/capa.jpg' }]]) {
    const service = new BookCoverService({ intervalMs: 0, enrichment: { async openLibrary() { return candidates; } } });
    assert.equal(await service.buscar({ ...livro, isbn: '' }), null);
  }
});

test('cache evita repetir buscas e expira resultados negativos', async () => {
  let calls = 0, time = 10000000;
  const store = storage();
  const options = { intervalMs: 0, storage: store, now: () => time, enrichment: { async openLibrary() { calls++; return []; } } };
  const service = new BookCoverService(options);
  await service.buscar(livro);
  await new BookCoverService(options).buscar(livro);
  assert.equal(calls, 2, 'duas fontes de correspondência na primeira busca, zero na segunda');
  time += 3600001;
  await service.buscar(livro);
  assert.equal(calls, 4);
});

test('deduplica buscas simultâneas e não persiste falhas de rede como ausência', async () => {
  let calls = 0, fail = true;
  const service = new BookCoverService({ intervalMs: 0, storage: storage(), enrichment: { async openLibrary() {
    calls++; if (fail) throw new Error('Rede'); return [candidate];
  } } });
  await assert.rejects(service.buscar(livro));
  fail = false; calls = 0;
  const results = await Promise.all([service.buscar(livro), service.buscar(livro)]);
  assert.equal(calls, 1);
  assert.equal(results[0].url, results[1].url);
});


test('tenta BrasilAPI por ISBN quando a Open Library não fornece capa', async () => {
  const service = new BookCoverService({ intervalMs: 0, enrichment: {
    async openLibrary() { return []; },
    async brasilAPI() { return [candidate]; }
  } });
  assert.deepEqual(await service.buscar(livro), { url, fonte: 'BrasilAPI', edicaoConfirmada: true });
});


test('URL de capa que falhou é ignorada, inclusive no cache, e tenta BrasilAPI', async () => {
  let brasileiros = 0;
  const cache = storage(), alternativa = 'https://exemplo.test/brasil.jpg';
  const service = new BookCoverService({ intervalMs: 0, storage: cache, enrichment: {
    async openLibrary() { return [candidate]; },
    async brasilAPI() { brasileiros++; return [{ ...candidate, capa: alternativa }]; }
  } });
  assert.equal((await service.buscar(livro)).url, url);
  const resultado = await service.buscar(livro, { ignorarUrls: new Set([url]) });
  assert.equal(resultado.url, alternativa); assert.equal(resultado.fonte, 'BrasilAPI'); assert.equal(brasileiros, 1);
  assert.equal((await service.buscar(livro)).url, alternativa);
});

test('falha das capas por ISBN permite buscar por título sem repetir URLs rejeitadas', async () => {
  const alternativa = 'https://exemplo.test/titulo.jpg';
  const service = new BookCoverService({ intervalMs: 0, enrichment: {
    async openLibrary(b) { return b.isbn ? [candidate] : [{ ...candidate, isbn: null, capa: alternativa }]; },
    async brasilAPI() { return [{ ...candidate, capa: 'https://exemplo.test/brasil.jpg' }]; }
  } });
  const resultado = await service.buscar(livro, { ignorarUrls: [url, 'https://exemplo.test/brasil.jpg'] });
  assert.equal(resultado.url, alternativa); assert.equal(resultado.edicaoConfirmada, false);
});

test('URLs rejeitadas não transformam busca temporária em cache negativo definitivo', async () => {
  const service = new BookCoverService({ intervalMs: 0, storage: storage(), enrichment: { async openLibrary() { return [candidate]; } } });
  assert.equal(await service.buscar(livro, { ignorarUrls: [url] }), null);
  assert.equal((await service.buscar(livro)).url, url);
});
