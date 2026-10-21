# Cadastro de livros com consulta bibliográfica

Acesse `pages/addLivros.html` com uma conta de professor e sirva o projeto por HTTP (por exemplo, Live Server). O formulário inicial apresenta apenas ISBN opcional, nome do livro e nome do autor obrigatórios.

## Fluxo

1. **Buscar informações do livro** valida os campos e o dígito verificador do ISBN-10/13. ISBN inválido deve ser corrigido ou removido.
2. Open Library e, quando houver ISBN válido, BrasilAPI são consultadas independentemente, com limite de 8 segundos por requisição. Falha em uma fonte não descarta a outra.
3. A prévia diferencia os dados do professor dos resultados de cada fonte. Resultados múltiplos exigem uma escolha explícita. A seleção mantém os dados daquela fonte, sem mesclar conflitos silenciosamente; título/autor ausentes mantêm a entrada do professor.
4. Sem resultados, a mensagem prevista permite **Continuar cadastro**, usando somente os dados informados.
5. **Confirmar informações** ou **Continuar cadastro** abre a segunda confirmação: “Confirma o cadastro deste livro no acervo da biblioteca?”. O resumo mostra os metadados destinados à gravação e permite ajustar a quantidade de exemplares, com padrão 1.
6. Somente **Sim, cadastrar livro** consulta duplicatas e inicia a persistência. Cancelar, fechar ou ESC antes do envio descarta o fluxo sem escrever. Durante o envio, cancelamento e novos cliques ficam bloqueados.
7. O catálogo existente é reutilizado, sem atualizar seu registro. Um livro já vinculado ao acervo é recusado conforme a regra atual de `LivroService`. Um novo livro passa por `SupabaseLivroService.criarLivro` e depois por `LivroService.adicionarAoAcervo`.

O modal usa texto seguro (`textContent`), capas apenas HTTPS, foco contido pelo teclado, restauração de foco, rótulo de diálogo, estados de carregamento e mensagens acessíveis.

## Integração e esquema

A análise do código identificou a inserção existente em `public.livros`, feita por `firebase/services/SupabaseLivroService.js`. São mantidas as seis colunas já enviadas por esse serviço: `titulo`, `autores` (array), `isbn`, `categorias` (array), `capa` e `descricao`. ISBN ausente é enviado como `null`; descrição e capa ausentes também são `null`, categorias ausentes são `[]`. Não se fabricam sinopses, categorias ou capas por ISBN.

O mapper lê também editora, publicação, páginas e idioma, mas não há DDL versionado que confirme suas restrições/tipos. A consulta de descrição do esquema pela API pública retornou HTTP 401 (“Secret API key required”). Por isso, o serviço de inserção continua limitado às seis colunas anteriores; editora, publicação e páginas retornadas pelas fontes aparecem apenas para conferência, com essa indicação. Não foi possível confirmar se `isbn` permite NULL ou se há outras restrições reais: a validação manual deve confirmar isso, sem executar migrações ou substituir dados desconhecidos por valores fictícios. Se o banco recusar, o erro real aparece na confirmação final.

O estoque, status, disponibilidade e quantidades continuam sendo definidos pelo serviço existente do acervo. Nenhum arquivo de Firebase, credencial ou política foi alterado. O controlador verifica a sessão Firebase e `usuarios.perfil === 'professor'` antes da busca e novamente antes da gravação, reaproveitando `UsuarioService`. As regras existentes do Firestore protegem a escrita do acervo. O cliente Supabase usa a configuração pública existente, sem sessão Supabase persistida; a verificação de professor no navegador não substitui RLS. As políticas Supabase não foram alteradas nem foi possível auditá-las por esta chave.

Duplicidade é comparada por ISBN normalizado (incluindo equivalência ISBN-10/13) ou título e conjunto de autores normalizados quando pelo menos um registro não tem ISBN. ISBNs distintos preservam edições distintas. A leitura usa páginas de 500 registros para cobrir catálogos acima de 1.000 livros. Falha nessa consulta impede a inserção. Múltiplas duplicatas exigem conferência do acervo. Não há alteração dos registros já existentes.

A proteção contra cliques repetidos vale para o fluxo na mesma página. Concorrência entre abas/usuários depende das restrições já existentes no banco, que não foram modificadas. Não há transação distribuída Supabase/Firestore: se o catálogo for criado e a associação falhar, a mensagem informa o ID e uma nova tentativa verifica e reutiliza esse registro. Não se tenta apagar o livro como compensação.

## Fontes e limites

