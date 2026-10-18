-- Выполните целиком один раз в SQL Editor нового проекта Supabase.
create extension if not exists pgcrypto with schema extensions;
create table public.budgets(id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id) on delete cascade,name text not null default 'Семейный бюджет',data jsonb not null,revision bigint not null default 0,updated_at timestamptz not null default now());
create table public.budget_memberships(user_id uuid primary key references auth.users(id) on delete cascade,budget_id uuid not null references public.budgets(id) on delete cascade,role text not null check(role in ('owner','member')));
create table public.budget_invitations(id uuid primary key default gen_random_uuid(),budget_id uuid not null references public.budgets(id) on delete cascade,email text not null,expires_at timestamptz not null default now()+interval '7 days',unique(budget_id,email));
create table public.budget_operations(id uuid primary key,budget_id uuid not null references public.budgets(id) on delete cascade,actor uuid not null references auth.users(id) on delete cascade,created_at timestamptz not null default now());
create table public.push_subscriptions(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id) on delete cascade,subscription jsonb not null,unique(user_id,subscription));
create table public.push_deliveries(tag text primary key,created_at timestamptz not null default now());
alter table public.budgets enable row level security;
alter table public.budget_memberships enable row level security;
alter table public.budget_invitations enable row level security;
alter table public.budget_operations enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_deliveries enable row level security;
create or replace function public.current_budget_id() returns uuid language sql stable security definer set search_path=public as $$select budget_id from public.budget_memberships where user_id=auth.uid()$$;
create policy member_read_budget on public.budgets for select to authenticated using(id=public.current_budget_id());
revoke all on public.budgets,public.budget_memberships,public.budget_invitations,public.budget_operations,public.push_subscriptions,public.push_deliveries from anon,authenticated;
grant select on public.budgets to authenticated;
create or replace function public.my_budget() returns jsonb language sql stable security definer set search_path=public as $$select jsonb_build_object('id',id,'owner_id',owner_id,'name',name) from budgets where id=public.current_budget_id()$$;
create or replace function public.create_budget(p_name text,p_initial jsonb) returns uuid language plpgsql security definer set search_path=public as $$declare bid uuid; begin
 if auth.uid() is null then raise exception 'Войдите в аккаунт'; end if;
 perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
 if exists(select 1 from budget_memberships where user_id=auth.uid()) then raise exception 'У вас уже есть бюджет'; end if;
 if p_initial->>'version'<>'1' or jsonb_typeof(p_initial->'accounts')<>'array' or jsonb_array_length(p_initial->'transactions')<>0 then raise exception 'Некорректные начальные данные'; end if;
 insert into budgets(owner_id,name,data) values(auth.uid(),left(p_name,100),p_initial) returning id into bid;
 insert into budget_memberships values(auth.uid(),bid,'owner'); return bid;end$$;
