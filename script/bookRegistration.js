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
    this.resultadoCadastro = null;
    return true;
  }
  falharCadastro(estado, mensagem, detalhes = {}) {
    this.resultadoCadastro = { estado, mensagem, livro: this.livro, quantidade: this.quantidade, ...detalhes };
    // Uma resposta perdida pode esconder uma escrita concluída. Impedir reenvio.
    if (estado === 'incerto') this.etapa = 'resultado';
    const error = new Error(mensagem);
    error.resultado = this.resultadoCadastro;
    throw error;
  }
  async salvar() {
    if (this.ocupado || this.etapa !== 'confirmacao') return;
    if (!Number.isSafeInteger(this.quantidade) || this.quantidade < 1) throw new Error('Informe uma quantidade inteira maior que zero.');
    this.ocupado = true;
    this.resultadoCadastro = null;
    try {
      await this.autorizar();
      const duplicados = await this.catalogo.buscarDuplicados(this.livro);
      if (duplicados.length > 1) throw new Error('Há múltiplos registros compatíveis no catálogo. Confira o acervo antes de continuar.');
      let livro = duplicados[0];
      if (livro && await this.acervo.existeNoAcervo(livro.id)) throw new Error('Este livro já está no acervo. Nenhum registro foi alterado.');
      const reutilizado = Boolean(livro);
      if (!livro) {
        try { livro = await this.catalogo.criarLivro({ ...this.livro, quantidade: this.quantidade }); }
        catch (error) {
          // Erros explícitos de validação/permissão são recusas. Falhas de
          // transporte não provam que a escrita deixou de acontecer.
          const recusado = /^(22|23|42)/.test(String(error.code || ''));
          this.falharCadastro(recusado ? 'erro' : 'incerto',
            `Não foi possível obter o registro do catálogo: ${error.message}. ${recusado ? 'A gravação foi recusada.' : 'A resposta pode ter sido perdida. Confira o catálogo antes de tentar novamente.'}`);
        }
      }
      if (livro?.id == null) this.falharCadastro('incerto', 'O catálogo não retornou o ID do livro. Confira os registros antes de tentar novamente.');
      let erroVinculo;
      try { await this.acervo.adicionarAoAcervo({ supabaseId: livro.id, quantidade: this.quantidade }); }
      catch (error) { erroVinculo = error; }

      // Não usar buscarLivroCompleto: ele preenche valores padrão mesmo quando
      // não há registro físico. Verificar os dois registros reais, sem escrita.
      const [catalogo, acervo] = await Promise.allSettled([
        this.catalogo.buscarPorId(livro.id),
        this.acervo.buscarRegistroAcervo(livro.id, { exigirServidor: true })
      ]);
      const presente = (registro, id) => registro != null && String(registro.id) === String(id);
      const catalogoConfirmado = catalogo.status === 'fulfilled' ? presente(catalogo.value, livro.id) : null;
      const registro = acervo.status === 'fulfilled' ? acervo.value : null;
      const acervoConfirmado = acervo.status === 'fulfilled'
        ? registro != null && String(registro.supabaseId) === String(livro.id) && registro.ativo !== false : null;
      const quantidadeConfirmada = acervoConfirmado === true && registro.quantidadeTotal === this.quantidade
        && !registro.quantidadeSyncPendente
        && (catalogo.value?.quantidade == null || catalogo.value.quantidade === this.quantidade);
      const detalhes = { id: livro.id, livro: catalogoConfirmado ? catalogo.value : livro,
        reutilizado, catalogo: catalogoConfirmado, acervo: acervoConfirmado, quantidadeConfirmada };
      if (catalogoConfirmado !== true || acervoConfirmado !== true || !quantidadeConfirmada) {
        const parcial = catalogoConfirmado === true && acervo.status === 'fulfilled' && registro === null && erroVinculo;
        const motivo = erroVinculo?.message || [catalogo, acervo].find(r => r.status === 'rejected')?.reason?.message
          || 'Os registros ou a quantidade de exemplares não corresponderam ao cadastro solicitado.';
        this.falharCadastro(parcial ? 'parcial' : 'incerto',
          `${parcial ? `Livro confirmado no catálogo (ID ${livro.id}), mas não vinculado ao acervo Firebase.` : 'Não foi possível confirmar os dois registros e a quantidade de exemplares.'} ${motivo} Confira o acervo antes de tentar novamente.`, detalhes);
      }
      this.etapa = 'concluido';
      this.resultadoCadastro = { estado: 'sucesso', quantidade: this.quantidade, ...detalhes };
      return this.resultadoCadastro;
    } finally { this.ocupado = false; }
  }
}
