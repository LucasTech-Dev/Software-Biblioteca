-- Executar no SQL Editor depois de supabase.rules.sql e de habilitar Firebase
-- em Authentication > Third-party Auth. Nunca usar service_role no navegador.
begin;

-- Livros existentes recebem 1 na primeira execução; reexecutar preserva ajustes.
alter table public.livros add column if not exists quantidade integer not null default 1;
alter table public.livros add column if not exists quantidade_versao bigint not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.livros'::regclass and conname = 'livros_quantidade_nao_negativa') then
    alter table public.livros add constraint livros_quantidade_nao_negativa check (quantidade >= 0);
  end if;
end $$;

-- Única escrita exposta: quantidade. Mantém UPDATE direto do catálogo bloqueado.
-- SECURITY DEFINER é necessário para ultrapassar somente essa proibição;
-- autorização validada com as claims assinadas antes de qualquer alteração.
create or replace function public.biblioteca_salvar_quantidade(p_livro_id text, p_quantidade integer, p_versao bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  registro public.livros%rowtype;
begin
  if not public.biblioteca_professor_verificado() then
    raise exception 'Apenas professores com e-mail confirmado podem alterar quantidades.' using errcode = '42501';
  end if;
  if p_quantidade is null or p_quantidade < 0 or p_versao is null or p_versao < 1 then
    raise exception 'Quantidade ou versão inválida.' using errcode = '22023';
  end if;
  select * into registro from public.livros where id::text = p_livro_id for update;
  if not found then raise exception 'Livro não encontrado.' using errcode = 'P0002'; end if;
  -- Uma resposta atrasada nunca sobrescreve um ajuste mais novo.
  if p_versao < registro.quantidade_versao then
    raise exception 'Há um ajuste mais recente. Atualize o acervo.' using errcode = '40001';
  end if;
  if p_versao = registro.quantidade_versao and p_quantidade <> registro.quantidade then
    raise exception 'Versão conflitante. Atualize o acervo.' using errcode = '40001';
  end if;
  update public.livros set quantidade = p_quantidade, quantidade_versao = p_versao where id = registro.id;
  return jsonb_build_object('quantidade', p_quantidade, 'versao', p_versao);
end;
$$;
revoke all on function public.biblioteca_salvar_quantidade(text, integer, bigint) from public;
grant execute on function public.biblioteca_salvar_quantidade(text, integer, bigint) to anon, authenticated;
commit;

-- Atualiza o cache da API após instalar/alterar a assinatura da função.
notify pgrst, 'reload schema';
