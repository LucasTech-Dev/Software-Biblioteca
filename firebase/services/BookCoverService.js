import { BookEnrichmentService, isbnValido, isbnCanonico, normalizar } from './BookEnrichmentService.js';

export function capaSegura(value) {
  const s = String(value || '');
  if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 240000) return s;
  try { const url = new URL(s); return url.protocol === 'https:' ? url.href : ''; }
  catch { return ''; }
}
export function dadosCapa(livro) {
  return {
    titulo: String(livro.titulo || livro.title || '').trim(),
    autor: Array.isArray(livro.autores) ? livro.autores[0] || '' : String(livro.autor || livro.author || livro.autores || '').trim(),
    isbn: isbnValido(livro.isbn) ? isbnCanonico(livro.isbn) : ''
  };
}
export function capaInicial(livro) {
  const salva = capaSegura(livro.capa);
  if (salva) return salva;
  const { isbn } = dadosCapa(livro);
  return isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false` : '';
}

export class BookCoverService {
  constructor({ enrichment = new BookEnrichmentService(), storage = null, intervalMs = 1100, now = () => Date.now() } = {}) {
    this.enrichment = enrichment;
    this.storage = storage;
    this.intervalMs = intervalMs;
    this.now = now;
    this.pending = new Map();
    this.queue = Promise.resolve();
    this.lastRequest = 0;
  }
  key(book) {
    const b = dadosCapa(book);
    return `biblioteca:capa:v1:${JSON.stringify([b.isbn, normalizar(b.titulo), normalizar(b.autor)])}`;
  }
  async buscar(book) {
    const key = this.key(book);
    try {
      const cache = JSON.parse(this.storage?.getItem(key) || 'null');
      if (cache?.expires > this.now() && (cache.result === null || capaSegura(cache.result?.url))) return cache.result;
    } catch { /* Cache é opcional, inclusive em navegação privada. */ }
    if (this.pending.has(key)) return this.pending.get(key);
    const job = this.queue.catch(() => {}).then(async () => {
      const wait = this.intervalMs - (this.now() - this.lastRequest);
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      this.lastRequest = this.now();
      const b = dadosCapa(book);
      let candidates = [];
      let failed = false;
      if (b.isbn) {
        try { candidates = await this.enrichment.openLibrary(b); } catch { failed = true; }
        const found = candidates.find(c => capaSegura(c.capa) && isbnCanonico(c.isbn) === b.isbn);
        if (found) return { url: capaSegura(found.capa), fonte: 'Open Library', edicaoConfirmada: true };
        if (typeof this.enrichment.brasilAPI === 'function') {
          try {
            const brasileiros = await this.enrichment.brasilAPI(b);
            const capa = brasileiros.find(c => capaSegura(c.capa) && isbnCanonico(c.isbn) === b.isbn);
            if (capa) return { url: capaSegura(capa.capa), fonte: 'BrasilAPI', edicaoConfirmada: true };
          } catch { failed = true; }
        }
      }
      if (b.titulo && b.autor && !/^(autor desconhecido|não informado)$/i.test(b.autor)) {
        if (b.isbn) await new Promise(resolve => setTimeout(resolve, this.intervalMs));
        this.lastRequest = this.now();
        try {
          candidates = await this.enrichment.openLibrary({ ...b, isbn: '' });
          const matching = candidates.filter(c => normalizar(c.titulo) === normalizar(b.titulo) &&
            c.autores?.some(a => normalizar(a) === normalizar(b.autor)) && capaSegura(c.capa));
          // Resultados de edições diferentes exigem uma escolha manual.
          const urls = [...new Set(matching.map(c => capaSegura(c.capa)))];
          if (urls.length === 1) return { url: urls[0], fonte: 'Open Library', edicaoConfirmada: false };
        } catch { failed = true; }
      }
      if (failed) throw new Error('Busca de capas indisponível. Tente novamente mais tarde.');
      return null;
    }).then(result => {
      try { this.storage?.setItem(key, JSON.stringify({ result, expires: this.now() + (result ? 7 * 86400000 : 3600000) })); }
      catch { /* Não bloquear por falta de espaço de cache. */ }
      return result;
    });
    this.queue = job.catch(() => {});
    this.pending.set(key, job);
    try { return await job; } finally { this.pending.delete(key); }
  }
}
let storage;
try { storage = globalThis.localStorage; } catch { storage = null; }
export default new BookCoverService({ storage });
