import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { BookEnrichmentService, isbnValido, isbnCanonico, urlSegura } from '../firebase/services/BookEnrichmentService.js';
import { BookRegistration } from '../script/bookRegistration.js';

const isbn = '9788535902778';
const entrada = { titulo: 'Dom Casmurro', autor: 'Machado de Assis', isbn };
const ol = { [`ISBN:${isbn}`]: { title: entrada.titulo, authors: [{ name: entrada.autor }],
  subjects: [{ name: 'Romance' }], cover: { large: 'https://example.org/cover.jpg' } } };
const br = { isbn, title: entrada.titulo, authors: [entrada.autor], synopsis: 'Sinopse', subjects: ['Ficção'] };
const resposta = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
function api(open = ol, brasil = br, options = {}) {
  const chamadas = [];
  const service = new BookEnrichmentService({ ...options, fetchImpl: async (url, init) => {
    chamadas.push(url);
    const value = url.includes('brasilapi') ? brasil : open;
    if (value instanceof Error) throw value;
    if (typeof value === 'function') return value(url, init);
    return resposta(value);
  } });
  return { service, chamadas };
}
test('fetch mantém o contexto global exigido pelo navegador', async () => {
  const service = new BookEnrichmentService({ fetchImpl: async function () {
    assert.equal(this, globalThis);
    return resposta({ docs: [{ title: entrada.titulo, author_name: [entrada.autor] }] });
  } });
  const resultado = await service.buscar({ ...entrada, isbn: '' });
  assert.equal(resultado.candidatos.length, 1);
  assert.deepEqual(resultado.avisos, []);
});
test('ISBN-10/13, checksum, normalização e URL de capa', () => {
  assert.equal(isbnValido('978-85-359-0277-8'), true);
  assert.equal(isbnValido('0-306-40615-2'), true);
  assert.equal(isbnValido('080442957X'), true);
  for (const value of ['123', '9788535902770', 'abcdefghij', '0000000000000']) assert.equal(isbnValido(value), false);
  assert.equal(isbnCanonico('0306406152'), '9780306406157');
  assert.equal(urlSegura('javascript:alert(1)'), '');
});
for (const [nome, open, brasil, quantidade, avisos] of [
  ['duas APIs', ol, br, 2, 0],
  ['somente Open Library', ol, null, 1, 0],
  ['somente BrasilAPI', {}, br, 1, 0],
  ['não encontrado', {}, null, 0, 0],
  ['sucesso parcial apesar de erro', new Error('rede'), br, 1, 1],
  ['ambas indisponíveis', new Error('rede'), new Error('rede'), 0, 2]
]) test(nome, async () => {
  const { service } = api(open, brasil);
  const r = await service.buscar(entrada);
  assert.equal(r.candidatos.length, quantidade); assert.equal(r.avisos.length, avisos);
});
test('sem ISBN consulta apenas título e autor codificados, filtra homônimos e não inventa edição', async () => {
  const { service, chamadas } = api({ docs: [
    { title: 'Dóm Casmurro', author_name: ['Machado de Assis'], subject: ['Romance'], isbn: [isbn] },
    { title: entrada.titulo, author_name: ['Outro autor'] },
    { title: 'Outro livro', author_name: [entrada.autor] }
  ] });
  const r = await service.buscar({ ...entrada, isbn: '' });
  assert.equal(chamadas.length, 1);
  assert.equal(new URL(chamadas[0]).searchParams.get('author'), entrada.autor);
  assert.equal(r.candidatos.length, 1); assert.equal(r.candidatos[0].isbn, null);
});
test('sem resposta por ISBN, Open Library tenta título/autor sem atribuir uma edição', async () => {
  const calls = [];
  const service = new BookEnrichmentService({ fetchImpl: async url => {
    calls.push(url);
    return resposta(url.includes('search.json') ? { docs: [{ title: entrada.titulo, author_name: [entrada.autor] }] } : {});
  } });
  const r = await service.buscar(entrada);
  assert.equal(r.candidatos.length, 1); assert.equal(r.candidatos[0].isbn, null);
  assert.match(r.candidatos[0].correspondencia, /não confirmou/);
  assert.equal(calls.length, 3);
});
test('resultado confirmado por ISBN precede fallback por título e autor', async () => {
  const service = new BookEnrichmentService({ fetchImpl: async url => resposta(
    url.includes('brasilapi') ? br : url.includes('search.json')
      ? { docs: [{ title: entrada.titulo, author_name: [entrada.autor] }] } : {}) });
  const r = await service.buscar(entrada);
  assert.equal(r.candidatos.length, 2); assert.equal(r.candidatos[0].fonte, 'BrasilAPI');
});
test('ISBN inválido não chama nenhuma API', async () => {
  const { service, chamadas } = api();
  await assert.rejects(service.buscar({ ...entrada, isbn: '123' }), /ISBN inválido/);
  assert.equal(chamadas.length, 0);
});
test('timeout de uma fonte mantém sucesso da outra', async () => {
  const { service } = api(() => new Promise(() => {}), br, { timeoutMs: 10 });
  const r = await service.buscar(entrada);
  assert.equal(r.candidatos[0].fonte, 'BrasilAPI'); assert.match(r.avisos[0], /Tempo limite/);
});
test('404 é ausência e erro HTTP é exibido', async () => {
  const { service } = api(() => resposta(null, 404), () => resposta(null, 503));
  const r = await service.buscar(entrada);
  assert.equal(r.candidatos.length, 0); assert.match(r.avisos[0], /503/);
});
test('ISBN divergente da BrasilAPI é descartado', async () => {
  const r = await api({}, { ...br, isbn: '9780306406157' }).service.buscar(entrada);
  assert.equal(r.candidatos.length, 0);
});
function fluxoFixture(candidatos = []) {
  const writes = [], registros = [], leituras = [];
  let existente = false, falhaAcervo = false, falhaSupabase = false, falhaConsulta = false;
  let registroAcervo = null;
  const catalogo = {
    buscarDuplicados: async () => { if (falhaConsulta) throw new Error('consulta indisponível'); return registros; },
    buscarPorId: async id => { leituras.push(['supabase', id]); return registros.find(l => l.id === id) || null; },
    criarLivro: async payload => { if (falhaSupabase) throw Object.assign(new Error('RLS recusou'), { code: '42501' });
      writes.push(['supabase', payload]); const l = { ...payload, id: 99 }; registros.push(l); return l; }
  };
  const acervo = { existeNoAcervo: async () => existente,
    buscarRegistroAcervo: async (id, options) => { leituras.push(['firebase', id, options]); return registroAcervo; },
    adicionarAoAcervo: async value => { if (falhaAcervo) throw new Error('acervo indisponível'); writes.push(['acervo', value]); existente = true;
      registroAcervo = { id: 'firestore-99', supabaseId: value.supabaseId, quantidadeTotal: value.quantidade, ativo: true }; } };
  const f = new BookRegistration({ catalogo, acervo, autorizar: async () => {},
    enriquecimento: { buscar: async () => ({ candidatos, avisos: [] }) } });
  return { f, writes, registros, leituras, falharAcervo: v => { falhaAcervo = v; }, falharSupabase: () => { falhaSupabase = true; },
    falharConsulta: () => { falhaConsulta = true; }, existente: () => { existente = true; } };
}
for (const enriched of [false, true]) test(`duas autorizações antes da escrita, enriquecido=${enriched}`, async () => {
  const x = fluxoFixture(enriched ? [{ titulo: entrada.titulo, autores: [entrada.autor], fonte: 'Open Library' }] : []);
  await x.f.buscar(entrada);
  await x.f.salvar(); assert.equal(x.writes.length, 0);
  x.f.confirmarPrevia(enriched ? 0 : -1); assert.equal(x.writes.length, 0);
  await x.f.salvar(); assert.equal(x.writes.length, 2);
  assert.deepEqual(x.writes[1], ['acervo', { supabaseId: 99, quantidade: 1 }]);
  await x.f.salvar(); assert.equal(x.writes.length, 2);
});
for (const etapa of ['previa', 'confirmacao']) test(`cancelar ${etapa} impede escrita`, async () => {
  const x = fluxoFixture(); await x.f.buscar(entrada);
  if (etapa === 'confirmacao') x.f.confirmarPrevia();
  x.f.cancelar(); await x.f.salvar(); assert.equal(x.writes.length, 0);
});
test('múltiplas fontes divergentes exigem escolha e mantêm origem', async () => {
  const x = fluxoFixture([{ titulo: 'Título A', autores: ['Autor A'], fonte: 'Open Library' },
    { titulo: 'Título B', autores: ['Autor B'], fonte: 'BrasilAPI' }]);
  await x.f.buscar(entrada); assert.throws(() => x.f.confirmarPrevia(), /Selecione/);
  x.f.confirmarPrevia(1); assert.equal(x.f.livro.titulo, 'Título B'); assert.equal(x.f.fonte, 'BrasilAPI');
});
test('falha de permissão impede consulta e gravação', async () => {
  const x = fluxoFixture(); x.f.autorizar = async () => { throw new Error('Sem permissão'); };
  await assert.rejects(x.f.buscar(entrada), /Sem permissão/); assert.equal(x.writes.length, 0);
});
test('dados obrigatórios e ISBN inválido barrados no fluxo', async () => {
  const x = fluxoFixture();
  for (const dados of [{ ...entrada, autor: '' }, { ...entrada, titulo: '' }, { ...entrada, isbn: '123' }]) {
    await assert.rejects(x.f.buscar(dados));
  }
  assert.equal(x.f.etapa, 'inicio');
});
test('duplicata no catálogo é reutilizada sem INSERT; duplicata no acervo é bloqueada', async () => {
  const x = fluxoFixture(); x.registros.push({ id: 7 }); await x.f.buscar(entrada); x.f.confirmarPrevia();
  await x.f.salvar(); assert.deepEqual(x.writes, [['acervo', { supabaseId: 7, quantidade: 1 }]]);
  const y = fluxoFixture(); y.registros.push({ id: 7 }); y.existente(); await y.f.buscar(entrada); y.f.confirmarPrevia();
  await assert.rejects(y.f.salvar(), /já está no acervo/); assert.equal(y.writes.length, 0);
});
test('erro ao verificar duplicidade nunca permite inserir', async () => {
  const x = fluxoFixture(); x.falharConsulta(); await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), /consulta indisponível/); assert.equal(x.writes.length, 0);
});
test('falha real simulada de INSERT preserva confirmação para tentar novamente', async () => {
  const x = fluxoFixture(); x.falharSupabase(); await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), /RLS recusou/);
  assert.equal(x.f.etapa, 'confirmacao'); assert.equal(x.f.ocupado, false); assert.equal(x.writes.length, 0);
});
test('falha parcial na associação permite repetir sem duplicar Supabase', async () => {
  const x = fluxoFixture(); x.falharAcervo(true); await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), /ID 99/); x.falharAcervo(false); await x.f.salvar();
  assert.equal(x.writes.filter(w => w[0] === 'supabase').length, 1);
});
test('duplo clique e cancelamento durante envio não duplicam escrita', async () => {
  const x = fluxoFixture(); await x.f.buscar(entrada); x.f.confirmarPrevia();
  const pending = x.f.salvar(); assert.equal(x.f.cancelar(), false);
  await Promise.all([pending, x.f.salvar()]); assert.equal(x.writes.length, 2);
});
test('sem ISBN grava null, sem descrição/categorias fictícias', async () => {
  const x = fluxoFixture(); await x.f.buscar({ ...entrada, isbn: '' }); x.f.confirmarPrevia(); await x.f.salvar();
  const payload = x.writes[0][1]; assert.equal(payload.isbn, null); assert.equal(payload.descricao, null); assert.deepEqual(payload.categorias, []);
});

