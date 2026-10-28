import { escapeHtml, argumentoHtml } from './safeHtml.js';
import { imagemCapa, carregarCapas } from './bookCovers.js';
import { adicionarEditorCapa } from './coverEditor.js';
import { adicionarEditorQuantidade, adicionarInicializacaoCatalogo } from './quantityEditor.js';
import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";

import { auth } from "../firebase/auth.js";

import LivroService from "../firebase/services/LivroService.js";
import ReservaService from "../firebase/services/ReservaService.js";

window.PageGuard?.hold();

/* ========================= */ 
/* ESTADO GERAL              */
/* ========================= */
let LIVROS = [];
let usuarioAtual = null;

let filtroTexto = '';
let filtroCateg = '';

let viewMode = 'grid';
let paginaAtual = 1;
const POR_PAGINA = 8;
const reservasEmAndamento = new Set();
let carregandoAcervo = false;

/* ========================= */
/* AUTH & INICIALIZAÇÃO      */
/* ========================= */
onAuthStateChanged(auth, async (user) => {
  usuarioAtual = user;

  // Verifica se é aluno e oculta o botão de Importar Livro
  const email = user?.email?.toLowerCase() || '';
  const btnImportar = document.getElementById('btnImportarLivro');

  if (btnImportar) {
    if (email.includes('@estudante')) {
      btnImportar.style.display = 'none'; // Esconde para alunos
    } else {
      btnImportar.style.display = ''; // Exibe para professores/demais perfis
    }
  }

  try {
    await carregarLivros();
    adicionarInicializacaoCatalogo(carregarLivros);
  } finally {
    window.PageGuard?.ready();
  }
});

/* ========================= */
/* CARREGAR LIVROS           */
/* ========================= */
async function carregarLivros() {
  if (carregandoAcervo) return;
  carregandoAcervo = true;
  const btn = document.getElementById('btnAtualizarAcervo');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Atualizando...';
  }

  try {
    LIVROS = await LivroService.listarAcervo();
    renderStats();
    renderGrid();
  } catch (error) {
    console.error("Erro ao carregar livros:", error);
    document.getElementById('books-grid').innerHTML = `
      <div class="empty-state" role="alert">
        <div class="empty-state-icon">⚠️</div>
        <div class="empty-state-title">Não foi possível carregar o acervo</div>
        <p class="empty-state-desc">Verifique sua conexão e tente novamente.</p>
        <button class="btn-secondary" type="button" onclick="window.recarregarAcervo()">Tentar novamente</button>
      </div>`;
    window.showAppMessage?.("Erro ao atualizar o acervo.");
  } finally {
    carregandoAcervo = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔄 Atualizar';
    }
  }
}

/* ========================= */
/* FILTRAGEM                 */
/* ========================= */
function livrosFiltrados() {
  return LIVROS.filter(l => {
    const autorStr = Array.isArray(l.autores) ? l.autores.join(', ') : (l.autores || '');
    const tituloStr = l.titulo || '';

    const textoOk = !filtroTexto ||
      tituloStr.toLowerCase().includes(filtroTexto.toLowerCase()) ||
      autorStr.toLowerCase().includes(filtroTexto.toLowerCase());

    const categOk = !filtroCateg || l.categoria === filtroCateg;

    return textoOk && categOk;
  });
}

/* ========================= */
/* RENDER STATS              */
/* ========================= */
function renderStats() {
  const statTotal = document.getElementById('stat-total');
  if (statTotal) {
    statTotal.textContent = LIVROS.length;
  }
}

