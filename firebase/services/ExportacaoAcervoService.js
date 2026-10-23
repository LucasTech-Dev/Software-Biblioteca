import LivroService from './LivroService.js';
import { exigirProfessorVerificado } from '../verifiedAccess.js';

export async function exportarAcervo() {
  await exigirProfessorVerificado();
  const livros = await LivroService.listarAcervo();
  // Apenas catálogo e contagens físicas. Perfis e movimentações de usuários não são exportados.
  const acervo = livros.map(livro => ({
    id: livro.id, firestoreId: livro.firestoreId, titulo: livro.titulo, autores: livro.autores,
    isbn: livro.isbn, editora: livro.editora, categorias: livro.categorias,
    quantidadeTotal: livro.quantidadeTotal, quantidadeDisponivel: livro.quantidadeDisponivel,
    quantidadeReservada: livro.quantidadeReservada, quantidadeEmprestada: livro.quantidadeEmprestada
  }));
  return { formato: 'biblioteca-acervo', versao: 1, geradoEm: new Date().toISOString(), acervo };
}
