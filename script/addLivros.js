import { imagemCapa, carregarCapas } from './bookCovers.js';
import LivroService from '../firebase/services/LivroService.js';
import SupabaseLivroService from '../firebase/services/SupabaseLivroService.js';
import BookEnrichmentService, { urlSegura } from '../firebase/services/BookEnrichmentService.js';
import UsuarioService from '../firebase/services/UsuarioService.js';
import { auth } from '../firebase/auth.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js';
import { BookRegistration } from './bookRegistration.js';

window.PageGuard?.hold();
const form = document.getElementById('book-form');
const search = document.getElementById('search-book');
const status = document.getElementById('book-status');
const overlay = document.getElementById('modal-overlay');
const dialog = overlay.querySelector('[role="dialog"]');
const body = document.getElementById('modal-body');
const title = document.getElementById('modal-title');
const close = document.getElementById('close-book-modal');
let autorizado = false;
let focoAnterior;
let fechamentoTimer;
let resultadoVisivel = false;

function limparTemporizador() {
  window.clearInterval(fechamentoTimer);
  fechamentoTimer = undefined;
}
window.addEventListener('pagehide', limparTemporizador);

async function autorizar() {
  const user = auth.currentUser;
  const perfil = user && await UsuarioService.obterUsuario(user.uid);
  if (!perfil || perfil.perfil !== 'professor') throw new Error('Apenas professores autenticados podem cadastrar livros.');
}
const fluxo = new BookRegistration({ catalogo: SupabaseLivroService, acervo: LivroService,
  enriquecimento: BookEnrichmentService, autorizar });

onAuthStateChanged(auth, async user => {
  autorizado = false;
  search.disabled = true;
  status.textContent = 'Verificando autorização do professor…';
  try {
    if (!user) { window.location.href = 'login.html'; return; }
    await autorizar();
    autorizado = true;
    search.disabled = fluxo.ocupado;
    status.textContent = '';
  } catch (error) { status.textContent = error.message; }
  finally { window.PageGuard?.ready(); }
}, error => {
  autorizado = false;
  search.disabled = true;
  status.textContent = `Não foi possível verificar a autenticação: ${error.message}`;
  window.PageGuard?.ready();
});

