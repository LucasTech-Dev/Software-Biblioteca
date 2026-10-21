import { limparISBN, isbnValido } from '../firebase/services/BookEnrichmentService.js';

// A etapa final é a única capaz de chamar os serviços de escrita.
export class BookRegistration {
  constructor({ catalogo, acervo, enriquecimento, autorizar }) {
    Object.assign(this, { catalogo, acervo, enriquecimento, autorizar });
    this.etapa = 'inicio';
    this.ocupado = false;
  }
  async buscar(entrada) {
    if (this.ocupado || this.etapa !== 'inicio') return;
    entrada = { titulo: entrada.titulo.trim(), autor: entrada.autor.trim(), isbn: limparISBN(entrada.isbn) };
    if (!entrada.titulo || !entrada.autor) throw new Error('Informe o nome do livro e o nome do autor.');
    if (/^[\d\s-]+$/.test(entrada.titulo)) throw new Error('Informe um título, não apenas um número.');
    if (entrada.isbn && !isbnValido(entrada.isbn)) throw new Error('ISBN inválido. Corrija o número ou deixe o campo vazio.');
    this.ocupado = true;
    try {
      await this.autorizar();
      this.entrada = entrada;
      this.resultado = await this.enriquecimento.buscar(entrada);
      this.etapa = 'previa';
      return this.resultado;
    } finally { this.ocupado = false; }
  }
  confirmarPrevia(indice = -1) {
    if (this.ocupado || this.etapa !== 'previa') return;
    const b = this.resultado.candidatos[indice];
    if (this.resultado.candidatos.length && !b) throw new Error('Selecione o resultado correto.');
    this.livro = { titulo: b?.titulo || this.entrada.titulo,
      autores: b?.autores?.length ? b.autores : [this.entrada.autor],
      isbn: this.entrada.isbn || null, categorias: b?.categorias || [],
      capa: b?.capa || null, descricao: b?.descricao || null };
    this.quantidade = 1;
    this.fonte = b?.fonte || 'Dados informados pelo professor';
    this.etapa = 'confirmacao';
    return this.livro;
  }
  cancelar() {
    if (this.ocupado) return false;
    this.etapa = 'inicio';
    this.livro = null;
    return true;
  }
  async salvar() {
    if (this.ocupado || this.etapa !== 'confirmacao') return;
    if (!Number.isSafeInteger(this.quantidade) || this.quantidade < 1) throw new Error('Informe uma quantidade inteira maior que zero.');
    this.ocupado = true;
    try {
      await this.autorizar();
      const duplicados = await this.catalogo.buscarDuplicados(this.livro);
      if (duplicados.length > 1) throw new Error('Há múltiplos registros compatíveis no catálogo. Confira o acervo antes de continuar.');
      let livro = duplicados[0];
      if (livro && await this.acervo.existeNoAcervo(livro.id)) throw new Error('Este livro já está no acervo. Nenhum registro foi alterado.');
      if (!livro) livro = await this.catalogo.criarLivro(this.livro);
      // Se a associação falhar, a próxima tentativa reutiliza o registro já criado.
      try { await this.acervo.adicionarAoAcervo({ supabaseId: livro.id, quantidade: this.quantidade }); }
      catch (error) { throw new Error(`Livro disponível no catálogo (ID ${livro.id}), mas não foi possível vinculá-lo ao acervo: ${error.message}. Tente novamente; o catálogo será verificado antes da gravação.`); }
      this.etapa = 'concluido';
      return livro;
    } finally { this.ocupado = false; }
  }
}
