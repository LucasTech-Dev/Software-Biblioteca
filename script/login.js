import {

  signInWithEmailAndPassword,
  signOut

}

from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";


// ========================================
// IMPORT FIREBASE AUTH
// ========================================

import { auth } from "../firebase/auth.js";
import { db } from "../firebase/firestore.js";
import { doc, getDocFromServer } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";
import { destinoPerfilLogin } from "./loginAccess.js";
import { identificarPerfilEmail, preverPerfilEmail } from "./registrationProfile.js";

// ========================================
// CONTROLE DE PERFIL
// ========================================

let role = null;

 

const lbl =
  document.getElementById("lbl-id");

const inp =
  document.getElementById("inp-id");

const inpSenha = document.getElementById("inp-senha");
const feedback = document.getElementById("msg-feedback");
const togglePassword = document.getElementById("toggle-password");

togglePassword?.addEventListener("click", () => {
  const senhaVisivel = inpSenha.type === "text";
  inpSenha.type = senhaVisivel ? "password" : "text";
  togglePassword.textContent = senhaVisivel ? "Mostrar" : "Ocultar";
  togglePassword.setAttribute("aria-label", senhaVisivel ? "Mostrar senha" : "Ocultar senha");
});



// ========================================
// SELECIONAR PERFIL
// ========================================

function atualizarPerfil() {
  role = preverPerfilEmail(inp.value);
  for (const perfil of ["professor", "aluno"]) {
    const caixa = document.getElementById(`opt-${perfil}`);
    caixa.classList.toggle("active", role === perfil);
    caixa.setAttribute("aria-pressed", String(role === perfil));
  }
  document.getElementById("role-status").textContent = role
    ? `Perfil identificado: ${role === "professor" ? "Professor" : "Aluno"}.`
    : "";
}

inp.addEventListener("input", () => {
  clearError();
  atualizarPerfil();
});
atualizarPerfil();
inpSenha.addEventListener("input", clearError);

function mostrarFeedback(mensagem) {
  feedback.textContent = mensagem;
  feedback.focus();
}

// ========================================
// LIMPAR ERRO
// ========================================

function clearError() {
  feedback.textContent = '';
  for (const input of [inp, inpSenha]) {
    input.setAttribute('aria-invalid', 'false');
    input.classList.toggle('input-error', false);
  }


  const campo =
    document.getElementById("inp-id");


  campo.style.borderColor = "";


  const msg =
    document.getElementById(
      "msg-email-invalido"
    );


  if (msg) {

    msg.remove();
  }
}



// ========================================
// MOSTRAR ERRO
// ========================================

function showError(message) {

  clearError();


  const campo =
    document.getElementById("inp-id");


  campo.style.borderColor = "red";
  campo.setAttribute("aria-invalid", "true");


  const msg =
    document.createElement("span");


  msg.id =
    "msg-email-invalido";

  msg.textContent = message;


  msg.style.color = "red";

  msg.style.fontSize = "13px";

  msg.style.marginTop = "5px";

  msg.style.display = "block";


  campo.insertAdjacentElement(
    "afterend",
    msg
  );
}



// ========================================
// LOGIN
// ========================================

window.handleLogin =
async function () {
  if (document.getElementById("btn-entrar").disabled) return;


  // =====================================
  // PEGAR CAMPOS
  // =====================================

  const id =
    document
      .getElementById("inp-id")
      .value
      .trim();


  const senha =
    document
      .getElementById("inp-senha")
      .value;



  // =====================================
  // VALIDAR CAMPOS
  // =====================================

  if (!id || !senha) {

    mostrarFeedback("Preencha o e-mail e a senha para entrar.");

    return;
  }


  clearError();



  atualizarPerfil();
  const perfilLogin = identificarPerfilEmail(id);
  if (!perfilLogin) {
    showError("Informe seu e-mail institucional @educar ou @estudante completo.");
    inp.focus();
    return;
  }

  // =====================================
  // BOTÃO
  // =====================================

  const btn =
    document.getElementById(
      "btn-entrar"
    );


  btn.textContent =
    "Verificando...";

  btn.disabled = true;



  // =====================================
  // LOGIN FIREBASE
  // =====================================

  let autenticado = false;
  try {

    const response =

      await signInWithEmailAndPassword(

        auth,

        id,

        senha
      );


    autenticado = true;
    const snapshot = await getDocFromServer(doc(db, "usuarios", response.user.uid));
    const destino = destinoPerfilLogin(snapshot.exists() ? snapshot.data() : null, response.user.emailVerified);
    window.location.href = destino;

  }


  catch (error) {

    if (autenticado) {
      try { await signOut(auth); }
      catch (logoutError) { console.error("Não foi possível encerrar a sessão:", logoutError); }
    }

    const mensagens = {
      "auth/user-not-found": "E-mail ou senha incorretos.",
      "auth/wrong-password": "E-mail ou senha incorretos.",
      "auth/invalid-credential": "E-mail ou senha incorretos.",
      "auth/invalid-login-credentials": "E-mail ou senha incorretos.",
      "auth/invalid-email": "Confira o formato do e-mail.",
      "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente novamente.",
      "auth/network-request-failed": "Sem conexão. Confira sua internet e tente novamente.",
      "auth/user-disabled": "Seu acesso está desativado. Procure a biblioteca.",
      "access/blocked": "Seu acesso está bloqueado ou desativado. Procure a biblioteca.",
      "access/missing-profile": "Sua conta não possui cadastro na biblioteca. Procure a biblioteca.",
      "access/invalid-profile": "Seu perfil de acesso precisa ser corrigido. Procure a biblioteca.",
      "permission-denied": "Não foi possível consultar seu cadastro. Procure a biblioteca.",
      "unavailable": "Não foi possível conectar ao banco. Tente novamente."
    };
    const mensagem = mensagens[error?.code] || "Não foi possível entrar. Tente novamente.";

    const credenciaisInvalidas = ['auth/user-not-found', 'auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(error?.code);
    if (credenciaisInvalidas) {
      for (const input of [inp, inpSenha]) {
        input.setAttribute('aria-invalid', 'true');
        input.classList.toggle('input-error', true);
      }
    }
    mostrarFeedback(mensagem);
    if (!credenciaisInvalidas) window.showAppMessage?.(mensagem);


    btn.textContent =
      "Entrar";

    btn.disabled = false;
  }
};
