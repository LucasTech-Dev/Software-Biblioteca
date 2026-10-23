# Análise funcional — aluno e professor

> Registro da auditoria anterior aos ajustes. As correções locais e a validação atual estão em [AJUSTES_FUNCIONAIS_LOCAIS.md](AJUSTES_FUNCIONAIS_LOCAIS.md). Sem deploy.

Data: 23/10/2026. Escopo: código local da versão publicada, testes no emulador Firestore e navegador com sessões/serviços externos simulados. A configuração ativa das regras em produção e a integração real com Supabase não foram consultadas. Não houve alteração de dados reais.

## Conclusão

O núcleo transacional de cadastro de livro, reserva, aprovação/retirada, recusa, cancelamento e devolução passou novamente. A experiência completa de aluno e professor ainda apresenta falhas fora desse núcleo. O resultado anterior dos testes não abrangia todos os botões e caminhos das páginas internas.

## Validação executada

- 11 testes integrados de circulação: aprovados.
- 18 testes de permissões existentes: aprovados.
- 7 arquivos de testes unitários: aprovados.
- 42 testes de navegador existentes: aprovados.
- 7 reproduções adicionais no emulador e 3 reproduções de interface: confirmam os problemas documentados abaixo. **Essas reproduções afirmam que o problema existe; passarem não significa aprovar a funcionalidade.**

O estoque conservou `disponíveis + reservados + emprestados = total` durante o fluxo normal. Repetições concorrentes de reserva, aprovação, retirada e devolução foram rejeitadas sem duplicar movimentações.

## Achados prioritários

### 1. Alta — campos de aluno executam HTML na tela do professor

A tabela de empréstimos interpola `nomeAluno`, `turmaAluno` e `tituloLivro` diretamente em `innerHTML`. O nome vem do perfil/reserva e pode ser informado pelo próprio aluno. No navegador isolado, um nome fictício contendo uma imagem inválida e um evento de erro executou um marcador JavaScript na página.

Impacto: conteúdo cadastrado pode executar código no contexto do navegador de quem visualiza a tabela. A lista de usuários também interpola nomes sem escape.

Correção recomendada: criar células com `textContent` e revisar outras interpolações de dados externos.

Referências: [tabela](script/emprestimos.js:180), [cadastros de alunos](script/scriptUsuario.js:129).

### 2. Alta — “Meus empréstimos” pode deixar de carregar registros válidos

Quando a consulta por `usuarioId` está vazia, o controller tenta buscar por `alunoId`. As regras de reservas/empréstimos permitem acesso pela propriedade `usuarioId`; o fallback por `alunoId` é recusado mesmo em uma coleção vazia. A falha interrompe o bloco antes de atualizar as listas locais.

Exemplo: aluno sem reservas, mas com retirada direta registrada, pode não ver esse empréstimo porque a consulta alternativa de reservas falha antes da busca de empréstimos.

Correção recomendada: padronizar a identidade em `usuarioId`, consultar listas independentes e tratar vazio como resultado normal.

Referência: [carregamento](script/meusEmprestimos.js:159).

### 3. Alta — resumos e moedas não completam o fluxo

`ResumoService` acessa a coleção `resumos`, que não possui permissão em `firestore.rules`. Foram reproduzidos `permission-denied` na consulta do aluno, no envio e na consulta do professor. Além disso, a aprovação tenta incrementar `usuarios.moedas`, campo que o professor não pode alterar nas regras atuais.

Mesmo liberando a coleção, a aprovação e o crédito são gravações separadas. A implementação precisa garantir que aprovação e recompensa aconteçam juntas e uma única vez. A flag `resumoEnviado` também é recusada para o aluno pelas regras atuais e o serviço apenas registra um aviso.

Correção recomendada: definir propriedade e permissões da coleção, validar o vínculo com o empréstimo e creditar recompensa de forma atômica e idempotente. A falha ao buscar resumos não deve interromper a listagem de empréstimos.

Referências: [envio](firebase/services/ResumoService.js:19), [aprovação](firebase/services/ResumoService.js:84), [carregamento da tela](script/meusEmprestimos.js:180).

### 4. Alta — ocultar histórico interfere no acompanhamento do professor

A opção de apagar/ocultar usa `visivelAluno` tanto para o aluno quanto para o professor. A tabela do professor também exclui qualquer empréstimo com essa flag falsa.

Impactos confirmados: um professor pode esconder um registro da tela do aluno; um aluno pode ocultar um empréstimo ativo e ele também desaparecer da listagem operacional do professor. Ocultar reservas pelo aluno é recusado porque as regras só permitem sua atualização de status para cancelamento.

Correção recomendada: separar preferências de visualização por usuário. A lista operacional deve continuar mostrando empréstimos ativos independentemente da preferência do aluno. “Apagar histórico” não deve atingir itens ainda pendentes/ativos.

Referências: [filtro](script/emprestimos.js:96), [ação do professor](script/emprestimos.js:407), [serviço](firebase/services/UsuarioService.js:112), [regra de reservas](firestore.rules:177).

### 5. Alta — página separada de devolução informa sucesso sem atualizar o banco

`pages/devolucao.html` usa um controller que grava somente `localStorage.ultimaDevolucao`, mostra sucesso e redireciona. O teste executou esse handler e confirmou esse comportamento. Ele não chama o serviço de circulação nem altera estoque.

