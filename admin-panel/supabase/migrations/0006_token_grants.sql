-- Idempotency + history for admin token grants (Admin Panel > Users > "Give tokens").
--
-- Additive only: one new table in the ADMIN PANEL's own database. Nothing in the Android app's MongoDB changes.
-- request_id is the idempotency key: the same request_id can never add tokens twice.
--   pending = the bridge call was started but we do not know whether it finished (crash / timeout): do NOT blind-retry, check the balance
--   done    = tokens added, balance_after recorded
--   failed  = the bridge answered that nothing was added (for example the device does not exist)
-- Safe to run more than once. Rollback: supabase/rollback/0006_token_grants_down.sql

create table if not exists public.token_grants (
  request_id    uuid primary key,
  device_id     text not null check (device_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  amount        integer not null check (amount > 0 and amount <= 100000),
  reason        text not null,
  actor_id      uuid,
  actor_email   text,
  status        text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  balance_after integer,
  error         text,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);
create index if not exists token_grants_device_idx on public.token_grants (device_id, created_at desc);

-- Same access model as audit_logs: only the server (service_role) touches it.
alter table public.token_grants enable row level security;
grant all on public.token_grants to service_role;
