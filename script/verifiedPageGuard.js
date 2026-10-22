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
    destinoPerfilLogin(perfil.exists() ? perfil.data() : null, true);
    window.PageGuard?.ready();
  } catch (error) {
    console.error("Acesso indisponível:", error);
    try { await signOut(auth); } finally { window.location.replace("login.html"); }
  }
});
