-- Schedules the Drive transcript sync: every 10 minutes Supabase Cron calls
-- POST /api/tutor/sync on the deployed app with the shared secret.
--
-- NOT applied automatically. Apply by hand only after:
--   1. the tutor sync code is deployed (on main, live on Vercel),
--   2. Vercel has GOOGLE_SERVICE_ACCOUNT_KEY, TUTOR_RENDERS_FOLDER_ID,
--      TUTOR_SYNC_SECRET, OPENAI_API_KEY and SUPABASE_SERVICE_ROLE_KEY,
--   3. add-tutor-sync.sql has been applied (it has, 2026-12-20).
--
-- Never commit the real secret. Run step A once in the SQL editor with the
-- real value of TUTOR_SYNC_SECRET (the same value set in Vercel); the rest of
-- this file reads it from Vault.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Step A (run separately, with the real secret, not saved anywhere):
--   select vault.create_secret('<TUTOR_SYNC_SECRET value>', 'tutor_sync_secret');
-- To rotate it later:
--   select vault.update_secret(id, '<new value>') from vault.secrets where name = 'tutor_sync_secret';

-- Re-running replaces the job of the same name.
select cron.schedule(
  'tutor-sync',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := 'https://scs-learn-platform.vercel.app/api/tutor/sync',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'tutor_sync_secret'),
      'Content-Type',
      'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);

-- Check:   select * from cron.job where jobname = 'tutor-sync';
--          select * from cron.job_run_details order by start_time desc limit 5;
--          select status_code, created from net._http_response order by created desc limit 5;
-- Pause:   select cron.unschedule('tutor-sync');
