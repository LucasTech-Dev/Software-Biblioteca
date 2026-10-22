import { collection, doc, getDoc, getDocs, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js';
import { db } from '../firestore.js';
import { auth } from '../auth.js';
import { exigirProfessorVerificado } from '../verifiedAccess.js';
import { capaSegura } from './BookCoverService.js';
const idDocumento = id => encodeURIComponent(String(id));
export default {
  async listar() {
    const snap = await getDocs(collection(db, 'capasLivros'));
    return new Map(snap.docs.map(d => [String(d.data().livroId), d.data().imagem]));
  },
  async obter(id) {
    const snap = await getDoc(doc(db, 'capasLivros', idDocumento(id)));
    return snap.exists() ? capaSegura(snap.data().imagem) : '';
  },
  async salvar(id, imagem) {
    await exigirProfessorVerificado();
    imagem = capaSegura(imagem);
    if (!imagem) throw new Error('Informe uma imagem válida de até 240 KB.');
    await setDoc(doc(db, 'capasLivros', idDocumento(id)), {
      livroId: String(id), imagem, atualizadoPor: auth.currentUser.uid, atualizadoEm: serverTimestamp()
    });
  }
};
