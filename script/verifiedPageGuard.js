import { onAuthStateChanged, reload, signOut } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import { doc, getDocFromServer } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";
import { auth } from "../firebase/auth.js";
import { db } from "../firebase/firestore.js";
import { destinoPerfilLogin } from "./loginAccess.js";

onAuthStateChanged(auth, async user => {
  if (!user) return window.location.replace("login.html");
  try {
    await reload(user);
    if (!user.emailVerified) return window.location.replace("verificarEmail.html");
    await user.getIdToken(true);
    const perfil = await getDocFromServer(doc(db, "usuarios", user.uid));
    const dados = perfil.exists() ? perfil.data() : null;
    const destino = destinoPerfilLogin(dados, true);
    const pagina = window.location.pathname.split('/').pop().replace(/\.html$/, '');
    const exclusivasProfessor = ['telaProfessor', 'usuarioProfessor', 'emprestimos', 'devolucao', 'relatorio', 'administracao', 'addLivros'];
    const exclusivasAluno = ['indexTelaAluno', 'meusEmprestimos', 'usuario'];
    if ((exclusivasProfessor.includes(pagina) && dados.perfil !== 'professor') ||
        (exclusivasAluno.includes(pagina) && dados.perfil !== 'aluno')) return window.location.replace(destino);
    window.PageGuard?.ready();
  } catch (error) {
    console.error("Acesso indisponível:", error);
    try { await signOut(auth); } finally { window.location.replace("login.html"); }
  }
});