/* ========================= */
/* RENDER GRID               */
/* ========================= */
function renderGrid() {
  const grid = document.getElementById('books-grid');
  const todos = livrosFiltrados();
  const inicio = (paginaAtual - 1) * POR_PAGINA;
  const pagina = todos.slice(inicio, inicio + POR_PAGINA);

  grid.className = 'books-grid' + (viewMode === 'list' ? ' list-view' : '');

  if (pagina.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">📥</div>
        <div class="empty-state-title">Nenhum livro encontrado</div>
        <p class="empty-state-desc">Tente ajustar os filtros ou o termo de busca.</p>
      </div>
    `;
    renderPaginacao(0);
    return;
  }

  grid.innerHTML = pagina.map((l, i) => {
    const autorDisplay = Array.isArray(l.autores) ? l.autores[0] : (l.autores || 'Autor desconhecido');
    const categoriaDisplay = l.categoria || 'Geral';
    const idParaClicar = l.supabaseId || l.id;
    const cor = l.cor || '#E8EDFF';
    const emoji = l.emoji || '📖';

    return `
    <div class="book-card" style="animation-delay:${(i*0.04)+0.04}s" onclick="openModal(${argumentoHtml(idParaClicar)})">
      <div class="book-cover" style="background:${escapeHtml(cor)}">
        ${imagemCapa(l, idParaClicar)}
        <div class="book-cover-overlay"></div>
      </div>
      <div class="book-info">
        <div class="book-category">${escapeHtml(categoriaDisplay)}</div>
        <div class="book-title">${escapeHtml(l.titulo)}</div>
        <div class="book-author">${escapeHtml(autorDisplay)}</div>
      </div>
    </div>
    `;
  }).join('');

  carregarCapas(grid, new Map(pagina.map(l => [String(l.supabaseId || l.id), l])));
  renderPaginacao(todos.length);
}
window.renderGrid = renderGrid;

/* ========================= */
/* PAGINAÇÃO INTELIGENTE     */
/* ========================= */
function renderPaginacao(total) {
  const pag = document.getElementById('pagination');
  if (!pag) return;

  const pages = Math.ceil(total / POR_PAGINA);
  if (pages <= 1) { 
    pag.innerHTML = ''; 
    return; 
  }

  let html = `<button class="page-btn nav-btn" onclick="goPage(${paginaAtual - 1})" ${paginaAtual === 1 ? 'disabled' : ''}>‹</button>`;

  const delta = 2;
  const range = [];
  const rangeWithDots = [];
  let lastPage;

  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || (i >= paginaAtual - delta && i <= paginaAtual + delta)) {
      range.push(i);
    }
  }

  for (let i of range) {
    if (lastPage) {
      if (i - lastPage === 2) {
        rangeWithDots.push(lastPage + 1);
      } else if (i - lastPage !== 1) {
        rangeWithDots.push('...');
      }
    }
    rangeWithDots.push(i);
    lastPage = i;
  }

  rangeWithDots.forEach(p => {
    if (p === '...') {
      html += `<span class="page-dots">...</span>`;
    } else {
      html += `<button class="page-btn ${p === paginaAtual ? 'active' : ''}" onclick="goPage(${p})">${p}</button>`;
    }
  });

  html += `<button class="page-btn nav-btn" onclick="goPage(${paginaAtual + 1})" ${paginaAtual === pages ? 'disabled' : ''}>›</button>`;

  pag.innerHTML = html;
} 

function goPage(n) {
  paginaAtual = n;
  renderGrid();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.goPage = goPage;

/* ========================= */
/* CONTROLES VISUAIS & NAVEGAÇÃO */
/* ========================= */
function setView(mode) {
  viewMode = mode;
  document.getElementById('btn-grid')?.classList.toggle('active', mode === 'grid');
  document.getElementById('btn-list')?.classList.toggle('active', mode === 'list');
  renderGrid();
}
window.setView = setView;

// Listeners de pesquisa e categorias
document.getElementById('search-input')?.addEventListener('input', (e) => {
  filtroTexto = e.target.value;
  paginaAtual = 1;
  renderGrid();
});

document.getElementById('filter-categoria')?.addEventListener('change', (e) => {
  filtroCateg = e.target.value;
  paginaAtual = 1;
  renderGrid();
});

document.getElementById('btnAtualizarAcervo')?.addEventListener('click', () => {
  window.location.reload();
});

/* ========================= */
/* LÓGICA DO BOTÃO VOLTAR    */
/* ========================= */
document.getElementById('btnVoltar')?.addEventListener('click', () => {
  const email = usuarioAtual?.email?.toLowerCase() || '';

  if (email.includes('@educar')) {
    window.location.href = 'telaProfessor.html';
  } else if (email.includes('@estudante')) {
    window.location.href = 'indexTelaAluno.html';
  } else {
    window.location.href = 'indexTelaAluno.html';
  }
});

window.recarregarAcervo = carregarLivros;
window.PageGuard?.enablePullToRefresh(carregarLivros);

/* ========================= */
/* MODAL DETALHES            */
/* ========================= */
async function openModal(id) {
  const l = LIVROS.find(x => String(x.id) === String(id) || String(x.supabaseId) === String(id));
  if (!l) {
    console.error("Livro não encontrado:", id);
    return;
  }

  const reserveId = l.supabaseId || l.id;
  const autorDisplay = Array.isArray(l.autores) ? l.autores.join(', ') : (l.autores || 'Autor desconhecido');
  const categoriaDisplay = l.categoria || 'Geral';
  const cor = l.cor || '#E8EDFF';
  const emoji = l.emoji || '📖';

  const isCarregando = reservasEmAndamento.has(reserveId);

  document.getElementById('modal-body').innerHTML = `
    <div class="modal-book-header">
      <div class="modal-cover" style="background:${escapeHtml(cor)}">
        ${imagemCapa(l, reserveId)}
      </div>
      <div class="modal-book-meta">
        <div class="modal-category">${escapeHtml(categoriaDisplay)}</div>
        <div class="modal-book-title" style="font-size: 20px; font-weight: bold; margin-bottom: 5px;">${escapeHtml(l.titulo)}</div>
        <div class="modal-book-author">${escapeHtml(autorDisplay)}</div>
      </div>
    </div>
    
    <div class="modal-info-grid" style="margin-top: 15px;">
      <div class="modal-info-item"><label>Exemplares</label><span>${escapeHtml(l.firestoreId ? l.quantidadeTotal : l.quantidadeCatalogo ?? 'Não configurado')}</span></div>
      <div class="modal-info-item"><label>Disponíveis para reserva</label><span>${escapeHtml(l.quantidadeDisponivel)}</span></div>
      <div class="modal-info-item"><label>ISBN</label><span>${escapeHtml(l.isbn || '-')}</span></div>
      <div class="modal-info-item"><label>Editora</label><span>${escapeHtml(l.editora || '-')}</span></div>
    </div>

    <div class="modal-desc-title" style="font-weight: bold; margin-top: 15px; margin-bottom: 5px;">Sinopse</div>
    <p class="modal-desc" style="color:#555; font-size:14px; line-height:1.5;">${escapeHtml(l.desc || l.descricao || 'Nenhuma sinopse cadastrada para este exemplar.')}</p>
    
    <div class="modal-actions" style="margin-top:20px; display:flex; gap: 10px;">
      <button
        class="btn-primary btn-reserve"
        style="flex: 1;"
        data-reserve-id="${reserveId}"
        onclick="reservarLivro(${argumentoHtml(reserveId)})"
        ${isCarregando ? 'disabled aria-busy="true"' : ''}>
        ${isCarregando ? '⏳ Reservando...' : '📖 Reservar Livro'}
      </button>
      <button class="btn-outline" onclick="closeModal()" style="border: 1px solid #ccc; background: white; padding: 10px 20px; border-radius: 8px; cursor: pointer;">Fechar</button>
    </div>
  `;

  const modal = document.getElementById('modal-body');
  adicionarEditorQuantidade(modal, l, async () => { await carregarLivros(); openModal(id); });
  const mapa = new Map([[String(reserveId), l]]);
  carregarCapas(modal, mapa);
  adicionarEditorCapa(modal, l, (imagem, atualizarModal) => {
    l.capa = imagem;
    renderGrid();
    if (!atualizarModal) return;
    const cover = modal.querySelector('.modal-cover');
    cover.innerHTML = imagemCapa(l, reserveId);
    carregarCapas(cover, mapa);
  });
  document.getElementById('modal-overlay').classList.add('open');
}
window.openModal = openModal;

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
}
window.closeModal = closeModal;

function closeModalOnOverlay(e) {
  if (e.target === document.getElementById('modal-overlay')) {
    closeModal();
  }
}
window.closeModalOnOverlay = closeModalOnOverlay;

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function setReservaLivroLoading(livroId, loading) {
  document.querySelectorAll(`[data-reserve-id="${livroId}"]`).forEach((button) => {
    button.disabled = loading;
    button.setAttribute("aria-busy", loading ? "true" : "false");
    button.textContent = loading ? "⏳ Reservando..." : "📖 Reservar Livro";
  });
}

/* ========================= */
/* SOLICITAR RESERVA         */
/* ========================= */
async function reservarLivro(livroId) {
  if (reservasEmAndamento.has(livroId)) return;

  reservasEmAndamento.add(livroId);
  setReservaLivroLoading(livroId, true);

  try {
    const livro = LIVROS.find(x => String(x.id) === String(livroId) || String(x.supabaseId) === String(livroId));
    if (!livro) throw new Error("Livro não encontrado.");

    if (!usuarioAtual) {
      window.showAppMessage?.("Faça login para solicitar uma reserva.");
      return;
    } 

    await ReservaService.solicitarReserva({
      supabaseId: livro.supabaseId || livro.id
    });

    window.showAppMessage?.("Livro solicitado com sucesso!");
    closeModal();
    try {
      const atualizado = await LivroService.buscarLivroCompleto(livro.supabaseId || livro.id);
      LIVROS = LIVROS.map(item => String(item.supabaseId || item.id) === String(livro.supabaseId || livro.id) ? atualizado : item);
      renderStats();
      renderGrid();
    } catch (error) {
      console.error('Reserva confirmada; não foi possível atualizar a disponibilidade:', error);
      window.showAppMessage?.('Reserva confirmada. Atualize o acervo para conferir a disponibilidade.');
    }

  } catch (error) {
    console.error(error);
    window.showAppMessage?.(error.message || "Erro ao solicitar reserva.");
  } finally {
    reservasEmAndamento.delete(livroId);
    setReservaLivroLoading(livroId, false);
  }
}
window.reservarLivro = reservarLivro;
