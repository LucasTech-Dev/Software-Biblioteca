// Use somente em valores de texto/atributos; blocos HTML gerados pela aplicação ficam separados.
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
export function argumentoHtml(value) { return escapeHtml(JSON.stringify(String(value))); }
