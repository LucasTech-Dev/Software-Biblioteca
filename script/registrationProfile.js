/**
 * Identifica o perfil apenas para orientar a interface do cadastro.
 * A autorização real continua sendo validada pelas regras do Firestore.
 */
export function identificarPerfilEmail(email) {
  const valor = String(email ?? "").trim().toLowerCase();
  const correspondencia = valor.match(/^[^@\s]+@([^@\s]+)$/);
  if (!correspondencia) return "";

  const dominio = correspondencia[1];
  if (["educar", "educar.rs.gov.br"].includes(dominio)) return "professor";
  if (["estudante", "estudante.rs.gov.br"].includes(dominio)) return "aluno";
  return "";
}

// Mantém o indicador estável durante a digitação do domínio institucional.
export function preverPerfilEmail(email) {
  const confirmado = identificarPerfilEmail(email);
  if (confirmado) return confirmado;
  const correspondencia = String(email ?? "").trim().toLowerCase().match(/^[^@\s]+@([^@\s]+)$/);
  if (!correspondencia) return "";
  const dominio = correspondencia[1];
  if (dominio.startsWith("educar.") && "educar.rs.gov.br".startsWith(dominio)) return "professor";
  if (dominio.startsWith("estudante.") && "estudante.rs.gov.br".startsWith(dominio)) return "aluno";
  return "";
}
