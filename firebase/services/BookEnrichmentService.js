// Consultas bibliográficas sem acesso aos bancos da aplicação.
export const TEMPO_LIMITE_API_MS = 15000;
export const normalizar = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const limparISBN = value => String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
export function isbnValido(value) {
  const s = limparISBN(value);
  if (/^\d{9}[\dX]$/.test(s)) {
    return [...s].reduce((sum, c, i) => sum + (c === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11 === 0;
  }
  return /^97[89]\d{10}$/.test(s) && [...s].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}
export function isbnCanonico(value) {
  const s = limparISBN(value);
  if (!isbnValido(s)) return s;
  if (s.length === 13) return s;
  const base = `978${s.slice(0, 9)}`;
  const sum = [...base].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
  return base + ((10 - sum % 10) % 10);
}
const texto = v => typeof v === 'string' ? v.trim() : '';
const lista = v => Array.isArray(v) ? v.map(x => texto(typeof x === 'object' && x ? x.name : x)).filter(Boolean) : [];
export function urlSegura(value) {
  try { const u = new URL(value); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; }
}
function candidato(dados, fonte) {
  return { ...dados, fonte };
}
export function compativel(livro, entrada) {
  const autores = lista(livro.autores);
  return normalizar(livro.titulo) === normalizar(entrada.titulo) &&
    autores.some(a => normalizar(a) === normalizar(entrada.autor));
}
// Só complementa campos ausentes de uma edição confirmada, sem substituir a fonte escolhida.
export function complementarCandidatos(candidatos) {
  return candidatos.map(original => {
    const livro = { ...original }, fontes = new Set();
    if (!isbnValido(livro.isbn)) return livro;
    for (const outro of candidatos) {
      if (outro === original || !isbnValido(outro.isbn) || isbnCanonico(outro.isbn) !== isbnCanonico(livro.isbn)) continue;
      if (normalizar(livro.titulo) !== normalizar(outro.titulo)) continue;
      if (livro.autores?.length && outro.autores?.length && !livro.autores.some(a => outro.autores.some(b => normalizar(a) === normalizar(b)))) continue;
      for (const campo of ['autores', 'categorias', 'capa', 'descricao', 'editora', 'publicacao', 'paginas']) {
        const vazio = Array.isArray(livro[campo]) ? !livro[campo].length : !String(livro[campo] ?? '').trim() || livro[campo] === 0;
        const valor = campo === 'capa' ? urlSegura(outro[campo]) : outro[campo];
        const preenchido = Array.isArray(valor) ? valor.length > 0 : valor != null && String(valor).trim() !== '' && valor !== 0;
        if (vazio && preenchido) { livro[campo] = Array.isArray(valor) ? [...valor] : valor; fontes.add(outro.fonte); }
      }
    }
    if (fontes.size) livro.fontesComplementares = [...fontes].filter(Boolean);
    return livro;
  });
}

export class BookEnrichmentService {
  constructor({ fetchImpl = globalThis.fetch, timeoutMs = TEMPO_LIMITE_API_MS } = {}) {
    // O fetch nativo do navegador exige Window como contexto da chamada.
    this.fetch = fetchImpl.bind(globalThis);
    this.timeoutMs = timeoutMs;
  }
  async json(url) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        this.fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } }).then(async r => {
          if (r.status === 404) return null;
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        }),
        new Promise((_, reject) => { timer = setTimeout(() => {
          controller.abort(); reject(new Error('Tempo limite excedido'));
        }, this.timeoutMs); })
      ]);
    } finally { clearTimeout(timer); }
  }
  async openLibrary(entrada) {
    if (entrada.isbn) {
      const key = `ISBN:${entrada.isbn}`;
      const query = new URLSearchParams({ bibkeys: key, format: 'json', jscmd: 'data' });
      const data = await this.json(`https://openlibrary.org/api/books?${query}`);
      const b = data?.[key];
      if (b && texto(b.title)) return [candidato({ titulo: texto(b.title), autores: lista(b.authors), isbn: entrada.isbn,
        correspondencia: 'Consulta pelo ISBN informado',
        categorias: lista(b.subjects), capa: urlSegura(b.cover?.large || b.cover?.medium),
        descricao: texto(b.description?.value || b.description),
        editora: lista(b.publishers).join(', '), publicacao: texto(b.publish_date), paginas: b.number_of_pages }, 'Open Library')];
    }
    const query = new URLSearchParams({ title: entrada.titulo, author: entrada.autor, limit: '10',
      fields: 'key,title,author_name,subject,cover_i' });
    const data = await this.json(`https://openlibrary.org/search.json?${query}`);
    return (Array.isArray(data?.docs) ? data.docs : []).map(b => candidato({
      titulo: texto(b.title), autores: lista(b.author_name), isbn: null,
      correspondencia: entrada.isbn ? 'Título e autor compatíveis; esta fonte não confirmou o ISBN informado.' : 'Título e autor compatíveis',
      categorias: lista(b.subject),
      capa: Number.isInteger(b.cover_i) && b.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${b.cover_i}-M.jpg` : ''
    }, 'Open Library')).filter(b => compativel(b, entrada));
    // Search retorna obras com várias edições: não escolher ISBN/editora/ano arbitrários.
  }
  async brasilAPI(entrada) {
    const b = await this.json(`https://brasilapi.com.br/api/isbn/v1/${encodeURIComponent(entrada.isbn)}`);
    if (!b || !texto(b.title) || (b.isbn && isbnCanonico(b.isbn) !== isbnCanonico(entrada.isbn))) return [];
    return [candidato({ titulo: texto(b.title), autores: lista(b.authors), isbn: entrada.isbn,
      correspondencia: 'Consulta pelo ISBN informado',
      categorias: lista(b.subjects), descricao: texto(b.synopsis), capa: urlSegura(b.cover_url),
      editora: texto(b.publisher), publicacao: b.year, paginas: b.page_count }, 'BrasilAPI')];
  }
  async buscar(entrada) {
    entrada = { ...entrada, isbn: limparISBN(entrada.isbn) };
    if (entrada.isbn && !isbnValido(entrada.isbn)) throw new Error('ISBN inválido. Corrija o número ou deixe o campo vazio.');
    const fontes = ['Open Library', ...(entrada.isbn ? ['BrasilAPI'] : [])];
    const resultados = await Promise.allSettled([
      this.openLibrary(entrada), ...(entrada.isbn ? [this.brasilAPI(entrada)] : [])
    ]);
    const candidatos = complementarCandidatos(resultados.flatMap(r => r.status === 'fulfilled' ? r.value : []));
    if (entrada.isbn) candidatos.sort((a, b) =>
      Number(isbnCanonico(b.isbn) === isbnCanonico(entrada.isbn)) -
      Number(isbnCanonico(a.isbn) === isbnCanonico(entrada.isbn)));
    return { candidatos,
      avisos: resultados.flatMap((r, i) => r.status === 'rejected' ? [`${fontes[i]} indisponível: ${r.reason.message}`] : []) };
  }
}
export default new BookEnrichmentService();
