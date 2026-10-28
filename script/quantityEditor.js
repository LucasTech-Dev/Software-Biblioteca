import { doc, getDocFromServer } from 'https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js';
import { auth } from '../firebase/auth.js';
import { db } from '../firebase/firestore.js';
import { destinoPerfilLogin } from './loginAccess.js';

async function professorAtual() {
  const user = auth.currentUser;
  if (!user?.emailVerified) return false;
  const snap = await getDocFromServer(doc(db, 'usuarios', user.uid));
  return destinoPerfilLogin(snap.exists() ? snap.data() : null, true) === 'telaProfessor.html';
}

export async function adicionarEditorQuantidade(root, book, onSaved) {
  try { if (!await professorAtual() || !root.isConnected) return; } catch { return; }
  const details = document.createElement('details');
  details.className = 'quantity-editor';
  details.innerHTML = `<summary>Alterar quantidade de exemplares</summary>
    <form class="cover-editor-form">
      <label>Quantidade total <input type="number" name="quantidade" min="0" max="2147483647" step="1" required></label>
      <p>Reduza apenas exemplares livres. Reservas e empréstimos em andamento serão preservados.</p>
      <button type="submit" class="btn-primary" data-page-guard-click="manual">Salvar quantidade</button>
      <p role="status" aria-live="polite"></p>
    </form>`;
  root.append(details);
  const form = details.querySelector('form'), input = form.elements.quantidade;
  input.value = book.firestoreId ? book.quantidadeTotal : book.quantidadeCatalogo ?? 1;
  let ocupado = false;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (ocupado || !form.reportValidity()) return;
    ocupado = true;
    const button = form.querySelector('button'), status = form.querySelector('[role="status"]');
    button.disabled = true; status.textContent = 'Salvando quantidade…';
    try {
      const { default: QuantidadeService } = await import('../firebase/services/QuantidadeService.js');
      await QuantidadeService.salvar(book.supabaseId ?? book.id, Number(input.value));
      status.textContent = 'Quantidade salva.';
      await onSaved?.();
    } catch (error) { status.textContent = error.message || 'Não foi possível salvar a quantidade.'; }
    finally { ocupado = false; button.disabled = false; }
  });
}

export async function adicionarInicializacaoCatalogo(onSaved) {
  try { if (!await professorAtual()) return; } catch { return; }
  const anchor = document.getElementById('btnImportarLivro');
  if (!anchor || document.getElementById('btnInicializarQuantidades')) return;
  const button = document.createElement('button');
  button.id = 'btnInicializarQuantidades'; button.className = 'btn-secondary';
  button.textContent = 'Disponibilizar catálogo';
  anchor.after(button);
  button.addEventListener('click', async () => {
    if (!await window.showAppConfirm('Disponibilizar os livros do catálogo com as quantidades do Supabase? As quantidades e movimentações já registradas serão preservadas.')) return;
    button.disabled = true;
    try {
      const { default: QuantidadeService } = await import('../firebase/services/QuantidadeService.js');
      const result = await QuantidadeService.inicializarCatalogo((n, total) => { button.textContent = `Disponibilizando ${n}/${total}…`; });
      await onSaved?.();
      window.showAppMessage?.(result.falhas.length
        ? `${result.processados} livros conferidos; ${result.falhas.length} pendências. Primeira: livro ${result.falhas[0].id}: ${result.falhas[0].mensagem}`
        : `${result.total} livros conferidos e disponíveis conforme o estoque.`);
    } catch (error) { window.showAppMessage?.(error.message); }
    finally { button.disabled = false; button.textContent = 'Disponibilizar catálogo'; }
  });
}