function el(tag, text, parent = body) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}
function dados(livro, parent = body) {
  const dl = el('dl', null, parent);
  const campos = { titulo: 'Título', autores: 'Autores', isbn: 'ISBN', categorias: 'Categorias / assuntos',
    descricao: 'Descrição / sinopse', editora: 'Editora (somente prévia)',
    publicacao: 'Publicação (somente prévia)', paginas: 'Páginas (somente prévia)', fonte: 'Fonte', correspondencia: 'Correspondência',
    id: 'ID do livro', quantidade: 'Exemplares adicionados' };
  for (const [key, label] of Object.entries(campos)) {
    const value = Array.isArray(livro[key]) ? livro[key].join(', ') : livro[key];
    if (value == null || value === '') continue;
    el('dt', label, dl); el('dd', String(value), dl);
  }
  const capa = urlSegura(livro.capa);
  if (capa) {
    const cover = el('div', null, parent);
    cover.innerHTML = imagemCapa(livro, 'previa');
    cover.querySelector('img').classList.add('book-cover');
    carregarCapas(cover, new Map([['previa', livro]]));
  }
}
function abrir(titulo) {
  limparTemporizador();
  if (overlay.hidden && !focoAnterior) focoAnterior = document.activeElement;
  title.textContent = titulo;
  body.replaceChildren();
  overlay.hidden = false; overlay.inert = false;
  overlay.classList.add('open');
  form.inert = true;
  dialog.focus();
}
function cancelar() {
  if (!fluxo.cancelar()) return;
  limparTemporizador();
  overlay.classList.remove('open'); overlay.hidden = true; overlay.inert = true;
  form.inert = false;
  status.textContent = resultadoVisivel ? '' : 'Cadastro cancelado.';
  resultadoVisivel = false;
  delete dialog.dataset.estado;
  close.setAttribute('aria-label', 'Fechar prévia');
  (focoAnterior || search).focus();
}
function acoes(label, action) {
  const row = el('div'); row.className = 'book-actions';
  const cancel = el('button', 'Cancelar', row); cancel.type = 'button'; cancel.className = 'btn btn-outline';
  cancel.addEventListener('click', cancelar);
  const ok = el('button', label, row); ok.type = 'button'; ok.className = 'btn btn-primary';
  // O estado ocupado controla todo o período de gravação e verificação,
  // sem a liberação automática após 30 segundos do PageGuard.
  ok.setAttribute('data-page-guard-click', 'manual');
  ok.addEventListener('click', action);
}
function previa() {
  abrir('Confira as informações do livro');
  el('h4', 'Dados informados pelo professor');
  dados({ titulo: fluxo.entrada.titulo, autores: [fluxo.entrada.autor], isbn: fluxo.entrada.isbn });
  for (const aviso of fluxo.resultado.avisos) el('p', aviso);
  const candidatos = fluxo.resultado.candidatos;
  if (!candidatos.length) {
    el('p', 'Não foi possível encontrar informações adicionais sobre este livro nas fontes consultadas. Você ainda pode cadastrá-lo utilizando os dados informados.');
  } else {
    el('p', 'Escolha e confira o resultado correto. As fontes podem divergir, inclusive do título e autor informados. Campos vazios podem ser complementados pela outra fonte quando o ISBN, título e autor forem compatíveis. Dados ausentes de título ou autor serão mantidos conforme informado pelo professor.');
    candidatos.forEach((b, i) => {
      const field = el('fieldset');
      const legend = el('legend', `Resultado ${i + 1} — ${b.fonte}`, field);
      const label = el('label', null, field);
      const radio = el('input', null, label);
      radio.type = 'radio'; radio.name = 'book-candidate'; radio.value = String(i);
      radio.checked = candidatos.length === 1;
      label.append(document.createTextNode(' Usar estas informações'));
      dados(b, field);
      if (b.fontesComplementares?.length) el('p', `Dados complementados por ${b.fontesComplementares.join(', ')} para o mesmo ISBN.`, field);
      legend.id = `candidate-${i}`;
      field.setAttribute('aria-labelledby', legend.id);
    });
    el('p', 'Gravamos título, autores, ISBN, categorias, capa e descrição. Outros dados disponíveis aparecem somente para conferência, pois o esquema completo não pôde ser confirmado.');
  }
  const erro = el('p'); erro.setAttribute('role', 'alert');
  acoes(candidatos.length ? 'Confirmar informações' : 'Continuar cadastro', () => {
    try {
      const selected = body.querySelector('input[name="book-candidate"]:checked');
      fluxo.confirmarPrevia(selected ? Number(selected.value) : -1);
      confirmacao();
    } catch (error) { erro.textContent = error.message; }
  });
}
function ocupado(value) {
  dialog.setAttribute('aria-busy', String(value));
  dialog.querySelectorAll('button').forEach(button => { button.disabled = value; });
  search.disabled = value || !autorizado;
}
function mostrarResultado(resultado) {
  const sucesso = resultado.estado === 'sucesso';
  abrir(sucesso ? 'Livro adicionado com sucesso!' : resultado.estado === 'incerto'
    ? 'Não foi possível confirmar o cadastro' : 'Não foi possível concluir o cadastro');
  resultadoVisivel = true;
  dialog.dataset.estado = sucesso ? 'sucesso' : 'erro';
  close.setAttribute('aria-label', 'Fechar resultado');
  const painel = el('section'); painel.className = 'book-result';
  painel.setAttribute('role', sucesso ? 'status' : 'alert');
  const icone = el('span', sucesso ? '✓' : '!', painel);
  icone.className = `book-result-icon ${sucesso ? 'book-result-success' : 'book-result-error'}`;
  icone.setAttribute('aria-hidden', 'true');
  el('p', sucesso ? 'O livro foi cadastrado e está disponível no acervo da biblioteca.' : resultado.mensagem, painel);
  const livro = resultado.livro || fluxo.livro;
  dados({ titulo: livro?.titulo, autores: livro?.autores, isbn: livro?.isbn,
    id: resultado.id, ...(sucesso ? { quantidade: resultado.quantidade } : {}) }, painel);
  if (!sucesso && resultado.quantidade) el('p', `Quantidade solicitada: ${resultado.quantidade}.`, painel);
  if (resultado.id != null) {
    el('p', resultado.catalogo === true ? '✓ Catálogo Supabase verificado'
      : 'Catálogo Supabase não confirmado', painel);
    el('p', resultado.acervo === true ? '✓ Vínculo ao acervo Firebase verificado'
      : resultado.acervo === false ? 'Vínculo ao acervo Firebase não encontrado'
      : 'Vínculo ao acervo Firebase não confirmado', painel);
    el('p', resultado.quantidadeConfirmada ? '✓ Quantidade de exemplares verificada'
      : 'Quantidade de exemplares não confirmada', painel);
  }
  const countdown = sucesso ? el('p', null, painel) : null;
  countdown?.setAttribute('aria-live', 'off');
  const fechar = el('button', 'Fechar', painel);
  fechar.type = 'button'; fechar.className = 'btn btn-primary';
  fechar.addEventListener('click', cancelar);
  if (sucesso) {
    form.reset();
    const prazo = Date.now() + 5000;
    const atualizar = () => {
      const segundos = Math.max(0, Math.ceil((prazo - Date.now()) / 1000));
      countdown.textContent = `Fechando automaticamente em ${segundos} segundos...`;
      if (segundos === 0) cancelar();
    };
    atualizar();
    fechamentoTimer = window.setInterval(atualizar, 1000);
  }
  dialog.focus();
}
function confirmacao() {
  abrir('Confirmação final');
  el('p', 'Confirma o cadastro deste livro no acervo da biblioteca?');
  dados({ ...fluxo.livro, fonte: fluxo.fonte });
  el('p', 'Se o livro já existir no catálogo, seu registro será reutilizado sem alterar os metadados.');
  const labelQuantidade = el('label', 'Quantidade de exemplares (padrão: 1)');
  labelQuantidade.htmlFor = 'book-quantity';
  const quantidade = el('input');
  quantidade.id = 'book-quantity'; quantidade.type = 'number'; quantidade.min = '1'; quantidade.step = '1';
  quantidade.value = String(fluxo.quantidade); quantidade.className = 'input input-bordered w-full';
  const mensagem = el('p'); mensagem.setAttribute('role', 'status'); mensagem.setAttribute('aria-live', 'polite');
  acoes('Sim, cadastrar livro', async () => {
    if (fluxo.ocupado || fluxo.etapa !== 'confirmacao') return;
    fluxo.quantidade = Number(quantidade.value);
    quantidade.disabled = true;
    ocupado(true); dialog.dataset.estado = 'carregando';
    mensagem.textContent = '';
    const spinner = el('span', null, mensagem);
    spinner.className = 'loading loading-spinner loading-sm'; spinner.setAttribute('aria-hidden', 'true');
    mensagem.append(document.createTextNode(' Cadastrando livro... Verificando catálogo e acervo.'));
    try {
      mostrarResultado(await fluxo.salvar());
    } catch (error) { mostrarResultado(error.resultado || { estado: 'erro', mensagem: error.message }); }
    finally { ocupado(false); quantidade.disabled = false; }
  });
}
async function buscarInformacoes(event) {
  event.preventDefault();
  if (!form.reportValidity()) return;
  if (!autorizado || fluxo.ocupado || fluxo.etapa !== 'inicio') return;
  focoAnterior = document.activeElement;
  search.disabled = true; search.textContent = 'Buscando informações...';
  form.setAttribute('aria-busy', 'true'); status.textContent = 'Consultando as fontes bibliográficas…';
  try {
    await fluxo.buscar({ titulo: document.getElementById('add-titulo').value,
      autor: document.getElementById('add-autor').value, isbn: document.getElementById('add-isbn').value });
    status.textContent = ''; previa();
  } catch (error) { status.textContent = error.message; }
  finally { search.disabled = !autorizado; search.textContent = 'Buscar informações do livro'; form.setAttribute('aria-busy', 'false'); }
}
form.addEventListener('submit', buscarInformacoes);
close.addEventListener('click', cancelar);
overlay.addEventListener('click', event => { if (event.target === overlay) cancelar(); });
document.addEventListener('keydown', event => {
  if (overlay.hidden) return;
  if (event.key === 'Escape') { event.preventDefault(); cancelar(); }
  if (event.key === 'Tab') {
    const items = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')];
    const first = items[0], last = items.at(-1);
    if (!first) { event.preventDefault(); dialog.focus(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
      event.preventDefault(); first.focus();
    }
  }
});
