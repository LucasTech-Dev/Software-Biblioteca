import { escapeHtml } from './safeHtml.js';
// ========================================
// IMPORTS
// ========================================
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import { auth } from "../firebase/auth.js";
import UsuarioService from "../firebase/services/UsuarioService.js";
import EmprestimoService from "../firebase/services/EmprestimoService.js";
import NotificacaoService from "../firebase/services/NotificacaoService.js";

window.PageGuard?.hold();

// ========================================
// ELEMENTOS
// ========================================
const nomeUsuario = document.getElementById("nomeUsuario");
const matriculaUsuario = document.getElementById("matriculaUsuario");
const turmaUsuario = document.getElementById("turmaUsuario");
const moedasUsuario = document.getElementById("moedasUsuario");
const historicoDiv = document.getElementById("historicoLeituras");
const notificacoesDiv = document.getElementById("notificacoes");
const heroTitulo = document.querySelector(".hero h1");
const btnVoltar = document.getElementById("btnVoltar");

// ========================================
// FORMATADOR DE DATA
// ========================================
function formatar(timestamp) {
  if (!timestamp) return "-";
  if (typeof timestamp.toDate === "function") {
    return timestamp.toDate().toLocaleDateString("pt-BR");
  }
  return new Date(timestamp).toLocaleDateString("pt-BR");
}

// ========================================
// RENDERIZAR HISTÓRICO
// ========================================
function renderHistorico(historico) {
  historicoDiv.innerHTML = "";

  if (!historico || historico.length === 0) {
    historicoDiv.innerHTML = `
      <div class="item">
        Nenhum livro retirado.
      </div>
    `;
    return;
  }

  historico.forEach((livro) => {
    const div = document.createElement("div");
    div.className = "item";

    const titulo = livro.titulo || livro.tituloLivro || "Livro sem título";
    const retirada = formatar(livro.retiradoEm || livro.dataRetirada);
    const devolucao = formatar(livro.devolvidoEm || livro.dataDevolucao || livro.atualizadoEm);

    div.innerHTML = `
      <strong>${escapeHtml(titulo)}</strong>
      • Retirada: ${retirada}
      • Devolução: ${devolucao}
      • Status: Devolvido
    `;

    historicoDiv.appendChild(div);
  });
}

// ========================================
// RENDERIZAR NOTIFICAÇÕES
// ========================================
function renderNotificacoes(notificacoes) {
  notificacoesDiv.innerHTML = "";

  if (!notificacoes || notificacoes.length === 0) {
    notificacoesDiv.innerHTML = `
      <div class="notif">
        Nenhuma notificação.
      </div>
    `;
    return;
  }

  notificacoes.forEach((notif) => {
    const div = document.createElement("div");
    div.className = `notif ${notif.lida ? "lida" : "nao-lida"}`;

    const mensagem = notif.mensagem || "Nova atualização no sistema.";
    const dataNotif = formatar(notif.data || notif.criadoEm);

    div.innerHTML = `
      <div class="notif-content">
        <span class="notif-text">${escapeHtml(mensagem)}</span>
        <small class="notif-date">${dataNotif}</small>
      </div>
    `;

    notificacoesDiv.appendChild(div);
  });
}

// ========================================
// VERIFICAR LOGIN E CARREGAR DADOS
// ========================================
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "pages/login.html";
    return;
  }

  try {
    // 1. Carrega dados cadastrais do Usuário
    const dados = await UsuarioService.obterUsuario(user.uid);

    if (!dados) {
      window.showAppMessage?.("Usuário não encontrado.");
      return;
    }

    // Configura o redirecionamento dinâmico (Professor vs Aluno)
    if (btnVoltar) {
      const isProfessor = (
        dados.tipo === "professor" || 
        dados.role === "professor" || 
        dados.cargo === "professor" || 
        dados.tipoUsuario === "professor"
      );
      
      const destino = isProfessor ? "telaProfessor.html" : "indexTelaAluno.html";
      btnVoltar.onclick = () => {
        window.location.href = destino;
      };
    }

    // Preenche o perfil na tela
    heroTitulo.innerText = `Bem-vindo(a), ${dados.nome}`;
    nomeUsuario.innerText = dados.nome || "Não definido";
    matriculaUsuario.innerText = dados.matricula || "Não definida";
    turmaUsuario.innerText = dados.turma || "Não definida";
    
    if (moedasUsuario) {
      moedasUsuario.innerText = `${dados.moedas || 0} 🪙`;
    }

    // 2. Carrega histórico do banco de dados
    const historico = await EmprestimoService.listarHistoricoUsuario(user.uid);
    renderHistorico(historico);

    // 3. Carrega notificações
    const notificacoes = await NotificacaoService.listarUsuario(user.uid);
    renderNotificacoes(notificacoes);

  } catch (error) {
    console.error("Erro ao carregar perfil do usuário:", error);
    window.showAppMessage?.("Erro ao carregar perfil.");
  } finally {
    window.PageGuard?.ready();
  }
});

// ========================================
// ATUALIZAR PERFIL / ALTERAR SENHA
// ========================================
document.getElementById("btnAtualizarPerfil")?.addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return;
  const btn = document.getElementById("btnAtualizarPerfil");
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Atualizando...';
  }

  try { 
    const dados = await UsuarioService.obterUsuario(user.uid);
    if (!dados) {
      window.showAppMessage?.("Usuário não encontrado.");
      return;
    }

    heroTitulo.innerText = `Bem-vindo(a), ${dados.nome}`;
    nomeUsuario.innerText = dados.nome || "Não definido";
    matriculaUsuario.innerText = dados.matricula || "Não definida";
    turmaUsuario.innerText = dados.turma || "Não definida";
    
    if (moedasUsuario) {
      moedasUsuario.innerText = `${dados.moedas || 0} 🪙`;
    }

    const historico = await EmprestimoService.listarHistoricoUsuario(user.uid);
    renderHistorico(historico);

    const notificacoes = await NotificacaoService.listarUsuario(user.uid);
    renderNotificacoes(notificacoes);

    window.showAppMessage?.("Dados atualizados com sucesso.");
  } catch (error) {
    console.error(error);
    window.showAppMessage?.("Erro ao atualizar os dados.");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔄 Atualizar Dados';
    }
  }
});

document.getElementById("btnAlterarSenha")?.addEventListener("click", async () => {
  const novaSenha = document.getElementById("novaSenha").value;

  if (novaSenha.length < 6) {
    window.showAppMessage?.("Senha precisa ter no mínimo 6 caracteres.");
    return;
  }

  try {
    await UsuarioService.alterarSenha(novaSenha);
    window.showAppMessage?.("Senha alterada com sucesso!");
    document.getElementById("novaSenha").value = "";
  } catch (error) {
    console.error("Erro ao alterar a senha:", error);
    const mensagem = error.code === 'auth/requires-recent-login'
      ? 'Por segurança, saia e entre novamente na conta antes de alterar a senha.'
      : error.code === 'auth/weak-password' ? 'Escolha uma senha mais forte.' : 'Não foi possível alterar a senha. Tente novamente.';
    window.showAppMessage?.(mensagem);
  }
});