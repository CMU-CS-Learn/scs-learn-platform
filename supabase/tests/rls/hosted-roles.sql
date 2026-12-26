-- Loads supabase-stub.sql as hosted Supabase lays it out: postgres is not a
-- superuser, so migrations must not need one. run.sh loads this as
-- supabase_admin, the cluster's superuser.
create role postgres login createdb createrole replication bypassrls;
alter database postgres owner to postgres;

\ir supabase-stub.sql

grant anon, authenticated, service_role to postgres with admin option;
grant usage on schema auth to postgres;
grant all on auth.users to postgres with grant option;
grant all on schema extensions to postgres;

-- Hosted postgres may write buckets and manage policies on storage.objects
-- without owning them. Membership in the owner role stands in for that here.
create role supabase_storage_admin nologin;
alter schema storage owner to supabase_storage_admin;
alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
grant supabase_storage_admin to postgres;

-- Hosted Supabase lets postgres install this one; plain Postgres does not.
create extension vector with schema extensions;
