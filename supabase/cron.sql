-- ════════════════════════════════════════════════════════════════════
--  TALK blog emails: the daily sending job
--  Run in Supabase → SQL Editor AFTER setup.sql and after deploying the
--  Edge Functions. Replace PASTE-YOUR-CRON-SECRET with the same random
--  value you saved as the CRON_SECRET Edge Function secret.
--
--  The job runs every hour, on the hour. The Edge Function only sends
--  when the hour matches "send hour" (Africa/Lagos) from the admin page,
--  so changing the send hour there needs no change here.
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- keep the secret in Supabase Vault (encrypted), not in the job text
select vault.create_secret('PASTE-YOUR-CRON-SECRET', 'blog_cron_secret', 'Secret for the send-daily-batch job')
where not exists (select 1 from vault.secrets where name = 'blog_cron_secret');

-- (re)create the job
select cron.unschedule(jobid) from cron.job where jobname = 'talk-blog-daily-batch';
select cron.schedule(
  'talk-blog-daily-batch',
  '0 * * * *',
  $job$
  select net.http_post(
    url := 'https://isnbvvfvwmfdtgcguihj.supabase.co/functions/v1/send-daily-batch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'blog_cron_secret')
    ),
    body := '{"mode":"scheduled"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ── Check it ran (after the next full hour) ───────────────────────────
-- select jobid, status, return_message, start_time
--   from cron.job_run_details order by start_time desc limit 10;
-- select id, status_code, content::text, created
--   from net._http_response order by created desc limit 10;
