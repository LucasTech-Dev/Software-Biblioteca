import { exigirProfessorVerificado } from "../verifiedAccess.js";
import { supabase } from "../supabase.js";
import { normalizar, isbnCanonico } from "./BookEnrichmentService.js";

class SupabaseLivroService {
 
    /**
     * Busca todos os livros do catálogo.
     */
    async buscarTodos() {
        const livros = [];
        for (let inicio = 0; ; inicio += 500) {
            const { data, error } = await supabase
                .from("livros")
                .select("*")
                .order("id", { ascending: true }).range(inicio, inicio + 499);

            if (error) {
                console.error("Erro ao buscar catálogo:", error);
                throw error;
            }

            livros.push(...(data || []));
            if (!data || data.length < 500) {
                return livros.sort((a, b) => String(a.titulo).localeCompare(String(b.titulo), 'pt-BR'));
            }
        }
    }

    async salvarQuantidade(id, quantidade, versao) {
        const { data, error } = await supabase.rpc('biblioteca_salvar_quantidade', {
            p_livro_id: String(id), p_quantidade: quantidade, p_versao: versao
        });
        if (error) throw error;
        return data;
    }

    async validarConfiguracaoQuantidades() {
        // Argumentos inválidos fazem a função validar a autorização e retornar
        // antes de qualquer escrita. Evita iniciar o lote sem a RPC instalada.
        const { error } = await supabase.rpc('biblioteca_salvar_quantidade', {
            p_livro_id: null, p_quantidade: null, p_versao: null
        });
        if (error?.code === '22023') return;
        if (error?.code === 'PGRST202') throw new Error('A função de quantidades não está instalada no Supabase. Execute o arquivo supabase.quantidades.sql completo e tente novamente.');
        throw error || new Error('A função de quantidades não retornou a validação esperada. Confira a configuração do Supabase.');
    }

    /**
     * Busca um livro pelo ID do Supabase.
     */
    async buscarPorId(id) {
        const { data, error } = await supabase
            .from("livros")
            .select("*")
            .eq("id", id)
            .single();

        if (error) {
            console.error("Erro ao buscar livro:", error);
            throw error;
        }

        return data;
    }

    /**
     * Busca um livro pelo ISBN.
     * Uso de .maybeSingle() para evitar erro quando o livro não existe.
     */
    async buscarPorISBN(isbn) {
        const { data, error } = await supabase
            .from("livros")
            .select("*")
            .eq("isbn", isbn)
            .maybeSingle();

        if (error) {
            console.error("Erro ao buscar ISBN:", error);
            throw error;
        }

        return data;
    }

    /**
     * Pesquisa livros pelo título.
     */
    async buscarPorTitulo(texto) {
        const { data, error } = await supabase
            .from("livros")
            .select("*")
            .ilike("titulo", `%${texto}%`)
            .order("titulo");

        if (error) {
            console.error("Erro na pesquisa:", error);
            throw error;
        }

        return data;
    }

    /**
     * Busca livros por categoria.
     */
    async buscarPorCategoria(categoria) {
        const { data, error } = await supabase
            .from("livros")
            .select("*")
            .contains("categorias", [categoria]);

        if (error) {
            console.error("Erro ao buscar categoria:", error);
            throw error;
        }

        return data;
    }

    /**
     * Busca vários livros pelos IDs do Supabase.
     */
    async buscarPorIds(ids) {
        if (!ids || ids.length === 0) {
            return [];
        }

        const { data, error } = await supabase
            .from("livros")
            .select("*")
            .in("id", ids);

        if (error) {
            console.error("Erro ao buscar livros:", error);
            throw error;
        }

        return data;
    }

    /** Compara ISBN-10/13 e título + autores, inclusive registros sem ISBN.
     * Pagina para não perder duplicatas além do limite padrão do PostgREST.
     */
    async buscarDuplicados(livro) {
        const encontrados = [];
        const autores = (livro.autores || []).map(normalizar).sort().join('|');
        for (let inicio = 0; ; inicio += 500) {
            const { data, error } = await supabase.from("livros")
                .select("id,titulo,autores,isbn").order("id").range(inicio, inicio + 499);
            if (error) throw error;
            for (const atual of data || []) {
                const mesmoISBN = livro.isbn && atual.isbn && isbnCanonico(livro.isbn) === isbnCanonico(atual.isbn);
                // ISBNs diferentes podem identificar edições diferentes.
                const mesmosDados = (!livro.isbn || !atual.isbn) && normalizar(livro.titulo) === normalizar(atual.titulo)
                    && autores === (atual.autores || []).map(normalizar).sort().join('|');
                if (mesmoISBN || mesmosDados) encontrados.push(atual);
            }
            if (!data || data.length < 500) return encontrados;
        }
    }

    /**
     * Registra um novo livro global no catálogo do Supabase.
     */
    async criarLivro(livro) {
        await exigirProfessorVerificado();
        // Envia apenas as colunas válidas existentes no banco
        const payload = {
            titulo: livro.titulo,
            isbn: livro.isbn || null,
            autores: livro.autores || [],
            categorias: livro.categorias || [],
            capa: livro.capa || null,
            descricao: livro.desc || livro.descricao || null,
            quantidade: livro.quantidade ?? 1
        };

        const { data, error } = await supabase
            .from("livros")
            .insert([payload])
            .select()
            .single();

        if (error) {
            console.error("Erro ao criar livro no Supabase:", error);
            throw error;
        }

        return data;
    }
}

export default new SupabaseLivroService();