create or replace function public.get_budget() returns jsonb language plpgsql stable security definer set search_path=public as $$declare result jsonb; begin select jsonb_build_object('data',data,'revision',revision) into result from budgets where id=public.current_budget_id();if result is null then raise exception 'Бюджет не найден';end if;return result;end$$;
create or replace function public.budget_members() returns jsonb language sql stable security definer set search_path=public as $$select jsonb_build_object('household',public.my_budget(),'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'name',coalesce(u.raw_user_meta_data->>'name','Участник'),'email',u.email,'role',m.role) order by m.role desc) from budget_memberships m join auth.users u on u.id=m.user_id where m.budget_id=public.current_budget_id()),'[]'::jsonb))$$;
create or replace function public.create_invitation(p_email text) returns uuid language plpgsql security definer set search_path=public as $$declare bid uuid;inv uuid; begin
 bid:=public.current_budget_id();perform 1 from budgets where id=bid and owner_id=auth.uid() for update;if not found then raise exception 'Приглашает только владелец';end if;
 if (select count(*) from budget_memberships where budget_id=bid)>=2 then raise exception 'В бюджете уже два участника';end if;
 if lower(trim(p_email))=lower(auth.jwt()->>'email') or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Укажите e-mail второго участника';end if;
 if exists(select 1 from budget_invitations where budget_id=bid and expires_at>now() and email<>lower(trim(p_email))) then raise exception 'Другое приглашение ещё активно. Отмените его перед новым.';end if;
 insert into budget_invitations(budget_id,email) values(bid,lower(trim(p_email))) on conflict(budget_id,email) do update set expires_at=now()+interval '7 days' returning id into inv;return inv;end$$;
create or replace function public.my_invitations() returns jsonb language sql stable security definer set search_path=public as $$select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',b.name,'owner_name',coalesce(u.raw_user_meta_data->>'name','Владелец'))),'[]'::jsonb) from budget_invitations i join budgets b on b.id=i.budget_id join auth.users u on u.id=b.owner_id where i.email=lower(auth.jwt()->>'email') and i.expires_at>now()$$;
create or replace function public.accept_invitation(p_id uuid) returns void language plpgsql security definer set search_path=public as $$declare inv budget_invitations; begin
 if auth.uid() is null then raise exception 'Войдите';end if;perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
 select * into inv from budget_invitations where id=p_id and email=lower(auth.jwt()->>'email') and expires_at>now();if not found then raise exception 'Приглашение недействительно';end if;
 perform 1 from budgets where id=inv.budget_id for update;
 if exists(select 1 from budget_memberships where user_id=auth.uid()) then raise exception 'У вас уже есть бюджет';end if;
 if (select count(*) from budget_memberships where budget_id=inv.budget_id)>=2 then raise exception 'Бюджет заполнен';end if;
 insert into budget_memberships values(auth.uid(),inv.budget_id,'member');delete from budget_invitations where budget_id=inv.budget_id;end$$;
create or replace function public.decline_invitation(p_id uuid) returns void language sql security definer set search_path=public as $$delete from budget_invitations where id=p_id and email=lower(auth.jwt()->>'email')$$;
create or replace function public.pending_invitations() returns jsonb language sql stable security definer set search_path=public as $$select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'email',i.email,'expires_at',i.expires_at)),'[]'::jsonb) from budget_invitations i join budgets b on b.id=i.budget_id where b.owner_id=auth.uid() and i.expires_at>now()$$;
create or replace function public.cancel_invitation(p_id uuid) returns void language sql security definer set search_path=public as $$delete from budget_invitations where id=p_id and budget_id in(select id from budgets where owner_id=auth.uid())$$;
-- Все связанные изменения (кредит + расход) выполняются одной транзакцией.
create or replace function public.apply_changes(p_operation uuid,p_ops jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare bid uuid; b budgets;op jsonb;col text;row_id text;current_row jsonb;items jsonb;updated jsonb;loan jsonb;tx jsonb;paid numeric;unpaid numeric; begin
 bid:=public.current_budget_id();select * into b from budgets where id=bid for update;if not found then raise exception 'Нет доступа к бюджету';end if;
 if exists(select 1 from budget_operations where id=p_operation and budget_id=bid) then return public.get_budget();end if;
 if jsonb_typeof(p_ops)<>'array' or jsonb_array_length(p_ops)>10000 then raise exception 'Некорректный пакет';end if;updated:=b.data;
 for op in select value from jsonb_array_elements(p_ops) loop
  col:=op->>'collection';row_id:=op->>'id';if col not in('accounts','transactions','loans','recurring','categories','limits','settings') or row_id is null then raise exception 'Некорректная коллекция';end if;
  select value into current_row from jsonb_array_elements(updated->col) where value->>'id'=row_id;
  if coalesce(current_row,'null'::jsonb) is distinct from coalesce(op->'before','null'::jsonb) then raise exception 'CONFLICT';end if;
  select coalesce(jsonb_agg(value),'[]'::jsonb) into items from jsonb_array_elements(updated->col) where value->>'id'<>row_id;
  if op->'after'<>'null'::jsonb then if op->'after'->>'id'<>row_id then raise exception 'Некорректный идентификатор';end if;items:=items||jsonb_build_array(op->'after');end if;
  updated:=jsonb_set(updated,array[col],items);
 end loop;
 if pg_column_size(updated)>15000000 then raise exception 'Бюджет слишком большой';end if;
 if updated->>'version'<>'1' or jsonb_array_length(updated->'settings')<>1 or updated->'settings'->0->>'id'<>'main' then raise exception 'Некорректные настройки';end if;
 for col in select unnest(array['accounts','transactions','loans','recurring','categories','limits','settings']) loop
  if jsonb_typeof(updated->col) is distinct from 'array' or exists(select 1 from jsonb_array_elements(updated->col) x group by x->>'id' having count(*)>1) then raise exception 'Некорректные идентификаторы';end if;
  for current_row in select value from jsonb_array_elements(updated->col) loop
   if jsonb_typeof(current_row) is distinct from 'object' or coalesce(current_row->>'id','') !~ '^[A-Za-z0-9_-]{1,160}$' then raise exception 'Некорректный идентификатор';end if;
  end loop;
 end loop;
 if not exists(select 1 from jsonb_array_elements(updated->'categories') c where c->>'id'='credits' and c->>'type'='expense') then raise exception 'Не найдена категория Кредиты';end if;
 if (updated->'settings'->0->>'startDay')::int not between 1 and 28 or updated->'settings'->0->>'currency'<>'KZT' then raise exception 'Некорректные настройки';end if;
 for current_row in select value from jsonb_array_elements(updated->'accounts') loop
  if jsonb_typeof(current_row->'initial') is distinct from 'number' or current_row->>'name' is null then raise exception 'Некорректный счёт';end if;
 end loop;
 for tx in select value from jsonb_array_elements(updated->'transactions') loop
  if tx->>'type' is null or tx->>'amount' is null or tx->>'date' is null or tx->>'type' not in('income','expense','transfer') or (tx->>'amount')::numeric<=0 or (tx->>'amount')::numeric>1e12 or tx->>'date' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Некорректная операция';end if;
  if not exists(select 1 from jsonb_array_elements(updated->'accounts') a where a->>'id'=tx->>'accountId') then raise exception 'Не найден счёт';end if;
  if tx->>'type'='transfer' then
   if tx->>'accountId'=tx->>'toAccountId' or not exists(select 1 from jsonb_array_elements(updated->'accounts') a where a->>'id'=tx->>'toAccountId') then raise exception 'Некорректный перевод';end if;
  elsif not exists(select 1 from jsonb_array_elements(updated->'categories') c where c->>'id'=tx->>'categoryId' and c->>'type'=tx->>'type') then raise exception 'Не найдена категория';end if;
  perform (tx->>'date')::date;
  if tx ? 'loanId' and tx->>'categoryId'<>'credits' then raise exception 'Некорректная категория кредита';end if;
  if tx ? 'loanId' and not exists(select 1 from jsonb_array_elements(updated->'loans') l where l->>'id'=tx->>'loanId') then raise exception 'Не найден кредит';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(updated->'transactions') t where t ? 'paymentId' group by t->>'loanId',t->>'paymentId' having count(*)>1) then raise exception 'Повторная оплата';end if;
 for loan in select value from jsonb_array_elements(updated->'loans') loop
  if (loan->>'initial')::numeric<=0 or (loan->>'payment')::numeric<=0 then raise exception 'Некорректный кредит';end if;
  if jsonb_typeof(loan->'schedule') is distinct from 'array' or exists(select 1 from jsonb_array_elements(loan->'schedule') p group by p->>'id' having count(*)>1) then raise exception 'Некорректный график';end if;
  for current_row in select value from jsonb_array_elements(loan->'schedule') loop
   if coalesce(current_row->>'id','') !~ '^[A-Za-z0-9_-]{1,160}$' or (current_row->>'amount')::numeric<=0 then raise exception 'Некорректный платёж';end if;perform (current_row->>'date')::date;
  end loop;
  if exists(select 1 from jsonb_array_elements(updated->'transactions') t where t->>'loanId'=loan->>'id' and t ? 'paymentId' and not exists(select 1 from jsonb_array_elements(loan->'schedule') p where p->>'id'=t->>'paymentId' and (p->>'amount')::numeric=(t->>'amount')::numeric)) then raise exception 'Оплата не соответствует графику';end if;
  select coalesce(sum((t->>'amount')::numeric),0) into paid from jsonb_array_elements(updated->'transactions') t where t->>'loanId'=loan->>'id';
  select coalesce(sum((p->>'amount')::numeric),0) into unpaid from jsonb_array_elements(loan->'schedule') p where not exists(select 1 from jsonb_array_elements(updated->'transactions') t where t->>'loanId'=loan->>'id' and t->>'paymentId'=p->>'id');
  if paid>(loan->>'initial')::numeric or abs(unpaid-((loan->>'initial')::numeric-paid))>0.01 then raise exception 'Некорректный остаток или график кредита';end if;
 end loop;
 update budgets set data=updated,revision=revision+1,updated_at=now() where id=bid;insert into budget_operations(id,budget_id,actor) values(p_operation,bid,auth.uid());return public.get_budget();end$$;
