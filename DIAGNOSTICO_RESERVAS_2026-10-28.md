# Diagnóstico de reserva e liberação — 28/10/2026

## Resultado comprovado

- Na investigação adicional, um livro com contadores válidos e sem o campo `ativo` reproduziu `permission-denied`. O emulador apontou `Property ativo is undefined` em `estoqueDaReserva`. O serviço trata a ausência como ativo, mas a regra exigia o campo. A regra foi alinhada para `antigo.get('ativo', true) == true`. Livros explicitamente inativos continuam bloqueados. Essa reprodução não confirma que o registro afetado em produção tenha o mesmo formato.
- A tela `script/emprestimos.js` chamava `EmprestimoService.aprovarReserva`, método inexistente. Corrigido para `ReservaService.aprovarReserva`, incluindo o nome do professor. Esse defeito é distinto do erro de permissão relatado nas duas etapas.
- As regras locais de `firestore.rules` permitiram o fluxo completo dos serviços reais no emulador: cadastro, reserva por aluno, aprovação/retirada por professor e devolução. A sessão e o catálogo Supabase são simulados nesses testes; as operações Firestore usam as regras locais.
- `test:regression`: 36 testes passaram, incluindo permissões, concorrência e estoque. Testes de navegador em `internalFlows.test.mjs`: 7 passaram, incluindo a confirmação de liberação pela tela.
- Uma consulta somente de leitura ao Supabase remoto (`public.livros`, `select=id&limit=1`) retornou HTTP 200 e um identificador usando apenas a chave pública, sem sessão. Isso diverge da exigência de e-mail verificado em `supabase.rules.sql`. A consulta não identifica a política ativa nem testa escrita.

## O que ainda precisa ser conferido em produção

O Firebase CLI deste ambiente não tem conta autorizada. Não foi possível ler as regras efetivamente publicadas, inspecionar os perfis das contas afetadas ou reproduzir o fluxo autenticado remoto. Nenhuma regra remota foi alterada e nenhum deploy foi feito. O erro de permissão em produção ainda não tem causa confirmada.

1. No projeto Firebase `biblioteca-riachuelo`, comparar as regras publicadas com `firestore.rules`, especialmente `reservasAtivas`, `controleEmprestimos` e a atualização de `acervo`. O fluxo atual exige essas coleções auxiliares; regras antigas que não as contemplem podem negar a operação inteira.
2. Conferir, para as contas afetadas, `usuarios/{uid}` com `perfil` igual a `aluno` ou `professor`, `ativo` diferente de false e `bloqueado` diferente de true. O token Firebase precisa conter `email_verified: true`. Não promover perfis nem liberar contas bloqueadas para contornar o erro.
3. Reproduzir com aluno e professor de teste e capturar no console a primeira operação Firestore recusada. As etapas são: consulta de duplicatas em `reservas`, leitura de `acervo`/`reservasAtivas`, transação de reserva; na aprovação, leitura de configurações/perfil/`controleEmprestimos` e gravação de empréstimo, estoque, reserva, notificação e log.
4. Se as regras remotas estiverem desatualizadas, publicar a versão validada, após autenticar o CLI e revisar a diferença: `firebase deploy --only firestore:rules --project biblioteca-riachuelo`. Esse comando altera produção e não foi executado nesta análise.
5. No Supabase, consultar `pg_policies` de `public.livros` e o estado de RLS. Antes de aplicar `supabase.rules.sql`, confirmar a integração Firebase em Third-party Auth conforme os pré-requisitos do arquivo. Reservas e empréstimos são gravados no Firestore; o Supabase fornece o catálogo.

Referência para validações atômicas com `getAfter`: https://firebase.google.com/docs/firestore/security/rules-conditions
