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