import { reload } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import { doc, getDocFromServer } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";
import { auth } from "./auth.js";
import { db } from "./firestore.js";
import { destinoPerfilLogin } from "../script/loginAccess.js";

// Confere acesso antes de executar escritas no catálogo externo pelo aplicativo.
export async function exigirProfessorVerificado() {
  const user = auth.currentUser;
  if (!user) throw new Error("Entre na sua conta para continuar.");
  await reload(user);
  if (!user.emailVerified) throw new Error("Aguardando verificação. Confirme seu e-mail para continuar.");
  await user.getIdToken(true);
  const snapshot = await getDocFromServer(doc(db, "usuarios", user.uid));
  const perfil = snapshot.exists() ? snapshot.data() : null;
  const destino = destinoPerfilLogin(perfil, true);
  if (destino !== "telaProfessor.html") throw new Error("Apenas professores podem inserir livros.");
}
