# Política de Segurança

## Escopo

Este projeto é uma aplicação web de biblioteca escolar que utiliza Firebase Authentication, Cloud Firestore e Supabase.

## Regras de segurança

- Nenhuma senha, token privado, chave de serviço ou credencial administrativa deve ser commitada.
- A configuração pública do Firebase Web e a chave publishable do Supabase não substituem as regras de autorização do backend.
- As permissões de dados devem ser aplicadas no Firestore/Supabase, nunca apenas no JavaScript do navegador.
- O cadastro usa e-mail e senha, sem confirmação externa. O domínio informado define o perfil: `@educar` para professor e `@estudante` para aluno. A confirmação do e-mail é obrigatória antes de acessar as funções operacionais; o cadastro é permitido antes dela.
- Contas com `ativo: false` ou `bloqueado: true` não podem operar no banco. A leitura do próprio cadastro continua permitida para explicar a recusa de acesso no login.
- Dados pertencentes a outro usuário não podem ser lidos ou modificados alterando apenas o `usuarioId` enviado pelo cliente.
- Mudanças nas regras do Firestore devem ser acompanhadas de testes integrados antes da publicação.

## Vulnerabilidades

Professores ativos e com e-mail confirmado também podem reservar livros para si e receber empréstimos. A criação da reserva exige a mesma transação de estoque e trava de duplicidade usada pelos alunos. A liberação e a devolução continuam como operações de professor; o destinatário pode ser aluno ou professor ativo. A página Meus empréstimos consulta os registros do usuário autenticado em ambos os perfis.

Se encontrar uma vulnerabilidade, abra uma Issue sem incluir credenciais, dados pessoais ou detalhes que permitam exploração contra uma instalação real. Para uma vulnerabilidade sensível, prefira um canal privado do mantenedor.

## Verificações recomendadas

Mantenha habilitados, quando disponíveis para o repositório, Secret Scanning/Push Protection, Dependabot e Code Scanning. Esses recursos ajudam a detectar credenciais expostas, dependências vulneráveis e padrões de código inseguro.
