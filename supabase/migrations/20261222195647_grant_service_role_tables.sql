-- Supabase no longer grants API roles access to new public tables by default
-- (enforced on existing projects since 2026-10-30), and these two tables were
-- added after the baseline without explicit grants. The server reads and
-- writes them with the service role; browsers have no access either way (RLS
-- on, no policies). Safe where the grants already exist.
grant all on table public.contact_messages, public.lesson_embeddings to service_role;
