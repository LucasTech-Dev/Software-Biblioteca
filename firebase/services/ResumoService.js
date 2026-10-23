import { db } from "../firestore.js";
import { collection, doc, getDoc, getDocs, query, where, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

class ResumoService {
  static async enviarResumo({ emprestimoId, alunoId, alunoNome, tituloLivro, resumo }) {
    const texto = resumo?.trim();
    if (!emprestimoId || !alunoId || !texto || texto.length > 20000) throw new Error('Preencha o resumo (até 20.000 caracteres).');
    const ref = doc(db, 'resumos', emprestimoId);
    await runTransaction(db, async tx => {
      const [emprestimo, existente] = await Promise.all([tx.get(doc(db, 'emprestimos', emprestimoId)), tx.get(ref)]);
      if (!emprestimo.exists() || emprestimo.data().usuarioId !== alunoId) throw new Error('Empréstimo não pertence ao aluno.');
      if (!['EMPRESTADO', 'ATRASADO', 'DEVOLVIDO'].includes(emprestimo.data().status)) throw new Error('Empréstimo inválido para resumo.');
      if (existente.exists()) throw new Error('Você já enviou um resumo para este empréstimo.');
      tx.set(ref, { emprestimoId, alunoId, alunoNome: alunoNome || 'Aluno', tituloLivro: tituloLivro || 'Livro',
        resumo: texto, status: 'aguardando', criadoEm: serverTimestamp() });
    });
    return ref;
  }

  static async obterResumoPorEmprestimo(emprestimoId) {
    if (!emprestimoId) return null;
    const snap = await getDoc(doc(db, 'resumos', emprestimoId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  }

  static async obterResumosPorAluno(alunoId) {
    if (!alunoId) return [];
    const snap = await getDocs(query(collection(db, 'resumos'), where('alunoId', '==', alunoId)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }

  static async aprovarResumo(resumoId, alunoId) {
    if (!resumoId || !alunoId) throw new Error('IDs inválidos para aprovação.');
    const resumoRef = doc(db, 'resumos', resumoId), usuarioRef = doc(db, 'usuarios', alunoId);
    await runTransaction(db, async tx => {
      const [resumo, usuario] = await Promise.all([tx.get(resumoRef), tx.get(usuarioRef)]);
      if (!resumo.exists() || !usuario.exists() || resumo.data().alunoId !== alunoId) throw new Error('Resumo ou aluno inválido.');
      if (resumo.data().status !== 'aguardando') throw new Error('Este resumo já foi aprovado anteriormente.');
      const moedas = usuario.data().moedas ?? 0;
      if (!Number.isSafeInteger(moedas) || moedas < 0) throw new Error('Saldo de moedas inválido.');
      tx.update(resumoRef, { status: 'aprovado', aprovadoEm: serverTimestamp() });
      tx.update(usuarioRef, { moedas: moedas + 1, ultimoResumoPremiado: resumoId });
    });
  }
}
export default ResumoService;
