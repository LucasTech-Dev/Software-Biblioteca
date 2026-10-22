# Login e permissões do Firestore

O cadastro permanece aberto por e-mail e senha, sem exigir confirmação prévia. Após criar a conta, o sistema envia um link de confirmação. Domínios aceitos: `@educar` e `@educar.rs.gov.br` (professor); `@estudante` e `@estudante.rs.gov.br` (aluno).

Após autenticar, o login consulta `usuarios/{uid}` diretamente no servidor e usa o perfil salvo para decidir o painel. Contas sem e-mail confirmado são encaminhadas para `verificarEmail.html`, com mensagem de espera, reenvio e conferência automática ou manual. Após a confirmação, o token é atualizado e o painel é liberado. Cadastro ausente, perfil desconhecido, falha de consulta ou conta bloqueada/inativa impedem a entrada e encerram a sessão autenticada.

As regras exigem a claim `email_verified: true` do Firebase para operações e negam acesso a usuários com `ativo: false` ou `bloqueado: true`, inclusive em sessões que já estavam abertas. A consulta individual do próprio cadastro continua permitida para mostrar o motivo do bloqueio. Cadastros antigos sem esses campos são considerados ativos e não bloqueados; valores inválidos são recusados. Bloquear não apaga dados já carregados no navegador.

## Testes locais

- `npm test`: testes de identificação e fluxo de login, além dos demais testes unitários.
- `npm run test:permissions`: inicia o emulador e executa as regras reais com usuários simulados. Requer Java 21+ e dependências npm instaladas.

Os testes de permissões usam exclusivamente o projeto fictício `demo-biblioteca-permissoes`, sem acessar produção. Cobrem acesso anônimo, isolamento entre alunos, ações administrativas, cadastro sem e-mail verificado e contas bloqueadas/inativas.

Referência: [testes oficiais de regras do Firebase](https://firebase.google.com/docs/firestore/security/test-rules-emulator).

## Publicação

As alterações locais só passam a proteger o banco hospedado após publicar `firestore.rules`. A configuração `firebase.json` também aponta para os índices existentes. O emulador não publica alterações.

## Catálogo externo

O catálogo de livros também usa Supabase. A inserção pelo aplicativo confere a confirmação de e-mail e o perfil de professor antes de enviar dados. As regras Firestore não protegem esse serviço externo: para garantir a mesma restrição contra acesso direto à API do Supabase, é necessário integrar a autenticação Firebase nas políticas RLS ou usar um backend autenticado. Essa configuração remota não está presente neste repositório e não foi alterada.

Referência de confirmação: [Firebase Authentication](https://firebase.google.com/docs/auth/web/manage-users).
