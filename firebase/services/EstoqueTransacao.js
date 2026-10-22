import { collection, doc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";
import { db } from "../firestore.js";

export const chaveReserva = (uid, livroId) => `${uid}_${livroId}`;
export const travaReserva = (uid, livroId) => doc(db, 'reservasAtivas', chaveReserva(uid, livroId));

// Rejeita dados antigos inconsistentes em vez de fabricar exemplares.
export function movimentarEstoque(tx, ref, snapshot, { disponivel = 0, reservado = 0, emprestado = 0 }, reservaId) {
    if (!snapshot.exists()) throw new Error('Livro não encontrado no acervo físico.');
    const atual = snapshot.data();
    const valores = [atual.quantidadeTotal, atual.quantidadeDisponivel, atual.quantidadeReservada, atual.quantidadeEmprestada];
    if (!valores.every(n => Number.isInteger(n) && n >= 0) || valores[0] !== valores[1] + valores[2] + valores[3]) {
        throw new Error('Estoque inconsistente. Solicite a conferência do acervo ao professor.');
    }
    const d = valores[1] + disponivel, r = valores[2] + reservado, e = valores[3] + emprestado;
    if (d < 0 || r < 0 || e < 0 || d + r + e !== valores[0]) throw new Error('Não há exemplares disponíveis para esta operação.');
    if (atual.ativo === false && (disponivel < 0 || emprestado > 0)) throw new Error('Livro inativo no acervo.');
    tx.update(ref, { quantidadeDisponivel: d, quantidadeReservada: r, quantidadeEmprestada: e,
        status: d > 0 ? 'disponivel' : 'indisponivel', atualizadoEm: serverTimestamp(),
        ...(reservaId ? { ultimaReservaId: reservaId } : {}) });
}

export function notificar(tx, usuarioId, titulo, mensagem, tipo) {
    tx.set(doc(collection(db, 'notificacoes')), { usuarioId, titulo, mensagem, tipo, lida: false, criadoEm: serverTimestamp() });
}
