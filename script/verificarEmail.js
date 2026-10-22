import { onAuthStateChanged, reload, sendEmailVerification, signOut } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import { doc, getDocFromServer } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";
import { auth } from "../firebase/auth.js";
import { db } from "../firebase/firestore.js";
import { destinoPerfilLogin } from "./loginAccess.js";

const feedback = document.getElementById("verification-feedback");
const conferir = document.getElementById("btn-check-verification");
const reenviar = document.getElementById("btn-resend-verification");
let verificando = false;
let proximoEnvio = 0;
auth.languageCode = "pt-BR";

async function verificar(manual = false) {
  const user = auth.currentUser;
  if (!user || verificando) return;
  verificando = true;
  conferir.disabled = true;
  try {
    await reload(user);
    // Atualiza a claim usada pelas regras do banco depois da confirmação.
    await user.getIdToken(true);
    const snapshot = await getDocFromServer(doc(db, "usuarios", user.uid));
    const destino = destinoPerfilLogin(snapshot.exists() ? snapshot.data() : null, user.emailVerified);
    if (destino !== "verificarEmail.html") {
      feedback.textContent = "E-mail confirmado! Liberando acesso…";
      window.location.replace(destino);
    } else if (manual) {
      feedback.textContent = "Aguardando verificação. Abra o link enviado ao seu e-mail e tente novamente.";
    }
  } catch (error) {
    const mensagens = {
      "access/blocked": "Seu acesso está bloqueado ou desativado. Procure a biblioteca.",
      "access/missing-profile": "Cadastro não encontrado. Procure a biblioteca.",
      "access/invalid-profile": "Seu perfil precisa ser corrigido. Procure a biblioteca."
    };
    feedback.textContent = mensagens[error.code] || "Não foi possível conferir agora. Verifique a conexão e tente novamente.";
  } finally {
    verificando = false;
    conferir.disabled = false;
  }
}

reenviar.addEventListener("click", async () => {
  if (!auth.currentUser || reenviar.disabled || Date.now() < proximoEnvio) return;
  reenviar.disabled = true;
  enviando = true;
  try {
    await sendEmailVerification(auth.currentUser);
    feedback.textContent = "E-mail enviado. Confira sua caixa de entrada e a pasta de spam.";
    proximoEnvio = Date.now() + 60000;
  } catch (error) {
    feedback.textContent = error.code === "auth/too-many-requests"
      ? "Muitas solicitações. Aguarde um pouco antes de reenviar."
      : "Não foi possível enviar o e-mail. Confira sua conexão e tente novamente.";
    if (error.code === "auth/too-many-requests") proximoEnvio = Date.now() + 60000;
  } finally {
    enviando = false;
    reenviar.disabled = Date.now() < proximoEnvio;
  }
});
conferir.addEventListener("click", () => verificar(true));
document.getElementById("btn-verification-logout").addEventListener("click", async () => {
  try { await signOut(auth); window.location.replace("login.html"); }
  catch { feedback.textContent = "Não foi possível sair. Tente novamente."; }
});
onAuthStateChanged(auth, user => {
  if (!user) return window.location.replace("login.html");
  document.getElementById("verification-email").textContent = user.email || "E-mail indisponível";
  verificar();
});
window.addEventListener("focus", () => verificar());
let ultimaConsulta = Date.now();
let enviando = false;
const timer = setInterval(() => {
  const segundos = Math.ceil((proximoEnvio - Date.now()) / 1000);
  reenviar.disabled = enviando || segundos > 0;
  reenviar.textContent = segundos > 0 ? `Reenviar em ${segundos}s` : "Enviar / reenviar e-mail de confirmação";
  if (!document.hidden && Date.now() - ultimaConsulta >= 15000) {
    ultimaConsulta = Date.now();
    verificar();
  }
}, 1000);
window.addEventListener("pagehide", () => clearInterval(timer));
