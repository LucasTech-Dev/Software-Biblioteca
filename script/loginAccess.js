/** Decide o destino apenas com o cadastro consultado no servidor. */
export function destinoPerfilLogin(perfil, emailVerificado = false) {
  const recusar = code => { throw Object.assign(new Error(code), { code }); };
  if (!perfil) recusar("access/missing-profile");
  // Compatível com cadastros antigos que ainda não possuem os dois campos.
  if ((Object.hasOwn(perfil, "ativo") ? perfil.ativo : true) !== true || (Object.hasOwn(perfil, "bloqueado") ? perfil.bloqueado : false) !== false) {
    recusar("access/blocked");
  }
  if (!["professor", "aluno"].includes(perfil.perfil)) recusar("access/invalid-profile");
  if (emailVerificado !== true) return "verificarEmail.html";
  if (perfil.perfil === "professor") return "telaProfessor.html";
  if (perfil.perfil === "aluno") return "indexTelaAluno.html";
  recusar("access/invalid-profile");
}
