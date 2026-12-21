-- Undo 0006_token_grants.sql. Only run after the admin code that uses token_grants has been rolled back.
-- Dropping the table discards the record of past admin token grants (the Supabase audit_logs entries stay).
drop table if exists public.token_grants;
