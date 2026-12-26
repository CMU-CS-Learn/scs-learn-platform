-- The tutor tables were created without explicit grants, and Supabase no longer
-- grants API roles access to new public tables by default. Only the server
-- (service role) uses them; browsers get no access. Safe where the grants
-- already exist. lesson_embeddings is included because add_ai_tutor recreates it.
revoke all on table public.tutor_courses, public.tutor_usage, public.tutor_sources,
  public.tutor_sync_state, public.lesson_embeddings from anon, authenticated;
grant all on table public.tutor_courses, public.tutor_usage, public.tutor_sources,
  public.tutor_sync_state, public.lesson_embeddings to service_role;

revoke execute on function public.match_tutor_chunks(extensions.halfvec, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.match_tutor_chunks(extensions.halfvec, uuid, integer) to service_role;