test('mantém cadastro de múltiplos exemplares com padrão 1 e valida quantidade antes de gravar', async () => {
  const x = fluxoFixture(); await x.f.buscar(entrada); x.f.confirmarPrevia();
  x.f.quantidade = 0; await assert.rejects(x.f.salvar(), /quantidade/); assert.equal(x.writes.length, 0);
  x.f.quantidade = 1.5; await assert.rejects(x.f.salvar(), /quantidade/);
  x.f.quantidade = 3; await x.f.salvar(); assert.equal(x.writes[1][1].quantidade, 3);
});

test('sucesso exige releitura dos dois bancos e quantidade confirmada', async () => {
  const x = fluxoFixture(); await x.f.buscar(entrada); x.f.confirmarPrevia(); x.f.quantidade = 3;
  const r = await x.f.salvar();
  assert.equal(r.estado, 'sucesso'); assert.equal(r.id, 99);
  assert.equal(r.catalogo, true); assert.equal(r.acervo, true); assert.equal(r.quantidadeConfirmada, true);
  assert.equal(r.quantidade, 3); assert.equal(r.reutilizado, false);
  assert.deepEqual(x.leituras, [['supabase', 99], ['firebase', 99, { exigirServidor: true }]]);
});

test('livro existente reutiliza ID e verifica vínculo sem nova inserção no catálogo', async () => {
  const x = fluxoFixture(); x.registros.push({ id: 7, titulo: entrada.titulo });
  await x.f.buscar(entrada); x.f.confirmarPrevia(); const r = await x.f.salvar();
  assert.equal(r.reutilizado, true); assert.equal(r.id, 7); assert.equal(r.estado, 'sucesso');
  assert.equal(x.writes.filter(w => w[0] === 'supabase').length, 0);
});

