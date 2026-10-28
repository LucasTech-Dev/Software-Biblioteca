-- Regras RLS do catálogo da Biblioteca Escolar (public.livros).
-- Aplicação manual: Supabase > SQL Editor > New query > executar este arquivo.
-- Este arquivo não cria nem apaga livros e não configura o projeto remoto.
--
-- PRÉ-REQUISITOS (configurar antes de aplicar):
-- 1. No Supabase, habilitar Firebase em Authentication > Third-party Auth,
--    usando o projeto biblioteca-riachuelo.
-- 2. Em firebase/supabase.js, configurar a opção accessToken do createClient
--    para retornar o Firebase ID token do usuário autenticado:
--      accessToken: async () => auth.currentUser
--        ? await auth.currentUser.getIdToken()
--        : null
--    Importar auth de ./auth.js. Nunca usar service_role no navegador.
-- 3. Depois de confirmar o e-mail, atualizar o token com getIdToken(true).
--
-- Sem esses passos, as requisições atuais, feitas só com a chave pública,
-- serão recusadas após aplicar as regras.
-- Firebase normalmente não inclui a claim role. Por isso as políticas abaixo
-- contemplam anon e authenticated e validam as claims assinadas do Firebase.
-- A chave pública sozinha NÃO satisfaz essas condições.
--
-- Escopo: somente public.livros. Empréstimos e reservas seguem no Firestore.
-- As flags ativo/bloqueado e o perfil salvo no Firestore NÃO estão disponíveis
-- no Postgres. Para refletir esses controles no Supabase, integrar um backend
-- ou sincronizar permissões por um processo confiável. Aqui o domínio define
-- aluno/professor, conforme a regra atual do cadastro.
--
-- Referência: https://supabase.com/docs/guides/auth/third-party/firebase-auth

begin;

alter table public.livros enable row level security;
alter table public.livros force row level security;

create or replace function public.biblioteca_email_verificado()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    auth.jwt() ->> 'iss' = 'https://securetoken.google.com/biblioteca-riachuelo'
    and auth.jwt() ->> 'aud' = 'biblioteca-riachuelo'
    and nullif(auth.jwt() ->> 'sub', '') is not null
    and auth.jwt() -> 'email_verified' = 'true'::jsonb
    and lower(auth.jwt() ->> 'email')
      ~ '^[^@[:space:]]+@(educar|estudante)([.]rs[.]gov[.]br)?$',
    false
  );
$$;

create or replace function public.biblioteca_professor_verificado()
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.biblioteca_email_verificado()
    and coalesce(lower(auth.jwt() ->> 'email')
      ~ '^[^@[:space:]]+@educar([.]rs[.]gov[.]br)?$', false);
$$;

revoke all on function public.biblioteca_email_verificado() from public;
revoke all on function public.biblioteca_professor_verificado() from public;
grant execute on function public.biblioteca_email_verificado() to anon, authenticated;
grant execute on function public.biblioteca_professor_verificado() to anon, authenticated;

-- Revoga privilégios operacionais não utilizados pelo catálogo atual.
revoke all on table public.livros from public, anon, authenticated;
grant select, insert on table public.livros to anon, authenticated;

-- Permite gerar IDs quando livros.id utiliza uma sequência serial/identity.
do $$
declare
  sequencia text;
begin
  sequencia := pg_get_serial_sequence('public.livros', 'id');
  if sequencia is not null then
    execute format('grant usage on sequence %s to anon, authenticated', sequencia);
  end if;
end;
$$;

-- Reexecutável. Remove somente as políticas definidas por este arquivo.
drop policy if exists biblioteca_confirmacao_obrigatoria on public.livros;
drop policy if exists biblioteca_catalogo_leitura on public.livros;
drop policy if exists biblioteca_insercao_professor_obrigatorio on public.livros;
drop policy if exists biblioteca_catalogo_insercao on public.livros;
drop policy if exists biblioteca_catalogo_sem_update on public.livros;
drop policy if exists biblioteca_catalogo_sem_delete on public.livros;

-- RESTRICTIVE impede que políticas permissivas antigas liberem acesso
-- para visitantes ou contas ainda sem confirmação de e-mail.
create policy biblioteca_confirmacao_obrigatoria
on public.livros as restrictive
for all to anon, authenticated
using ((select public.biblioteca_email_verificado()))
with check ((select public.biblioteca_email_verificado()));

create policy biblioteca_catalogo_leitura
on public.livros as permissive
for select to anon, authenticated
using ((select public.biblioteca_email_verificado()));

-- Apenas professor com e-mail confirmado insere livros.
create policy biblioteca_insercao_professor_obrigatorio
on public.livros as restrictive
for insert to anon, authenticated
with check ((select public.biblioteca_professor_verificado()));

create policy biblioteca_catalogo_insercao
on public.livros as permissive
for insert to anon, authenticated
with check ((select public.biblioteca_professor_verificado()));

-- O aplicativo atual apenas consulta e insere no catálogo externo.
create policy biblioteca_catalogo_sem_update
on public.livros as restrictive
for update to anon, authenticated
using (false) with check (false);

create policy biblioteca_catalogo_sem_delete
on public.livros as restrictive
for delete to anon, authenticated
using (false);

commit;

-- Conferência após aplicar (SQL Editor):
-- select policyname, permissive, roles, cmd
-- from pg_policies where schemaname = 'public' and tablename = 'livros';
--
-- Testar pela API com tokens reais, nunca apenas como postgres no SQL Editor:
-- visitante / e-mail não confirmado: SELECT e INSERT negados;
-- aluno confirmado: SELECT permitido, INSERT negado;
-- professor confirmado: SELECT e INSERT permitidos;
-- UPDATE e DELETE: negados para ambos os perfis.
-- As credenciais administrativas/service_role ignoram RLS; mantê-las no servidor.
