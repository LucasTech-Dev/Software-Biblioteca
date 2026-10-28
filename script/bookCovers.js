import CoverService, { capaInicial, capaSegura, TEMPO_LIMITE_CAPA_MS } from '../firebase/services/BookCoverService.js';
const CAPA_PADRAO = new URL('../assets/images/livro-sem-capa.png', import.meta.url).href;
const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function imagemCapa(book, key) {
  return `<span class="cover-placeholder" aria-hidden="true">📖</span><img data-book-cover="${escape(key)}" alt="${escape(`Capa de ${book.titulo || book.title || 'livro'}`)}" hidden loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
}
export function carregarCapas(root, books) {
  async function iniciar(img) {
    img.loading = 'eager';
    const book = books.get(img.dataset.bookCover);
    if (!book || !img.isConnected) return;
    const placeholder = img.parentElement.querySelector('.cover-placeholder');
    const tentadas = new Set();
    const tentar = url => new Promise(resolve => {
      url = url === CAPA_PADRAO ? CAPA_PADRAO : capaSegura(url);
      if (!url || tentadas.has(url)) return resolve(false);
      tentadas.add(url);
      const timer = setTimeout(() => { img.onload = img.onerror = null; img.hidden = true; img.removeAttribute('src'); resolve(false); }, TEMPO_LIMITE_CAPA_MS);
      img.onload = () => {
        clearTimeout(timer);
        // Algumas fontes devolvem um pixel vazio em vez de 404.
        const ok = img.naturalWidth > 5 && img.naturalHeight > 5;
        img.hidden = !ok;
        if (placeholder) placeholder.hidden = ok;
        resolve(ok);
      };
      img.onerror = () => { clearTimeout(timer); img.hidden = true; resolve(false); };
      img.src = url;
    });
    if (await tentar(capaInicial(book))) return;
    try {
      // Cada URL que falhou é excluída da próxima busca, inclusive a URL em cache.
      // Há no máximo uma alternativa por ISBN em cada API e uma por título/autor.
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const found = await CoverService.buscar(book, { ignorarUrls: tentadas });
        if (!img.isConnected) return;
        if (!found) break;
        if (await tentar(found.url)) {
          img.title = found.edicaoConfirmada ? `Capa encontrada pelo ISBN (${found.fonte}).` : 'Capa da obra encontrada por título e autor; a edição pode variar.';
          return;
        }
      }
    } catch { /* O catálogo continua utilizável quando a fonte externa falha. */ }
    if (!img.isConnected) return;
    img.alt = 'Imagem padrão para livro sem capa';
    img.title = 'Capa original indisponível. Imagem padrão da biblioteca.';
    if (await tentar(CAPA_PADRAO)) return;
    if (placeholder) { placeholder.textContent = 'Capa indisponível'; placeholder.removeAttribute('aria-hidden'); }
    img.hidden = true;
  }
  for (const img of root.querySelectorAll('[data-book-cover]')) iniciar(img);
}