- [Open Library Search API](https://openlibrary.org/dev/docs/api/search): sem ISBN, busca título e autor e exige correspondência normalizada dos dois. São examinados até dez resultados; traduções, abreviações e subtítulos diferentes podem exigir ajuste da entrada pelo professor. A busca retorna obras, portanto não é atribuído um ISBN ou dado de edição arbitrário.
- [Open Library Books API](https://openlibrary.org/dev/docs/api/books): quando há ISBN, consulta `/api/books` com `bibkeys=ISBN:...`, `format=json`, `jscmd=data`. Esse endpoint é legado; se não retornar o livro, tenta título/autor, indicando que essa fonte não confirmou o ISBN.
- [BrasilAPI ISBN](https://brasilapi.com.br/docs): `/api/isbn/v1/{isbn}` somente com ISBN válido, nunca por título. O [código oficial do provedor](https://github.com/BrasilAPI/BrasilAPI/blob/main/services/isbn/openLibrary.js) documenta o formato dos dados usados no mapeamento. ISBN divergente do pedido é descartado.

As fontes podem fornecer dados incompletos, divergentes ou não encontrar um livro existente. BrasilAPI pode usar Open Library internamente, portanto duas respostas não representam necessariamente duas verificações independentes. Indisponibilidade, limites de requisições e restrições de rede/CORS aparecem como aviso, mantendo o cadastro manual. As buscas enviam título/autor ou ISBN às fontes externas, sem enviar dados da conta do professor.

## Arquivos

| Arquivo | Alteração |
| --- | --- |
| `pages/addLivros.html` | Três campos iniciais, modal existente adaptado e estilos locais responsivos. |
| `script/addLivros.js` | Controle da interface, sessão, prévia, seleção, confirmação e mensagens. |
| `script/bookRegistration.js` (novo) | Etapas do fluxo e gravação somente após a confirmação final. |
| `firebase/services/BookEnrichmentService.js` (novo) | APIs, timeout, normalização, validação de ISBN e mapeamento de respostas. |
| `firebase/services/SupabaseLivroService.js` | Consulta paginada de duplicatas; propagação de erros na busca por ISBN; ISBN ausente como NULL. |
| `tests/bookRegistration.test.mjs` (novo) | Testes com APIs e persistência simuladas, sem conexão aos bancos. |
| `package.json` | Comando `npm test`, sem novas dependências. |
| `docs/cadastro-inteligente-livros.md` (novo) | Fluxo, análise, limites e roteiro de validação. |
| `docs/documentacao.md` | Referência para este guia. |

## Validação automatizada

Execute `npm test` (Node.js 24) ou `node --experimental-vm-modules tests/bookRegistration.test.mjs` para ver cada cenário. O teste do serviço Supabase usa módulos VM com cliente simulado; o aviso experimental do Node é esperado.

Foram aprovados 31 testes: duas APIs; somente Open Library; somente BrasilAPI; não encontrado; sem ISBN; ISBN inválido; validação ISBN-10/13; timeout; erro HTTP; sucesso parcial; indisponibilidade total; fallback por título/autor; ISBN divergente; escolha de resultados divergentes; prioridade de resultados confirmados por ISBN; duas confirmações nos dois caminhos; cancelamento em ambas as etapas; permissão; campos obrigatórios; duplicidade; falha de consulta; sucesso e falha de INSERT; falha parcial na associação e nova tentativa sem novo INSERT; duplo clique; quantidade de exemplares; normalização de duplicatas; paginação acima de 1.000 livros; e whitelist de colunas. As gravações são exclusivamente mocks.

Também foram verificadas sintaxe JavaScript e ausência de erros de whitespace com `git diff --check`. Nenhuma gravação de produção, alteração de registros, migração, deploy, push ou merge foi executada.

## Teste manual pendente

A implementação está pronta para teste manual. A validação visual e de teclado em navegador real ainda está pendente:

- Em celular e computador, consultar um livro com ISBN e selecionar cada fonte para conferir divergências; cancelar a primeira e a segunda confirmação e verificar ausência de gravação.
- Sem ISBN, conferir título e autor; simular APIs offline para verificar a continuação manual.
- Conferir foco, Tab/Shift+Tab, ESC, leitores de tela, rolagem de sinopse longa e capa indisponível.
- Somente em ambiente de teste autorizado, confirmar persistência com e sem ISBN, permissões e recusa de duplicata; confirmar especialmente a aceitação de ISBN NULL pelo esquema real. Testes automatizados não usam produção.