create or replace function public.save_push_subscription(p_subscription jsonb) returns void language plpgsql security definer set search_path=public as $$begin if auth.uid() is null then raise exception 'Войдите';end if;if not (p_subscription->>'endpoint' like 'https://%') then raise exception 'Некорректная подписка';end if;insert into push_subscriptions(user_id,subscription) values(auth.uid(),p_subscription) on conflict do nothing;end$$;
create or replace function public.delete_my_account() returns void language plpgsql security definer set search_path=public as $$begin if auth.uid() is null then raise exception 'Войдите';end if;delete from auth.users where id=auth.uid();end$$;
-- Функции по умолчанию доступны PUBLIC: закрываем и выдаём только вошедшим.
revoke execute on function public.current_budget_id(),public.my_budget(),public.create_budget(text,jsonb),public.get_budget(),public.budget_members(),public.create_invitation(text),public.my_invitations(),public.accept_invitation(uuid),public.decline_invitation(uuid),public.pending_invitations(),public.cancel_invitation(uuid),public.apply_changes(uuid,jsonb),public.save_push_subscription(jsonb),public.delete_my_account() from public,anon;
grant execute on function public.current_budget_id(),public.my_budget(),public.create_budget(text,jsonb),public.get_budget(),public.budget_members(),public.create_invitation(text),public.my_invitations(),public.accept_invitation(uuid),public.decline_invitation(uuid),public.pending_invitations(),public.cancel_invitation(uuid),public.apply_changes(uuid,jsonb),public.save_push_subscription(jsonb),public.delete_my_account() to authenticated;
-- Realtime передаёт изменения только доступного участнику бюджета.
alter publication supabase_realtime add table public.budgets;

