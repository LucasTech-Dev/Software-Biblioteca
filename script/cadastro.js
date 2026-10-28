// ========================================
// IMPORTS
// ========================================

import {
  createUserWithEmailAndPassword,
  deleteUser,
  sendEmailVerification
}

from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";

import {

  doc,
  getDoc,
  setDoc,
  serverTimestamp

} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

import { auth } from "../firebase/auth.js";

import { db } from "../firebase/firestore.js";
import { identificarPerfilEmail, preverPerfilEmail, extrairMatriculaEmail } from "./registrationProfile.js";


// ========================================
// ROLE
// ========================================

let roleSelecionada = "";

const emailInput = document.getElementById("inp-email");
const matriculaInput = document.getElementById("inp-id");
const matriculaAjuda = document.getElementById("matricula-ajuda");
const roleStatus = document.getElementById("role-status");
const feedback = document.getElementById("msg-feedback");
const form = document.getElementById("cadastro-form");
const cadastrarButton = document.getElementById("btn-cadastrar");

function mostrarFeedback(mensagem, tipo = "erro") {
  feedback.textContent = mensagem;
  feedback.className = `msg ${tipo}`;
  feedback.focus();
}

function atualizarPerfil() {
  roleSelecionada = preverPerfilEmail(emailInput.value);

  document.getElementById("opt-professor").classList.toggle("active", roleSelecionada === "professor");
  document.getElementById("opt-aluno").classList.toggle("active", roleSelecionada === "aluno");
  document.getElementById("opt-professor").setAttribute("aria-pressed", String(roleSelecionada === "professor"));
  document.getElementById("opt-aluno").setAttribute("aria-pressed", String(roleSelecionada === "aluno"));

  const ehAluno = roleSelecionada === "aluno";
  const eraAutomatica = matriculaInput.readOnly;
  const matriculaIdentificada = ehAluno ? extrairMatriculaEmail(emailInput.value) : '';
  matriculaInput.readOnly = Boolean(matriculaIdentificada);
  matriculaInput.placeholder = matriculaIdentificada ? 'Preenchida pelo e-mail de estudante' : 'Informe sua matrícula';
  if (matriculaIdentificada) matriculaInput.value = matriculaIdentificada;
  else if (eraAutomatica) matriculaInput.value = '';
  matriculaAjuda.textContent = matriculaIdentificada
    ? 'Matrícula preenchida automaticamente pelo e-mail.'
    : ehAluno ? 'Não identificamos a matrícula no e-mail. Digite sua matrícula neste campo.'
    : 'Informe sua matrícula. Para alunos, ela é extraída do e-mail quando disponível.';


  if (roleSelecionada === "professor") {
    roleStatus.textContent = "Perfil identificado: Professor. Crie sua senha para continuar.";
  } else if (ehAluno) {
    roleStatus.textContent = matriculaIdentificada
      ? `Perfil identificado: Aluno. Matrícula identificada: ${matriculaIdentificada}.`
      : 'Perfil identificado: Aluno. Informe sua matrícula para continuar.';
  } else {
    roleStatus.textContent = emailInput.value.trim()
      ? "E-mail institucional não reconhecido. Use um endereço @educar ou @estudante."
      : "";
  }


}

matriculaInput.addEventListener('input', () => {
  matriculaInput.value = matriculaInput.value.replace(/[^0-9]/g, '');
});

emailInput.addEventListener("input", atualizarPerfil);
atualizarPerfil();

function configurarAlternanciaSenha(inputId, buttonId) {
  const input = document.getElementById(inputId);
  const button = document.getElementById(buttonId);
  button.addEventListener("click", () => {
    const mostrar = input.type === "password";
    input.type = mostrar ? "text" : "password";
    button.textContent = mostrar ? "Ocultar" : "Mostrar";
    button.setAttribute("aria-pressed", String(mostrar));
    button.setAttribute("aria-label", `${mostrar ? "Ocultar" : "Mostrar"} ${inputId === "inp-senha" ? "senha" : "confirmação da senha"}`);
  });
}

configurarAlternanciaSenha("inp-senha", "toggle-senha");
configurarAlternanciaSenha("inp-confirma", "toggle-confirma");

function criarDadosUsuario({ user, nome, matricula, perfil }) {
  return {
    uid: user.uid,
    nome,
    email: user.email,
    matricula,
    perfil,
    ativo: true,
    bloqueado: false,
    livrosPegos: 0,
    reservasAtivas: 0,
    multas: 0,
    totalEmprestimos: 0,
    totalReservas: 0,
    emprestimosOcultos: [],
    reservasOcultas: [],
    ultimoLogin: null,
    criadoEm: serverTimestamp(),
    atualizadoEm: serverTimestamp()
  };
}

