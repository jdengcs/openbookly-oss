-- PGlite and generic PostgreSQL test runtimes may not ship pg_cron. The data
-- cleanup function remains testable there; hosted Supabase installs this job.
do $setup$
begin
  if not exists(select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is unavailable in this runtime; daily cleanup scheduling is skipped.';
    return;
  end if;
  create extension if not exists pg_cron with schema pg_catalog;
  grant usage on schema cron to postgres;
  grant all privileges on all tables in schema cron to postgres;
  perform cron.schedule('openbookly-daily-maintenance', '20 3 * * *', $job$
    select public.cleanup_application_metadata(10000);
    with old_runs as (
      select runid from cron.job_run_details
      where jobid in (select jobid from cron.job where jobname = 'openbookly-daily-maintenance' and username = current_user)
        and end_time < now() - interval '30 days'
      order by end_time limit 1000
    )
    delete from cron.job_run_details target using old_runs where target.runid = old_runs.runid;
  $job$);
end;
$setup$;
