-- Reliable scheduler: Supabase pg_cron calls the app tick endpoint every minute (about every 2 min effective).
-- The key is generated inside Postgres and never leaves the server side (app reads it with the service role).

create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists public.gl_settings (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.gl_settings enable row level security;
revoke all on public.gl_settings from anon, authenticated;
grant select, insert, update, delete on public.gl_settings to service_role;

insert into public.gl_settings (name, value)
values ('tick_key', encode(gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;

select cron.unschedule(jobid) from cron.job where jobname = 'glowleaf-tick';
select cron.schedule(
  'glowleaf-tick',
  '* * * * *', -- every minute: pg_net's reused HTTP/2 connection to Vercel fails every other call, so this yields a run about every 2 min
  $job$
  select net.http_post(
    url := 'https://glowleaf-creator-agent.vercel.app/api/jobs/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from public.gl_settings where name = 'tick_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $job$
);
