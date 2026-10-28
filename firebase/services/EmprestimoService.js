import {
    runTransaction,
    collection,
    doc,
    getDoc,
    getDocs,
    updateDoc,
    deleteDoc,
    query,
    where,
    serverTimestamp,
    Timestamp
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

import { db } from "../firestore.js";
import LivroService from "./LivroService.js";
import ConfiguracaoService from "./ConfiguracaoService.js";
import { movimentarEstoque, travaReserva, notificar } from "./EstoqueTransacao.js";

class EmprestimoService {
    constructor() {
        this.collectionName = "emprestimos";
    }

    /**
     * Função auxiliar para garantir consistência nas datas que chegam do front-end.
     */
    _normalizarData(data) {
        if (!data) return null;
        let d;

        if (data instanceof Date) {
            d = data;
        } else if (data?.toDate) {
            d = data.toDate();
        } else if (typeof data === "string") {
            d = new Date(data.includes("T") ? data : data + "T00:00:00");
        } else if (typeof data === "number") {
            d = new Date(data);
        } else {
            throw new Error("Tipo inválido de data: " + typeof data);
        }

        if (isNaN(d.getTime())) {
            throw new Error("Data inválida: " + data);
        }

        return Timestamp.fromDate(d);
    }

    /**
     * Fluxo completo de criação de empréstimo (direto ou a partir de reserva).
     */
    async criarEmprestimo({ usuario, supabaseId, reservaId = null, professorId = null, nomeProfessor = null, dataRetirada = null, dataEntrega = null }) {
        try {
            if (!usuario?.uid) throw new Error("Usuário não informado.");
            if (!supabaseId) throw new Error("SupabaseId do livro não informado.");

            // 1. Busca os dados completos do livro e as regras do sistema
            const [livroCompleto, regras] = await Promise.all([
                LivroService.buscarLivroCompleto(supabaseId),
                ConfiguracaoService.obterRegras()
            ]);
            
            if (!livroCompleto) {
                throw new Error("Livro não encontrado no acervo.");
            }

            // 1.5. Verifica o limite de livros do aluno (Regra do Painel de Admin)
            const historicoAluno = await this.listarEmprestimosAluno(usuario.uid);
            const qtdEmprestados = historicoAluno.filter(emp => emp.status === "EMPRESTADO" || emp.status === "ATRASADO").length;
            
            const maxPermitido = regras?.maxLivrosPorAluno ?? 3;
            if (qtdEmprestados >= maxPermitido) {
                throw new Error(`Limite de empréstimos atingido! O máximo permitido é de ${maxPermitido} livros simultâneos.`);
            }

            // Define os prazos
            const dataInicio = dataRetirada ? this._normalizarData(dataRetirada) : serverTimestamp();
            
            // Prazo dinâmico baseado nas configurações caso não seja enviado (Regra do Painel de Admin)
            let dataFim;
            if (dataEntrega) {
                dataFim = this._normalizarData(dataEntrega);
            } else {
                const base = dataRetirada ? (dataRetirada instanceof Date ? dataRetirada : new Date(dataRetirada)) : new Date();
                const dataCalculada = new Date(base.getTime());
                const dias = regras?.diasEmprestimo ?? 14;
                dataCalculada.setDate(dataCalculada.getDate() + dias);
                dataFim = Timestamp.fromDate(dataCalculada);
            }

            // 2. Cria o documento na coleção "emprestimos"
            const emprestimoRef = doc(collection(db, this.collectionName));
            const dados = {
                usuarioId: usuario.uid,
                nomeUsuario: usuario.nome || usuario.displayName || "Sem nome",
                matricula: usuario.matricula || "",
                turma: usuario.turma || "",
                
                livroId: livroCompleto.firestoreId || null, // ID do acervo físico no Firestore
                supabaseId: supabaseId,
                isbn: livroCompleto.isbn || "",
                tituloLivro: livroCompleto.titulo || "Sem título",

                reservaId: reservaId, // Relacionamento permanente (pode ser null)
                professorId: professorId,
                nomeProfessor: nomeProfessor || "Não informado",

                retiradoEm: dataInicio,
                prazoEntrega: dataFim,
                devolvidoEm: null,

                status: "EMPRESTADO",
                visivelAluno: true,
                criadoEm: serverTimestamp()
            };
            if (!livroCompleto.firestoreId) throw new Error('Livro não encontrado no acervo físico.');
            const estoqueRef = doc(db, 'acervo', livroCompleto.firestoreId);
            const reservaRef = reservaId ? doc(db, 'reservas', reservaId) : null;
            // Um documento por aluno serializa retiradas simultâneas, inclusive de livros diferentes.
            const limiteRef = doc(db, 'controleEmprestimos', usuario.uid);
            await runTransaction(db, async tx => {
                const destinatario = await tx.get(doc(db, 'usuarios', usuario.uid));
                if (!destinatario.exists() || !['aluno', 'professor'].includes(destinatario.data().perfil) || destinatario.data().ativo === false || destinatario.data().bloqueado === true) {
                    throw new Error('Usuário bloqueado, inativo ou inválido para nova retirada.');
                }
                const estoque = await tx.get(estoqueRef);
                const controle = await tx.get(limiteRef);
                const reserva = reservaRef ? await tx.get(reservaRef) : null;
                const ativos = controle.exists() ? controle.data().ativos : qtdEmprestados;
                if (ativos >= maxPermitido) throw new Error('Limite de empréstimos atingido.');
                if (reservaRef && (!reserva.exists() || reserva.data().status !== 'PENDENTE' || reserva.data().usuarioId !== usuario.uid || reserva.data().supabaseId !== supabaseId)) {
                    throw new Error('A reserva não está pendente ou não corresponde ao empréstimo.');
                }
                movimentarEstoque(tx, estoqueRef, estoque, reservaRef ? { reservado: -1, emprestado: 1 } : { disponivel: -1, emprestado: 1 });
                tx.set(emprestimoRef, dados);
                tx.set(limiteRef, { ativos: ativos + 1 });
                if (reservaRef) {
                    tx.update(reservaRef, { status: 'APROVADA', professorId, dataAprovacao: serverTimestamp() });
                    notificar(tx, usuario.uid, 'Reserva aprovada', `Sua reserva de "${livroCompleto.titulo}" foi aprovada.`, 'reserva_aprovada');
                }
                tx.set(doc(collection(db, 'logs')), { usuarioId: usuario.uid, tipo: 'EMPRESTIMO', livroId: livroCompleto.firestoreId,
                    tituloLivro: livroCompleto.titulo, criadoEm: serverTimestamp() });
            });

            return { id: emprestimoRef.id };
        } catch (error) {
            console.error("Erro ao criar empréstimo:", error);
            throw error;
        }
    }

    /**
     * Busca dados de um empréstimo específico.
     */
    async buscarEmprestimo(emprestimoId) {
        try {
            const snap = await getDoc(doc(db, this.collectionName, emprestimoId));
            if (!snap.exists()) return null;
            return { id: snap.id, ...snap.data() };
        } catch (error) {
            console.error(`Erro ao buscar empréstimo ${emprestimoId}:`, error);
            throw error;
        }
    }

    async listarUsuario(uid) {
        return this.listarEmprestimosAluno(uid);
    }

    /**
     * Lista TODOS os empréstimos (ativos ou finalizados) vinculados a um aluno específico.
     */
    async listarEmprestimosAluno(uid) {
        try {
            if (!uid) return [];
            const q = query(
                collection(db, this.collectionName),
                where("usuarioId", "==", uid)
            );
            const snapshot = await getDocs(q);
            
            // Mapeia e ordena do mais recente para o mais antigo
            return snapshot.docs
                .map(doc => ({ id: doc.id, ...doc.data() }))
                .sort((a, b) => {
                    const dataA = a.criadoEm?.seconds || 0;
                    const dataB = b.criadoEm?.seconds || 0;
                    return dataB - dataA;
                });
        } catch (error) {
            console.error(`Erro ao listar empréstimos do aluno ${uid}:`, error);
            throw error;
        }
    }

    /**
     * Lista o Histórico Real do Usuário (apenas os livros com status DEVOLVIDO).
     * Ideal para alimentar a Área do Usuário de forma dinâmica.
     */
    async listarHistoricoUsuario(usuarioId) {
        try {
            if (!usuarioId) return [];
            const q = query(
                collection(db, this.collectionName),
                where("usuarioId", "==", usuarioId),
                where("status", "==", "DEVOLVIDO")
            );
            const snapshot = await getDocs(q);
            const lista = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            
            // Ordena localmente pela data de devolução decrescente (mais recentes primeiro)
            return lista.sort((a, b) => {
                const dataA = a.devolvidoEm?.seconds || 0;
                const dataB = b.devolvidoEm?.seconds || 0;
                return dataB - dataA;
            });
        } catch (error) {
            console.error("Erro ao listar histórico do usuário no EmprestimoService:", error);
            return [];
        }
    }

    /**
     * Lista empréstimos para o painel do professor (todos).
     */
    async listarEmprestimosProfessor() {
        try {
            return await this.listarTodos();
        } catch (error) {
            console.error("Erro ao listar empréstimos para o professor:", error);
            throw error;
        }
    }

    async listarAtivos() {
        const todos = await this.listarTodos();
        return todos.filter(emprestimo => emprestimo.status === "EMPRESTADO" || emprestimo.status === "ATRASADO");
    }

    async listarAtrasados() {
        const todos = await this.listarTodos();
        const agora = new Date();
        return todos.filter(emprestimo => {
            if (emprestimo.status === "DEVOLVIDO") return false;
            if (emprestimo.status === "ATRASADO") return true;
            if (emprestimo.prazoEntrega) {
                const prazo = emprestimo.prazoEntrega?.toDate ? emprestimo.prazoEntrega.toDate() : new Date(emprestimo.prazoEntrega);
                return agora > prazo;
            }
            return false;
        });
    }

    async listarDevolvidos() {
        const todos = await this.listarTodos();
        return todos.filter(emprestimo => emprestimo.status === "DEVOLVIDO");
    }

    /**
     * Retorna todos os empréstimos do banco de dados (geral).
     */
    async listarTodos() {
        try {
            const snapshot = await getDocs(collection(db, this.collectionName));
            return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        } catch (error) {
            console.error("Erro ao listar todos os empréstimos:", error);
            throw error;
        }
    }

    async aprovarReserva(payload) {
        const ReservaService = (await import("./ReservaService.js")).default;
        return ReservaService.aprovar(payload);
    }

    async marcarComoDevolvido(emprestimoId) {
        return this.registrarDevolucao(emprestimoId);
    }

    /**
     * Registra a devolução de um exemplar.
     */
    async registrarDevolucao(emprestimoId) {
        try {
            if (!emprestimoId) throw new Error("Empréstimo não informado.");

            const emprestimo = await this.buscarEmprestimo(emprestimoId);
            if (!emprestimo) throw new Error('Empréstimo não encontrado.');
            const livro = await LivroService.buscarRegistroAcervo(emprestimo.supabaseId);
            if (!livro) throw new Error('Livro não encontrado no acervo físico.');
            const ref = doc(db, this.collectionName, emprestimoId), estoqueRef = doc(db, 'acervo', livro.id);
            const limiteRef = doc(db, 'controleEmprestimos', emprestimo.usuarioId);
            await runTransaction(db, async tx => {
                const [atual, estoque, controle] = await Promise.all([tx.get(ref), tx.get(estoqueRef), tx.get(limiteRef)]);
                if (atual.data()?.status === 'DEVOLVIDO') throw new Error('Este livro já foi devolvido.');
                if (!['EMPRESTADO', 'ATRASADO'].includes(atual.data()?.status)) throw new Error('Empréstimo não está ativo.');
                movimentarEstoque(tx, estoqueRef, estoque, { disponivel: 1, emprestado: -1 });
                tx.update(ref, { status: 'DEVOLVIDO', devolvidoEm: serverTimestamp() });
                if (controle.exists()) tx.update(limiteRef, { ativos: Math.max(0, controle.data().ativos - 1) });
                if (emprestimo.reservaId) {
                    tx.update(doc(db, 'reservas', emprestimo.reservaId), { status: 'CONCLUIDA' });
                    tx.delete(travaReserva(emprestimo.usuarioId, livro.id));
                }
                tx.set(doc(collection(db, 'logs')), { usuarioId: emprestimo.usuarioId, tipo: 'DEVOLUCAO', livroId: livro.id,
                    tituloLivro: emprestimo.tituloLivro || 'Sem título', criadoEm: serverTimestamp() });
                notificar(tx, emprestimo.usuarioId, 'Devolução registrada', `A devolução de "${emprestimo.tituloLivro || 'o livro'}" foi registrada com sucesso.`, 'devolucao');
            });

            return true;
        } catch (error) {
            console.error("Erro ao registrar devolução:", error);
            throw error;
        }
    }

    /**
     * Marca um empréstimo como ATRASADO.
     */
    async marcarAtrasado(emprestimoId) {
        try {
            if (!emprestimoId) throw new Error("Empréstimo não informado.");

            await updateDoc(doc(db, this.collectionName, emprestimoId), {
                status: "ATRASADO"
            });

            return true;
        } catch (error) {
            console.error("Erro ao marcar empréstimo como atrasado:", error);
            throw error;
        }
    }

    /**
     * Remove um empréstimo fisicamente (hard delete) - Apenas administrativo.
     */
    async excluir(emprestimoId) {
        try {
            if (!emprestimoId) throw new Error("Empréstimo não informado.");
            await runTransaction(db, async tx => {
                const ref = doc(db, this.collectionName, emprestimoId), snap = await tx.get(ref);
                if (!snap.exists()) throw new Error('Empréstimo não encontrado.');
                if (snap.data().status !== 'DEVOLVIDO') throw new Error('Não é permitido excluir empréstimos ativos.');
                tx.delete(ref);
            });
            return true;
        } catch (error) {
            console.error("Erro ao excluir empréstimo:", error);
            throw error;
        }
    }
}

export default new EmprestimoService();