test('falha parcial informa catálogo confirmado e ausência real no Firebase', async () => {
  const x = fluxoFixture(); x.falharAcervo(true); await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), error => {
    assert.equal(error.resultado.estado, 'parcial'); assert.equal(error.resultado.catalogo, true);
    assert.equal(error.resultado.acervo, false); assert.equal(error.resultado.id, 99); return true;
  });
  assert.equal(x.writes.length, 1);
});

for (const banco of ['catalogo', 'acervo']) test(`falha de verificação em ${banco} deixa resultado incerto e impede reenvio`, async () => {
  const x = fluxoFixture();
  x.f[banco][banco === 'catalogo' ? 'buscarPorId' : 'buscarRegistroAcervo'] = async () => { throw new Error('Rede indisponível'); };
  await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), error => error.resultado.estado === 'incerto');
  await x.f.salvar(); assert.equal(x.writes.length, 2); assert.equal(x.f.etapa, 'resultado');
});

for (const registro of [null, { supabaseId: 99, quantidadeTotal: 2 }, { supabaseId: 100, quantidadeTotal: 1 },
  { supabaseId: 99, quantidadeTotal: 1, ativo: false }]) test(`registro de acervo incompatível nunca declara sucesso: ${JSON.stringify(registro)}`, async () => {
  const x = fluxoFixture(); x.f.acervo.buscarRegistroAcervo = async () => registro;
  await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), error => error.resultado.estado === 'incerto');
});