create schema if not exists budget_private;
revoke all on schema budget_private from public,anon;
grant usage on schema budget_private to authenticated;
do $migration$
declare f record; args text; target text;
begin
 for f in select p.oid,p.proname,pg_get_function_identity_arguments(p.oid) identity_args,pg_get_function_result(p.oid) result_type,p.proargnames from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef and p.proname in ('current_budget_id','my_budget','create_budget','get_budget','budget_members','create_invitation','my_invitations','accept_invitation','decline_invitation','pending_invitations','cancel_invitation','apply_changes','save_push_subscription','delete_my_account') loop
  select coalesce(string_agg(quote_ident(x),','),'') into args from unnest(f.proargnames) x;
  execute format('alter function public.%I(%s) set schema budget_private',f.proname,f.identity_args);
  target:=format('select budget_private.%I(%s)',f.proname,args);
  execute format('create function public.%I(%s) returns %s language sql security invoker set search_path = %L as %L',f.proname,f.identity_args,f.result_type,'',target);
  execute format('revoke all on function public.%I(%s) from public,anon',f.proname,f.identity_args);
  execute format('grant execute on function public.%I(%s) to authenticated',f.proname,f.identity_args);
 end loop;
end $migration$;
alter policy member_read_budget on public.budgets using(id=(select public.current_budget_id()));
create index memberships_budget_idx on public.budget_memberships(budget_id);
create index operations_budget_idx on public.budget_operations(budget_id);
create index operations_actor_idx on public.budget_operations(actor);
create index budgets_owner_idx on public.budgets(owner_id);