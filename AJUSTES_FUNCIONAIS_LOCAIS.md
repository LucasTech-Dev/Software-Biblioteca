# Ajustes funcionais locais — 23/10/2026

**Publicação autorizada pelo usuário.** Este documento registra os ajustes e testes locais anteriores ao deploy. A publicação do site não aplica automaticamente regras Firebase nem configurações Supabase.

## Implementado

- Tabela do professor usa `textContent`; nomes, títulos, categorias, datas legadas e notificações recebem tratamento de texto nos demais templates. A busca reutiliza o mesmo renderer e preserva ações das linhas.
- “Meus empréstimos” consulta somente `usuarioId`. Coleções vazias não interrompem a busca; falha de resumos mantém os empréstimos visíveis e informa a indisponibilidade.
- Resumos usam um documento por empréstimo. Envio vinculado ao dono e aprovação/crédito de uma moeda são transacionais. As regras impedem moedas avulsas, autoaprovação e aprovação sem crédito correspondente.
- Ocultação registra preferências no perfil do próprio usuário. Não altera visibilidade do documento operacional nem permite ocultar itens ativos. A lista operacional ignora a antiga flag compartilhada em empréstimos ativos.
- O aluno tem botão de cancelamento de reserva pendente; a liberação de estoque continua transacional.
- A página antiga de devolução encaminha para o módulo real em modo de devolução.
- Alteração de senha usa `updatePassword`, informa necessidade de login recente e trata senha fraca.
- Páginas exclusivas redirecionam pelo perfil; acervo e busca continuam compartilhados.
- Filtros reconhecem `DEVOLVIDO` e relatórios reconhecem `ATRASADO`.
- Novas retiradas recusam aluno bloqueado, inativo ou inexistente; as regras também verificam o destinatário. Exclusão de empréstimo ativo é recusada no serviço e nas regras.
- O botão de backup fictício foi substituído por **exportação do acervo em JSON**, sem perfis ou movimentações pessoais. A interface informa que não é backup do banco e mostra tamanho/data reais. A proposta inicial de exportação ampla foi descartada após a revisão automática; não existe novo recurso de backup completo de dados pessoais.
- Cliente Supabase preparado para enviar token Firebase pelo callback `accessToken`, conforme as políticas SQL existentes.

## Validação

- `npm test`: 7 arquivos aprovados.
- `npm run test:regression`: 36 casos aprovados (11 de circulação, 18 de permissões e 7 regressões dos problemas encontrados).
- Navegador: 50 casos aprovados na suíte completa, incluindo as regressões de acesso e segurança.
- Após o último ajuste de escape em datas legadas, foram executados 9 testes focados de interface, todos aprovados; incluem um novo caso de data com HTML malicioso.
- A suíte passa a conter 51 casos de navegador; o caso novo e os caminhos afetados foram verificados na execução focada.

As regressões de auditoria agora exigem o comportamento correto em vez de confirmar a existência das falhas. `npm run test:browser` usa execução sequencial para evitar concorrência desnecessária entre navegadores.

Firestore foi executado no emulador `demo-biblioteca-permissoes`. Sessões, consultas bibliográficas e Supabase foram simulados. A exportação de teste contém apenas catálogo/acervo fictícios.

## Pendências para a publicação futura

1. A liberação de publicação foi recebida. Publicar o frontend e aplicar o `firestore.rules` atualizado no Firebase. Se o CLI não tiver sessão autenticada, a aplicação das regras permanece manual pelo console.
2. Conferir se Firebase está habilitado em Third-party Auth no Supabase e revisar as políticas SQL ativas. O envio do token foi preparado no código; a integração real não foi validada nem configurada remotamente.
3. Conferir registros legados: estoque inconsistente não é corrigido automaticamente; resumos novos usam o ID do empréstimo. Resumos históricos com IDs aleatórios, caso existam, precisam de conferência/migração antes da publicação.
4. O bloqueio armazenado no Firestore continua protegendo as operações Firestore. A política SQL do catálogo não consulta esse estado: sua sincronização no Supabase exige um backend/processo confiável separado.
5. Backup completo e restauração do banco não foram implementados. A exportação disponível é somente do acervo e não substitui uma estratégia de backup do servidor.