test('registro ausente no catálogo após escrita não gera sucesso falso', async () => {
  const x = fluxoFixture(); x.f.catalogo.buscarPorId = async () => null;
  await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), error => error.resultado.estado === 'incerto' && error.resultado.catalogo === false);
});

test('resposta perdida de inserção deixa resultado incerto e não repete escrita', async () => {
  const x = fluxoFixture(); let inserts = 0;
  x.f.catalogo.criarLivro = async () => { inserts++; throw new Error('Failed to fetch'); };
  await x.f.buscar(entrada); x.f.confirmarPrevia();
  await assert.rejects(x.f.salvar(), error => error.resultado.estado === 'incerto');
  await x.f.salvar(); assert.equal(inserts, 1);
});

test('resposta perdida do vínculo pode ser confirmada por releitura sem repetir escrita', async () => {
  const x = fluxoFixture(); const adicionar = x.f.acervo.adicionarAoAcervo;
  x.f.acervo.adicionarAoAcervo = async dados => { await adicionar(dados); throw new Error('Resposta perdida'); };
  await x.f.buscar(entrada); x.f.confirmarPrevia();
  assert.equal((await x.f.salvar()).estado, 'sucesso'); assert.equal(x.writes.length, 2);
});

async function firestoreFixture(metadata, empty = false) {
  const context = vm.createContext({ console });
  const snapshot = { metadata, empty, docs: [{ id: 'doc-99', data: () => ({ supabaseId: 99, quantidadeTotal: 3 }) }] };
  const source = await readFile(new URL('../firebase/services/FirestoreAcervoService.js', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(source, { context });
  await module.link(async spec => {
    const exports = spec === '../firestore.js' ? { db: {} } : {
      collection() {}, doc() {}, getDoc() {}, getDocs: async () => snapshot,
      addDoc() {}, updateDoc() {}, deleteDoc() {}, query() {}, where() {}, serverTimestamp() {}
    };
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
    }, { context });
  });
  await module.evaluate(); return module.namespace.default;
}

