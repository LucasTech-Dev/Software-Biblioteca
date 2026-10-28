import { doc, collection, getDocs, query, where, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js';
import { db } from '../firestore.js';
import { exigirProfessorVerificado } from '../verifiedAccess.js';
import SupabaseLivroService from './SupabaseLivroService.js';
import FirestoreAcervoService from './FirestoreAcervoService.js';

class QuantidadeService {
  async salvar(supabaseId, quantidade) {
    if (!Number.isInteger(quantidade) || quantidade < 0 || quantidade > 2147483647) throw new Error('Informe uma quantidade inteira entre 0 e 2147483647.');
    await exigirProfessorVerificado();
    const livro = await SupabaseLivroService.buscarPorId(supabaseId);
    if (!Number.isInteger(livro.quantidade) || !Number.isSafeInteger(livro.quantidade_versao)) {
      throw new Error('A coluna de quantidade ainda não foi configurada no Supabase. Aplique supabase.quantidades.sql.');
    }
    const existente = await FirestoreAcervoService.buscarPorSupabaseId(livro.id);
    if (!existente) {
      // Nunca inicializa um estoque vazio sobre movimentações legadas.
      const ids = [String(livro.id)];
      if (typeof livro.id === 'number') ids.push(livro.id);
      const movimentos = await Promise.all(['reservas', 'emprestimos'].map(nome => getDocs(query(collection(db, nome), where('supabaseId', 'in', ids)))));
      if (movimentos.some(s => s.docs.some(d => ['PENDENTE', 'APROVADA', 'EMPRESTADO', 'ATRASADO', 'ATIVO'].includes(d.data().status)))) {
        throw new Error('Há movimentações antigas sem registro de estoque. Confira este livro antes de inicializar a quantidade.');
      }
    }
    const ref = doc(db, 'acervo', existente?.id || `supabase_${livro.id}`);
    const audit = doc(collection(db, 'logs'));
    const versao = await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      const atual = snap.exists() ? snap.data() : null;
      if (atual) {
        const ns = [atual.quantidadeTotal, atual.quantidadeDisponivel, atual.quantidadeReservada, atual.quantidadeEmprestada];
        if (!ns.every(n => Number.isInteger(n) && n >= 0) || ns[0] !== ns[1] + ns[2] + ns[3]) throw new Error('Estoque inconsistente. Confira as movimentações antes de alterar a quantidade.');
      }
      const reservada = atual?.quantidadeReservada || 0, emprestada = atual?.quantidadeEmprestada || 0;
      if (quantidade < reservada + emprestada) throw new Error(`Existem ${reservada} exemplares reservados e ${emprestada} emprestados. A quantidade não pode ser menor que ${reservada + emprestada}.`);
      const revisao = Math.max(atual?.quantidadeVersao || 0, livro.quantidade_versao) + 1;
      const dados = { quantidadeTotal: quantidade, quantidadeDisponivel: quantidade - reservada - emprestada,
        quantidadeReservada: reservada, quantidadeEmprestada: emprestada,
        status: quantidade > reservada + emprestada ? 'disponivel' : 'indisponivel',
        quantidadeVersao: revisao, quantidadeSyncPendente: true, atualizadoEm: serverTimestamp() };
      if (atual) tx.update(ref, dados);
      else tx.set(ref, { ...dados, supabaseId: livro.id, titulo: livro.titulo, isbn: livro.isbn || '', ativo: true, criadoEm: serverTimestamp() });
      tx.set(audit, { tipo: 'AJUSTE_QUANTIDADE', livroId: ref.id, antes: atual?.quantidadeTotal ?? null, depois: quantidade, versao: revisao, criadoEm: serverTimestamp() });
      return revisao;
    });
    // Os bancos não compartilham transações. O estoque operacional permanece no
    // Firestore; uma falha mantém marca persistente para retentar sem rollback.
    try {
      await SupabaseLivroService.salvarQuantidade(livro.id, quantidade, versao);
      await runTransaction(db, async tx => {
        const atual = await tx.get(ref);
        if (atual.data()?.quantidadeVersao === versao) tx.update(ref, { quantidadeSyncPendente: false });
      });
    } catch (error) {
      throw new Error(`O estoque foi ajustado para ${quantidade}, mas a gravação no Supabase está pendente. Salve novamente para sincronizar. ${error.message || ''}`);
    }
    return { quantidade, firestoreId: ref.id };
  }

  async inicializarCatalogo(onProgress = () => {}) {
    await exigirProfessorVerificado();
    await SupabaseLivroService.validarConfiguracaoQuantidades();
    const livros = await SupabaseLivroService.buscarTodos();
    const acervo = await FirestoreAcervoService.listar();
    const indice = new Map(acervo.map(l => [String(l.supabaseId), l]));
    const falhas = [];
    let feitos = 0;
    for (const livro of livros) {
      try {
        const atual = indice.get(String(livro.id));
        // Preserva exemplares e movimentações já registrados na biblioteca.
        if (!atual || atual.quantidadeSyncPendente || atual.quantidadeTotal !== livro.quantidade) {
          await this.salvar(livro.id, atual?.quantidadeTotal ?? livro.quantidade);
        }
      } catch (error) { falhas.push({ id: livro.id, mensagem: error.message }); }
      onProgress(++feitos, livros.length);
      // Configuração ausente não deve gerar milhares de tentativas inúteis.
      if (falhas[0]?.mensagem.includes('coluna de quantidade')) break;
    }
    return { processados: feitos, total: livros.length, falhas };
  }
}
export default new QuantidadeService();
