-- Не вставляйте секреты в публикуемый код. Создайте их в Supabase Vault:
-- budget_functions_url = https://PROJECT.supabase.co/functions/v1/reminders
-- budget_cron_secret = случайная длинная строка, равная CRON_SECRET функции
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('family-budget-reminders','0 4 * * *',$$
 select net.http_post(
  url:=(select decrypted_secret from vault.decrypted_secrets where name='budget_functions_url'),
  headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='budget_cron_secret')),
  body:='{}'::jsonb
 );
$$);
