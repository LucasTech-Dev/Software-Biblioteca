# Validação do fluxo da biblioteca

Execução em 22/10/2026 após a correção: **11 testes de fluxo aprovados**, 18 testes de permissão, 42 testes de navegador e 7 arquivos de testes unitários aprovados. Reteste concluído sem falhas nessas suítes.

Os serviços reais executam operações pelo SDK Firebase no emulador Firestore, com as regras deste repositório, no projeto fictício `demo-biblioteca-permissoes`. O catálogo Supabase e a consulta bibliográfica são simulados. A preparação e a auditoria usam acesso administrativo somente no emulador; as operações testadas usam sessões de aluno e professor. Nenhuma conta, livro ou movimentação de produção foi alterada.

## Correções

- Reserva, cancelamento, aprovação, retirada e devolução gravam estoque e documentos associados em transações: uma falha não deixa etapas parcialmente gravadas.
- A reserva usa uma trava por aluno e registro físico em `reservasAtivas`. Repetições concorrentes são rejeitadas; a trava permanece durante o empréstimo e é liberada na devolução, recusa ou cancelamento.
- Retirada direta reduz disponíveis; aprovação reduz reservados. Ambas aumentam emprestados exatamente uma vez.
- Devolução concorrente só é concluída uma vez. Estoque negativo ou inconsistente interrompe a operação antes da gravação.
- Histórico operacional permanece nas coleções de reservas e empréstimos. Aprovar/recusar não tenta alterar o perfil protegido do aluno.
- `controleEmprestimos` serializa retiradas simultâneas por aluno para respeitar o limite configurado. Somente professores acessam esse controle.
- Livro sem registro físico não recebe mais um exemplar fictício disponível.
- As regras permitem ao aluno movimentar somente um exemplar vinculado à própria criação/cancelamento de reserva, com estoque e trava na mesma operação. Alteração livre do acervo continua proibida.

## Fluxo completo validado

| Etapa | Total | Disponíveis | Reservados | Emprestados |
|---|---:|---:|---:|---:|
| Cadastro | 2 | 2 | 0 | 0 |
| Reserva | 2 | 1 | 1 | 0 |
| Retirada | 2 | 1 | 0 | 1 |
| Devolução | 2 | 2 | 0 | 0 |

Também passaram: retirada direta; reserva repetida e concorrente; cancelamento e recusa com nova reserva; retirada concorrente do último exemplar; devolução repetida e concorrente; falta de estoque; bloqueio de estoque inconsistente; aprovação concorrente; nova reserva após devolução; limite de empréstimos sob concorrência.

Os testes de permissão incluem pedidos sem estoque/trava, reserva em nome de outro aluno, falsificação de total/emprestados, reserva de duas cópias, duplicação e cancelamento sem reposição. Esses pedidos são recusados.

## Executar

```sh
npm test
npm run test:permissions
npm run test:flow
```

Requer dependências instaladas, Java 21+ e portas do emulador livres. O teste integrado exige o emulador ativo e não usa o projeto de produção.

A evidência das cinco sequências principais está em [resultado-simulacao.json](tests/flows/resultado-simulacao.json). Cada execução atualiza `/tmp/biblioteca-validacao-fluxo.json`; os demais casos são verificados por asserções na suíte.

## Aplicação e limites

Publicar o arquivo `firestore.rules` atualizado pelo console Firebase antes de disponibilizar os serviços corrigidos. As novas coleções não precisam ser criadas manualmente; são gravadas nas transações.

Registros antigos com estoque ou reservas parcialmente gravados precisam de conferência administrativa. A correção não altera automaticamente esses dados em produção. Reservas antigas sem vínculo físico/trava não são migradas por esta alteração.

O Supabase foi simulado: não houve teste de permissões reais nem de atomicidade entre os dois bancos no cadastro. Os testes de serviços não substituem uma sessão de ponta a ponta em produção.

## Reteste de interface

A suíte de navegador passou após atualizar os mocks de Firebase do cadastro para incluir `reload`, `signOut`, consulta de perfil no servidor, `emailVerified` e renovação de token. O PageGuard e o guardião compartilhado reais continuam sendo executados nos testes de cadastro de livros.

Comando executado (Chrome instalado neste ambiente):

```sh
CHROME_PATH=/opt/google/chrome/chrome node --test --test-concurrency=1 tests/browser/*.test.mjs
```

Resultado: **42 aprovados, zero falhas**. Inclui cliques/Enter na busca, confirmação e salvamento do cadastro, quantidade de exemplares, falhas de gravação, permissões do cadastro, prevenção de submissão repetida, botões de login/criação de conta e capas. Autenticação e serviços externos permanecem simulados; não é validação de produção.
