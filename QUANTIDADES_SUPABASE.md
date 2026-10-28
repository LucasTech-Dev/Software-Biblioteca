# Quantidades de exemplares no catálogo

## Ativação

1. No painel Supabase do projeto `akfwjvlwhvdabwgjbobi`, confirmar Firebase Third-party Auth para `biblioteca-riachuelo`.
2. Aplicar `supabase.rules.sql` se as políticas e funções de autorização ainda não estiverem configuradas. Isso restringe o catálogo a contas institucionais verificadas; confirmar a integração antes de executar.
3. Executar `supabase.quantidades.sql` no SQL Editor como administrador. Adiciona `livros.quantidade` com padrão 1, `quantidade_versao` e a função de ajuste. Na primeira execução todos os livros existentes recebem 1. Reexecutar não redefine quantidades alteradas.
4. Publicar a versão do aplicativo. Até aplicar o SQL, esta versão exige a coluna no cadastro de novos livros.
5. Como professor, abrir Acervo e clicar em **Disponibilizar catálogo**. Livros sem registro operacional recebem a quantidade do Supabase. Para registros já existentes, preserva os contadores do Firestore e sincroniza o total existente para o catálogo. Movimentações legadas sem estoque são reportadas para conferência, sem fabricar disponibilidade.

## Uso

Em Acervo, abrir um livro → **Alterar quantidade de exemplares**. Informar o total e salvar. Zero retira os exemplares livres de circulação. Não é permitido reduzir abaixo da soma de reservados e emprestados. Alunos não recebem controles de edição.

Reservas e empréstimos continuam transacionais no Firestore. O ajuste do professor altera o estoque operacional primeiro e salva o total em `public.livros` por RPC autorizada. Os dois bancos não têm transação conjunta: falhas de sincronização deixam `quantidadeSyncPendente` persistente e uma mensagem explícita; salvar novamente retenta sem acrescentar exemplares. Revisões impedem que uma resposta antiga sobrescreva a quantidade mais recente no Supabase. Não alterar diretamente a coluna pelo Table Editor durante a sincronização; usar o controle do aplicativo para preservar as movimentações.

As flags de bloqueio/atividade do Firestore não estão no JWT do Supabase. A RPC valida o professor pelo e-mail institucional confirmado, como as políticas de catálogo existentes; o aplicativo também confere o perfil ativo no Firestore. Para refletir bloqueios diretamente na RPC, é necessário integrar um backend confiável.

O catálogo usa paginação de 500 registros com ordenação por ID, sem truncar nos 1.000 registros padrão da API.

## Verificação

- `npm test`
- `npm run test:sql`: PostgreSQL em memória, migração reexecutável, autorização, quantidade negativa, versões e bloqueio de edição direta.
- `npm run test:regression`: emulador Firestore com serviços reais; edição com reservas, inicialização concorrente, mais de mil livros e recuperação de sincronização.
- `CHROME_PATH=/usr/bin/google-chrome npm run test:browser`

Referências: [funções PostgreSQL no Supabase](https://supabase.com/docs/guides/database/functions) e [paginação](https://supabase.com/docs/reference/javascript/using-modifiers-range).

O SQL foi validado localmente. A aplicação no projeto remoto requer uma sessão administrativa; o login de professor no site não concede acesso ao SQL Editor.
