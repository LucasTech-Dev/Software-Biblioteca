import { doc, getDocFromServer } from 'https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js';
import { auth } from '../firebase/auth.js';
import { db } from '../firebase/firestore.js';
import { destinoPerfilLogin } from './loginAccess.js';
import CapasService from '../firebase/services/CapasService.js';

export async function prepararImagem(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use uma imagem JPG, PNG ou WebP.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Escolha uma imagem de até 5 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw new Error('A resolução da imagem é muito alta. Escolha uma imagem menor.');
    const scale = Math.min(1, 360 / bitmap.width, 540 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.82, .65, .45]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= 240000) return data;
    }
    throw new Error('Não foi possível reduzir a imagem. Escolha um arquivo menor.');
  } finally { bitmap.close(); }
}

export async function adicionarEditorCapa(root, book, onSaved) {
  const details = document.createElement('details');
  details.className = 'cover-editor'; details.hidden = true;
  root.append(details);
  try {
    const user = auth.currentUser;
    if (!user?.emailVerified) return;
    const snap = await getDocFromServer(doc(db, 'usuarios', user.uid));
    if (destinoPerfilLogin(snap.exists() ? snap.data() : null, true) !== 'telaProfessor.html' || !details.isConnected) return;
  } catch { details.remove(); return; }
  details.hidden = false;
  details.innerHTML = `<summary>Adicionar ou trocar capa</summary>
    <form class="cover-editor-form">
      <p>Escolha a capa correta desta edição. A imagem será compartilhada com os leitores da biblioteca.</p>
      <label>Enviar imagem <input name="arquivo" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <span class="cover-editor-hint">JPG, PNG ou WebP, até 5 MB.</span>
      <label>Ou informe o endereço da imagem <input name="url" type="url" placeholder="https://…" autocomplete="off"></label>
      <img class="cover-editor-preview" alt="Prévia da nova capa" hidden referrerpolicy="no-referrer">
      <button type="submit" class="btn-primary" data-page-guard-click="manual">Salvar capa</button>
      <p class="cover-editor-status" role="status" aria-live="polite"></p>
    </form>`;
  const form = details.querySelector('form');
  const file = form.elements.arquivo;
  const url = form.elements.url;
  const preview = form.querySelector('img');
  const button = form.querySelector('button');
  const status = form.querySelector('[role="status"]');
  let imagem = '', version = 0, ocupado = false;
  const showPreview = value => {
    preview.hidden = !value;
    if (value) preview.src = value; else preview.removeAttribute('src');
  };
  file.addEventListener('change', async () => {
    const atual = ++version;
    imagem = ''; url.value = ''; status.textContent = ''; showPreview('');
    if (!file.files[0]) return;
    button.disabled = true;
    try {
      const converted = await prepararImagem(file.files[0]);
      if (atual !== version) return;
      imagem = converted; showPreview(imagem);
    } catch (error) { if (atual === version) status.textContent = error.message; }
    finally { if (atual === version) button.disabled = ocupado; }
  });
  url.addEventListener('input', () => {
    version++; file.value = ''; imagem = ''; status.textContent = ''; button.disabled = ocupado;
    try { const value = new URL(url.value); if (value.protocol === 'https:') imagem = value.href; } catch {}
    showPreview(imagem);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (ocupado || button.disabled) return;
    if (!imagem) { status.textContent = 'Escolha uma imagem ou informe um endereço HTTPS válido.'; return; }
    if (!preview.complete || preview.naturalWidth < 5 || preview.naturalHeight < 5) {
      status.textContent = 'Aguarde a prévia carregar. Se a imagem não aparecer, escolha outro arquivo ou endereço.'; return;
    }
    ocupado = true; button.disabled = true; file.disabled = url.disabled = true;
    status.textContent = 'Salvando capa…';
    try {
      await CapasService.salvar(book.supabaseId ?? book.id, imagem);
      onSaved(imagem, details.isConnected);
      status.textContent = 'Capa salva e disponível para os leitores.';
    } catch (error) {
      status.textContent = error.code === 'permission-denied'
        ? 'Seu acesso não permite salvar esta capa. Procure a biblioteca.'
        : 'Não foi possível salvar a capa. Verifique a conexão e tente novamente.';
    } finally { ocupado = false; button.disabled = false; file.disabled = url.disabled = false; }
  });
}
