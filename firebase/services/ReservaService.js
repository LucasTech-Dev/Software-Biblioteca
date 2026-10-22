import {
    runTransaction,
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    where, 
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

import { db } from "../firestore.js";
import LivroService from "./LivroService.js";
import UsuarioService from "./usuariosService.js";
import { movimentarEstoque, travaReserva, notificar } from "./EstoqueTransacao.js";

class ReservaService {
    constructor() {
        this.collectionName = "reservas";
    }

    /**
     * Fluxo completo para o aluno solicitar uma reserva.
     */
    async solicitarReserva({ supabaseId, observacao = "" }) {
        if (!supabaseId) throw new Error('SupabaseId do livro não informado.');
        const usuario = await UsuarioService.obterUsuarioAtual();
        if (!usuario) throw new Error('Usuário não autenticado.');
        const usuarioId = usuario.id || usuario.uid;
        if (await this.verificarReservaExistente({ usuarioId, supabaseId })) throw new Error('Você já possui uma reserva ativa deste livro.');
        const livro = await LivroService.buscarLivroCompleto(supabaseId);
        if (!livro?.firestoreId) throw new Error('Livro não encontrado no acervo físico.');
        const ref = doc(collection(db, this.collectionName));
        const estoqueRef = doc(db, 'acervo', livro.firestoreId);
        const trava = travaReserva(usuarioId, livro.firestoreId);
        await runTransaction(db, async tx => {
            const [estoque, ativa] = await Promise.all([tx.get(estoqueRef), tx.get(trava)]);
            if (ativa.exists()) throw new Error('Você já possui uma reserva ativa deste livro.');
            movimentarEstoque(tx, estoqueRef, estoque, { disponivel: -1, reservado: 1 }, ref.id);
            tx.set(ref, { livroId: livro.firestoreId, supabaseId, isbn: livro.isbn || '', titulo: livro.titulo || 'Sem título',
                usuarioId, nomeUsuario: usuario.nome || 'Sem nome', matricula: usuario.matricula || '', turma: usuario.turma || '',
                status: 'PENDENTE', dataSolicitacao: serverTimestamp(), professorId: null, dataAprovacao: null, observacao });
            tx.set(trava, { usuarioId, livroId: livro.firestoreId, reservaId: ref.id });
        });
        return { id: ref.id };
    }

    async criarReserva(payload) {
        return this.solicitarReserva(payload);
    }

    async verificarReservaExistente({ usuarioId, supabaseId }) {
        try {
            if (!usuarioId || !supabaseId) return false;

            const q = query(
                collection(db, this.collectionName),
                where("usuarioId", "==", usuarioId),
                where("supabaseId", "==", supabaseId),
                where("status", "in", ["PENDENTE", "APROVADA"])
            );

            const snapshot = await getDocs(q);
            return !snapshot.empty;
        } catch (error) {
            console.error("Erro ao verificar reserva existente:", error);
            throw error;
        }
    }

    /**
     * Busca os dados de uma reserva específica pelo seu ID.
     */
    async buscarReserva(reservaId) {
        try {
            const snapshot = await getDoc(doc(db, this.collectionName, reservaId));
            if (!snapshot.exists()) return null;

            return {
                id: snapshot.id,
                ...snapshot.data()
            };
        } catch (error) {
            console.error(`Erro ao buscar reserva ${reservaId}:`, error);
            throw error;
        }
    }

    async listarUsuario(uid) {
        return this.listarReservasAluno(uid);
    }

    /**
     * Lista todas as reservas de um aluno específico.
     */
    async listarReservasAluno(uid) {
        try {
            if (!uid) return [];
            const q = query(
                collection(db, this.collectionName),
                where("usuarioId", "==", uid)
            );
            const snapshot = await getDocs(q);
            return snapshot.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .sort((a, b) => {
                    const dataA = a.dataSolicitacao?.seconds || 0;
                    const dataB = b.dataSolicitacao?.seconds || 0;
                    return dataB - dataA;
                });
        } catch (error) {
            console.error(`Erro ao listar reservas do aluno ${uid}:`, error);
            throw error;
        }
    }

    /**
     * Lista apenas reservas com status PENDENTE (Para o painel do professor).
     */
    async listarPendentes() {
        try {
            const q = query(
                collection(db, this.collectionName),
                where("status", "==", "PENDENTE")
            );
            const snapshot = await getDocs(q);
            return snapshot.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .sort((a, b) => {
                    const dataA = a.dataSolicitacao?.seconds || 0;
                    const dataB = b.dataSolicitacao?.seconds || 0;
                    return dataB - dataA;
                });
        } catch (error) {
            console.error("Erro ao listar reservas pendentes:", error);
            throw error;
        }
    }

    /**
     * Lista reservas para a visão geral do professor.
     */
    async listarReservasProfessor() {
        return await this.listarPendentes();
    }

    async aprovar({ reservaId, professorId, nomeProfessor, dataRetirada, dataEntrega }) {
        return this.aprovarReserva({ reservaId, professorId, nomeProfessor, dataRetirada, dataEntrega });
    }

    /**
     * Fluxo de aprovação da reserva (feita pelo professor).
     */
    async aprovarReserva({ reservaId, professorId, nomeProfessor, dataRetirada, dataEntrega }) {
        const reserva = await this.buscarReserva(reservaId);
        if (!reserva) throw new Error('Reserva não encontrada.');
        const EmprestimoService = (await import('./EmprestimoService.js')).default;
        return EmprestimoService.criarEmprestimo({ usuario: { uid: reserva.usuarioId, nome: reserva.nomeUsuario,
            matricula: reserva.matricula || '', turma: reserva.turma || '' }, supabaseId: reserva.supabaseId,
            reservaId, professorId, nomeProfessor, dataRetirada, dataEntrega });
    }

    async encerrarReserva(reservaId, status, professorId = null) {
        const reserva = await this.buscarReserva(reservaId);
        if (!reserva) throw new Error('Reserva não encontrada.');
        const livro = await LivroService.buscarRegistroAcervo(reserva.supabaseId);
        if (!livro) throw new Error('Livro não encontrado no acervo físico.');
        const ref = doc(db, this.collectionName, reservaId), estoqueRef = doc(db, 'acervo', livro.id);
        await runTransaction(db, async tx => {
            const [atual, estoque] = await Promise.all([tx.get(ref), tx.get(estoqueRef)]);
            if (atual.data()?.status !== 'PENDENTE') throw new Error('Apenas reservas pendentes podem ser encerradas.');
            movimentarEstoque(tx, estoqueRef, estoque, { disponivel: 1, reservado: -1 }, reservaId);
            tx.update(ref, status === 'CANCELADA' ? { status } : { status, professorId, dataAprovacao: serverTimestamp() });
            tx.delete(travaReserva(reserva.usuarioId, livro.id));
            if (status === 'RECUSADA') notificar(tx, reserva.usuarioId, 'Reserva recusada', `Sua reserva de "${reserva.titulo}" foi recusada.`, 'reserva_recusada');
        });
        return true;
    }
    async recusarReserva(reservaId, professorId) { return this.encerrarReserva(reservaId, 'RECUSADA', professorId); }
    async cancelarReserva(reservaId) { return this.encerrarReserva(reservaId, 'CANCELADA'); }
    async cancelar(reservaId) { return this.cancelarReserva(reservaId); }
    async remover(reservaId) { return this.cancelarReserva(reservaId); }
}
export default new ReservaService();