function mensagemErroCadastro(error) {
  switch (error?.code) {
    case "auth/email-already-in-use":
      return "Este e-mail já possui uma conta. Entre pela tela de login.";
    case "auth/invalid-email":
      return "O formato do e-mail está inválido. Confira o endereço digitado.";
    case "auth/weak-password":
      return "A senha não atende aos requisitos mínimos do Firebase. Escolha uma senha mais forte.";
    case "auth/operation-not-allowed":
      return "O provedor de autenticação necessário está desativado. Ative E-mail/Senha em Firebase Authentication > Sign-in method.";
    case "auth/unauthorized-domain":
      return "Este domínio ainda não está autorizado no Firebase Authentication. Adicione o domínio atual à lista de domínios autorizados.";
    case "auth/popup-blocked":
      return "O navegador bloqueou a janela Google. Permita pop-ups para este site e tente novamente.";
    case "auth/popup-closed-by-user":
      return "A janela de autenticação foi fechada antes de concluir. Tente novamente.";
    case "auth/account-exists-with-different-credential":
      return "Já existe uma conta com este e-mail usando outro método de login. Entre pelo método original ou solicite a migração da conta.";
    case "auth/too-many-requests":
      return "Muitas tentativas. Aguarde um pouco antes de tentar novamente.";
    case "auth/network-request-failed":
      return "Falha de conexão com o Firebase. Confira sua internet e tente novamente.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "Já existe uma conta com esse e-mail. A senha informada não confere; entre na conta correta para continuar.";
    case "permission-denied":
    case "firestore/permission-denied":
      return "O Firestore recusou a criação do perfil. Publique as regras atualizadas e confirme que o e-mail usa o domínio institucional permitido.";
    default:
      return `Não foi possível criar a conta (${error?.code || "erro sem código"}). Tente novamente; se persistir, informe esse código ao suporte.`;
  }
}

// ========================================
// CADASTRO
// ========================================

window.handleCadastro = async function() {
  if (cadastrarButton.disabled) return;
  if (!form.reportValidity()) return;

  // ========================================
  // INPUTS
  // ========================================

  const nome =
    document.getElementById("inp-nome")
    .value
    .trim();

  const email =
    document.getElementById("inp-email")
    .value
    .trim();

  const matricula = identificarPerfilEmail(email) === 'aluno'
    ? (extrairMatriculaEmail(email) || matriculaInput.value.trim())
    : matriculaInput.value.trim();

  const senha =
    document.getElementById("inp-senha")
    .value;

  const confirma =
    document.getElementById("inp-confirma")
    .value;

  // ========================================
  // RESET FEEDBACK
  // ========================================
  feedback.textContent = "";
  feedback.className = "msg";
  atualizarPerfil();


  // ========================================
  // VALIDAÇÕES
  // ========================================

  if (!identificarPerfilEmail(email)) {
    mostrarFeedback("Informe um e-mail institucional @educar ou @estudante válido.");
    return;
  }

  if (!nome || !matricula || !email || !senha) {
    mostrarFeedback('Preencha todos os campos obrigatórios.');
    return;
  }

  if (!/^[0-9]+$/.test(matricula)) {
    mostrarFeedback('A matrícula deve conter somente números.');
    matriculaInput.focus();
    return;
  }

  if (senha.length < 6) {

    mostrarFeedback("Senha precisa ter no mínimo 6 caracteres.");

    return;
  }

  if (senha !== confirma) {

    mostrarFeedback("As senhas não coincidem.");

    return;
  }


  const perfilCadastro = roleSelecionada;
  cadastrarButton.disabled = true;
  cadastrarButton.textContent = "Criando conta…";
  form.setAttribute("aria-busy", "true");
  let usuarioCriado;
  let perfilSalvo = false;
  try {

    // ========================================
    // AUTHENTICATION
    // ========================================

    const { user } = await createUserWithEmailAndPassword(auth, email.toLowerCase(), senha);
    usuarioCriado = user;
    const dadosPerfil = { nome, matricula };
    const referencia = doc(db, "usuarios", user.uid);
    const existente = await getDoc(referencia);
    if (existente.exists()) {
      mostrarFeedback("Esta conta já possui cadastro. Entre pela tela de login.");
      return;
    }
    await setDoc(referencia, criarDadosUsuario({ user, ...dadosPerfil, perfil: perfilCadastro }));
    perfilSalvo = true;


    // ========================================
    // SUCESSO
    // ========================================

    auth.languageCode = "pt-BR";
    try {
      await sendEmailVerification(user);
      mostrarFeedback("Conta criada! Enviamos o link de confirmação para seu e-mail. Aguardando verificação.", "ok");
    } catch (errorEnvio) {
      console.error("Falha ao enviar confirmação:", errorEnvio);
      mostrarFeedback("Conta criada. Não foi possível enviar a confirmação agora. Na próxima tela, solicite um novo e-mail.", "ok");
    }
    setTimeout(() => { window.location.href = "verificarEmail.html"; }, 1200);

  }

  catch (error) {

    console.error(error);


    // ========================================
    // ERROS FIREBASE
    // ========================================

    if (usuarioCriado && !perfilSalvo) {
      try { await deleteUser(usuarioCriado); } catch (cleanupError) { console.error("Falha ao desfazer cadastro incompleto:", cleanupError); }
    }
    mostrarFeedback(mensagemErroCadastro(error));
  } finally {
    if (!perfilSalvo) {
      cadastrarButton.disabled = false;
      cadastrarButton.textContent = "Criar conta";
    }
    form.setAttribute("aria-busy", "false");
  }
};

form.addEventListener("submit", event => {
  event.preventDefault();
  window.handleCadastro();
});


// ========================================
// SENHA
// ========================================

window.avaliarSenha = function(senha) {

  const segs = [

    document.getElementById("seg1"),

    document.getElementById("seg2"),

    document.getElementById("seg3"),

    document.getElementById("seg4")

  ];

  const label =
    document.getElementById("lbl-forca");

  segs.forEach(seg => {

    seg.style.background = "#ddd";
  });

  let forca = 0;

  if (senha.length >= 6) forca++;

  if (/[A-Z]/.test(senha)) forca++;

  if (/[0-9]/.test(senha)) forca++;

  if (/[^A-Za-z0-9]/.test(senha)) forca++;

  for (let i = 0; i < forca; i++) {

    segs[i].style.background = "#22c55e";
  }

  const niveis = [

    "",

    "Fraca",

    "Média",

    "Boa",

    "Forte"
  ];

  label.innerText = niveis[forca];
};