for (const metadata of [{ fromCache: true, hasPendingWrites: false }, { fromCache: false, hasPendingWrites: true }]) {
  test(`confirmação do Firestore recusa cache ou escrita pendente: ${JSON.stringify(metadata)}`, async () => {
    const service = await firestoreFixture(metadata);
    await assert.rejects(service.buscarPorSupabaseId(99, { exigirServidor: true }), /confirmar o acervo no servidor/);
    assert.equal((await service.buscarPorSupabaseId(99)).supabaseId, 99, 'leitura comum preserva comportamento anterior');
  });
}
test('confirmação do Firestore retorna registro real ou ausência após resposta do servidor', async () => {
  const metadata = { fromCache: false, hasPendingWrites: false };
  assert.equal((await (await firestoreFixture(metadata)).buscarPorSupabaseId(99, { exigirServidor: true })).quantidadeTotal, 3);
  assert.equal(await (await firestoreFixture(metadata, true)).buscarPorSupabaseId(99, { exigirServidor: true }), null);
});

// Executa o serviço real com um cliente Supabase inteiramente simulado.
async function supabaseFixture(rows = [], erro = null, erroAcesso = null) {
  const chamadas = [], context = vm.createContext({ console });
  const supabase = { from(table) {
    const q = { select(fields) { chamadas.push(['select', table, fields]); return q; },
      order() { return q; }, range(a, b) { chamadas.push(['range', a, b]); return Promise.resolve({ data: rows.slice(a, b + 1), error: erro }); },
      insert(payload) { chamadas.push(['insert', payload]); return q; }, single() { return Promise.resolve({ data: { id: 1 }, error: erro }); },
      eq() { return q; }, maybeSingle() { return Promise.resolve({ data: null, error: erro }); } }; return q;
  } };
  const source = await readFile(new URL('../firebase/services/SupabaseLivroService.js', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(source, { context });
  await module.link(async spec => {
    const exports = spec === '../supabase.js' ? { supabase }
      : spec === '../verifiedAccess.js' ? { exigirProfessorVerificado: async () => { if (erroAcesso) throw erroAcesso; } }
      : await import('../firebase/services/BookEnrichmentService.js');
    return new vm.SyntheticModule(Object.keys(exports), function () { for (const [k, v] of Object.entries(exports)) this.setExport(k, v); }, { context });
  });
  await module.evaluate(); return { service: module.namespace.default, chamadas };
}
test('duplicidade real pagina além de 1.000 registros e reconhece ISBN-10 com traços', async () => {
  const rows = Array.from({ length: 1018 }, (_, i) => ({ id: i, titulo: `Outro ${i}`, autores: [], isbn: null }));
  rows[1017] = { id: 1017, isbn: '0-306-40615-2', titulo: 'Livro', autores: ['Autor'] };
  const { service, chamadas } = await supabaseFixture(rows);
  const found = await service.buscarDuplicados({ isbn: '9780306406157', titulo: 'Livro', autores: ['Autor'] });
  assert.equal(found.length, 1); assert.equal(found[0].id, 1017);
  assert.equal(chamadas.filter(c => c[0] === 'range').length, 3);
});
test('duplicidade real compara título/autor normalizados sem confundir edições com ISBN distinto', async () => {
  const { service } = await supabaseFixture([{ id: 1, titulo: 'Dóm Casmurro', autores: ['Machado de Assis'], isbn }]);
  assert.equal((await service.buscarDuplicados({ ...entrada, isbn: null, autores: [entrada.autor] })).length, 1);
  assert.equal((await service.buscarDuplicados({ ...entrada, isbn: '9780306406157', autores: [entrada.autor] })).length, 0);
});
test('serviço propaga erros de leitura e limita inserção às colunas do catálogo e quantidade', async () => {
  const x = await supabaseFixture([], new Error('Sem acesso'));
  await assert.rejects(x.service.buscarDuplicados(entrada), /Sem acesso/);
  await assert.rejects(x.service.buscarPorISBN(isbn), /Sem acesso/);
  const y = await supabaseFixture();
  await y.service.criarLivro({ titulo: 'Livro', autores: ['Autor'], editora: 'Não enviar', fonte: 'Não enviar' });
  const payload = y.chamadas.find(c => c[0] === 'insert')[1][0];
  assert.deepEqual(Object.keys(payload).sort(), ['autores', 'capa', 'categorias', 'descricao', 'isbn', 'quantidade', 'titulo']);
  assert.equal(payload.quantidade, 1);
  assert.equal(payload.isbn, null);
});


test('inserção no catálogo pelo aplicativo exige acesso verificado antes de enviar dados', async () => {
  const x = await supabaseFixture([], null, new Error('Aguardando verificação'));
  await assert.rejects(x.service.criarLivro({ titulo: 'Livro' }), /Aguardando verificação/);
  assert.equal(x.chamadas.some(([acao]) => acao === 'insert'), false);
});


test('complementa capa e sinopse vazias usando a outra API do mesmo ISBN', async () => {
  const primeira = { [`ISBN:${isbn}`]: { title: entrada.titulo, authors: [{ name: entrada.autor }] } };
  const segunda = { ...br, cover_url: 'https://exemplo.test/brasil.jpg' };
  const { service, chamadas } = api(primeira, segunda);
  const resultado = await service.buscar(entrada);
  assert.equal(chamadas.length, 2);
  assert.equal(resultado.candidatos[0].capa, segunda.cover_url);
  assert.equal(resultado.candidatos[0].descricao, segunda.synopsis);
  assert.deepEqual(resultado.candidatos[0].fontesComplementares, ['BrasilAPI']);
  const x = fluxoFixture(resultado.candidatos);
  await x.f.buscar(entrada); x.f.confirmarPrevia(0);
  assert.equal(x.f.livro.capa, segunda.cover_url);
  assert.equal(x.f.livro.descricao, segunda.synopsis);
});

test('complementação preserva campos existentes e não mistura edições, títulos ou autores divergentes', async () => {
  const { complementarCandidatos } = await import('../firebase/services/BookEnrichmentService.js');
  const base = { titulo: entrada.titulo, autores: [entrada.autor], isbn, capa: 'https://exemplo.test/original.jpg', descricao: '', categorias: ['Romance'], fonte: 'A' };
  const alternativas = [
    { ...base, isbn: '9780306406157', descricao: 'Outra edição' },
    { ...base, titulo: 'Título diferente', descricao: 'Outro título' },
    { ...base, autores: ['Outro autor'], descricao: 'Outro autor' },
    { ...base, isbn: null, descricao: 'ISBN não confirmado' }
  ];
  assert.equal(complementarCandidatos([base, ...alternativas])[0].descricao, '');
  const preenchido = complementarCandidatos([base, { ...base, capa: 'https://exemplo.test/segunda.jpg', descricao: 'Sinopse', categorias: ['Outra categoria'], fonte: 'B' }])[0];
  assert.equal(preenchido.capa, base.capa); assert.deepEqual(preenchido.categorias, ['Romance']);
  assert.equal(preenchido.descricao, 'Sinopse'); assert.equal(base.descricao, '');
});

test('consulta lenta dentro do limite termina sem descartar a outra fonte', async () => {
  const { service } = api(async () => { await new Promise(resolve => setTimeout(resolve, 30)); return resposta(ol); }, br, { timeoutMs: 100 });
  const resultado = await service.buscar(entrada);
  assert.equal(resultado.candidatos.length, 2); assert.deepEqual(resultado.avisos, []);
});