A devolução pelo modal de `emprestimos.html` usa `EmprestimoService.registrarDevolucao` e passou nos testes. O problema é a página separada, acessível por endereço direto; não foi encontrado link interno para ela.

Correção recomendada: unificar os caminhos de devolução no serviço transacional ou retirar a página antiga.

Referência: [controller separado](script/devolucao.js:44).

### 6. Alta — “Backup concluído” não corresponde a um backup

O botão de administração apenas chama `ConfiguracaoService.registrarBackup`, que atualiza um timestamp em `configuracoes/sistema`. O controller em seguida informa que o backup do banco foi executado. Nesse caminho não existe exportação, snapshot nem rotina de restauração.

Correção recomendada: implementar backup real com validação do artefato/rotina de restauração ou alterar claramente a função e a mensagem do botão.

Referências: [ação](script/administracao.js:194), [serviço](firebase/services/ConfiguracaoService.js:43).

### 7. Média — alteração de senha chama um método inexistente

O botão chama `UsuarioService.alterarSenha`, mas esse método não está implementado. A ação cai na mensagem genérica de erro em vez de alterar a senha.

Correção recomendada: implementar a atualização pelo Firebase Auth, com tratamento de reautenticação quando exigida.

Referências: [botão](script/usuario.js:207), [serviço](firebase/services/UsuarioService.js).

### 8. Média — aluno pode abrir o portal do professor por endereço direto

O guardião compartilhado consulta o perfil, mas descarta o destino retornado por `destinoPerfilLogin`. As páginas iniciais não têm verificação adicional de papel. O teste abriu `telaProfessor.html` com perfil de aluno e confirmou a presença do card Administração sem redirecionamento.

As regras do Firestore continuam recusando operações privilegiadas do aluno; ver a tela não significa que a escrita no banco esteja liberada. Algumas páginas, como Administração e cadastro de livro, têm verificação específica adicional.

Correção recomendada: definir páginas compartilhadas e páginas exclusivas e aplicar redirecionamento por perfil antes de exibir os módulos.

Referências: [guardião](script/verifiedPageGuard.js:14), [portal](script/telaProfessor.js).

### 9. Média — filtros e relatórios divergem sobre status

A listagem do professor compara `emp.status !== 'devolvido'`, enquanto o serviço grava `DEVOLVIDO`. O teste confirmou que esse registro permanece no filtro padrão. O relatório identifica atraso somente para `EMPRESTADO`; um registro explicitamente marcado `ATRASADO` aparece como “Em andamento”.

Correção recomendada: normalizar status em um único ponto e usar a mesma classificação em todas as telas.

Referências: [filtro](script/emprestimos.js:107), [relatório](script/relatorio.js:20).

## Outros comportamentos que exigem decisão ou cuidado

- **Bloqueio do destinatário:** um professor ainda consegue criar empréstimo para um aluno bloqueado. A reprodução confirmou isso. O bloqueio atual impede as ações da própria conta; não existe validação do status do destinatário na retirada. Se o bloqueio deve impedir novas retiradas, essa regra precisa ser adicionada à operação do professor.
- **Exclusão de empréstimo ativo:** `EmprestimoService.excluir` permite apagar o documento sem recompor estoque nem o controle de limite. A reprodução deixou um exemplar emprestado sem documento de empréstimo. Não foi encontrado botão atual chamando esse método; é um risco no serviço disponível.
- **Cancelamento pelo aluno:** o serviço existe e os testes passaram, mas não foi encontrado botão na interface chamando `ReservaService.cancelarReserva`. O cancelamento do modal de resumo apenas fecha o modal.
- **Supabase:** o cliente atual não envia o token Firebase (`accessToken`), mas `supabase.rules.sql` depende dessas claims assinadas. Se essas políticas forem aplicadas como estão, esse cliente não satisfaz as condições de acesso. Se políticas permissivas antigas continuarem ativas, o controle do catálogo também precisa ser conferido no servidor. A configuração remota não foi consultada nesta análise.
- **Regras de produção:** os resultados do emulador utilizam o arquivo local. É necessário conferir separadamente se esse mesmo arquivo está publicado no Firebase.

## Ordem sugerida de correção

1. Remover as interpolações inseguras e corrigir carregamento de “Meus empréstimos”.
2. Concluir permissões e atomicidade de resumos/moedas; separar visibilidade operacional e preferências do usuário.
3. Unificar devolução e corrigir a função de backup.
4. Implementar troca de senha, restrição de páginas por perfil e normalização de status.
5. Conferir integração real Firebase–Supabase e regras ativas antes de uma aprovação final de produção.

## Reproduzir a auditoria local

```sh
npm test
npm run test:flow
PATH="/caminho/java21/bin:$PATH" ./node_modules/.bin/firebase emulators:exec --project demo-biblioteca-permissoes --only firestore 'node --experimental-vm-modules --test --test-concurrency=1 tests/security/*.test.mjs tests/audit/*.test.mjs'
CHROME_PATH=/caminho/chrome node --test --test-concurrency=1 tests/browser/*.test.mjs tests/browser/roleAccess.test.mjs
```

As reproduções descritas acima correspondem à auditoria original. Os testes foram convertidos em regressões do comportamento corrigido durante os ajustes locais posteriores; consulte o documento de ajustes.
