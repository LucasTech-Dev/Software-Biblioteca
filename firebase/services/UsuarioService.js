import { db } from "../firestore.js";
import { auth } from "../auth.js";
import { updatePassword } from "https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  arrayUnion,
  arrayRemove
} from "https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js";

const UsuarioService = {
  async obterUsuario(uid) {
    if (!uid) return null;
    try {
      const ref = doc(db, "usuarios", uid);
      const snap = await getDoc(ref);
      if (!snap.exists()) return null;
      return { id: snap.id, uid: snap.id, ...snap.data() };
    } catch (error) {
      console.error("Erro ao obter usuário por UID:", error);
      return null;
    }
  },

  async obterUsuarioAtual() {
    try {
      const user = auth.currentUser;
      if (!user) return null;
      return await this.obterUsuario(user.uid);
    } catch (error) {
      console.error("Erro ao obter usuário atual:", error);
      return null;
    }
  },

  async listarTodos() {
    try {
      const snapshot = await getDocs(collection(db, "usuarios"));
      return snapshot.docs.map((item) => ({ id: item.id, uid: item.id, ...item.data() }));
    } catch (error) {
      console.error("Erro ao listar usuários:", error);
      throw error;
    }
  },

  async atualizar(uid, dados) {
    if (!uid || !dados || typeof dados !== "object") return;
    try {
      const ref = doc(db, "usuarios", uid);
      await updateDoc(ref, dados);
    } catch (error) {
      console.error("Erro ao atualizar usuário:", error);
      throw error;
    }
  },

  async atualizarUsuario(uid, dados) {
    return this.atualizar(uid, dados);
  },

  async adicionarReserva(uid, reservaId) {
    if (!uid || !reservaId) return;
    try {
      const ref = doc(db, "usuarios", uid);
      await updateDoc(ref, { reservas: arrayUnion(reservaId) });
    } catch (error) {
      console.error("Erro ao adicionar reserva ao usuário:", error);
      throw error;
    }
  },

  async removerReserva(uid, reservaId) {
    if (!uid || !reservaId) return;
    try {
      const ref = doc(db, "usuarios", uid);
      await updateDoc(ref, { reservas: arrayRemove(reservaId) });
    } catch (error) {
      console.error("Erro ao remover reserva do usuário:", error);
      throw error;
    }
  },

  async adicionarHistorico(uid, item) {
    if (!uid || !item) return;
    try {
      const ref = doc(db, "usuarios", uid);
      await updateDoc(ref, { historico: arrayUnion(item) });
    } catch (error) {
      console.error("Erro ao adicionar histórico:", error);
      throw error;
    }
  },

  async alterarSenha(novaSenha) {
    if (!auth.currentUser) throw new Error('Entre na sua conta para alterar a senha.');
    if (typeof novaSenha !== 'string' || novaSenha.length < 6) throw new Error('Use uma senha com pelo menos 6 caracteres.');
    await updatePassword(auth.currentUser, novaSenha);
  },

  async ocultarRegistros(uid, ids, tipo) {
    if (!uid || auth.currentUser?.uid !== uid) throw new Error('Altere apenas suas preferências de visualização.');
    const validos = [...new Set((ids || []).filter(id => typeof id === 'string' && id.trim()))];
    if (!validos.length) return;
    const encerrados = tipo === 'reservas' ? ['CANCELADA', 'RECUSADA', 'CONCLUIDA'] : ['DEVOLVIDO'];
    const registros = await Promise.all(validos.map(id => getDoc(doc(db, tipo, id))));
    if (registros.some(snap => !snap.exists() || !encerrados.includes(snap.data().status))) {
      throw new Error('Somente registros encerrados podem ser ocultados.');
    }
    const campo = tipo === 'reservas' ? 'reservasOcultas' : 'emprestimosOcultos';
    await updateDoc(doc(db, 'usuarios', uid), { [campo]: arrayUnion(...validos) });
  },
  async ocultarReservas(uid, ids) { return this.ocultarRegistros(uid, ids, 'reservas'); },
  async ocultarEmprestimos(uid, ids) { return this.ocultarRegistros(uid, ids, 'emprestimos'); }
};
export default UsuarioService;
