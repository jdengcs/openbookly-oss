-- Aggregate counters only: no visitors, sessions, raw events, locations or text.
create table public.website_event_daily (
  day date not null,
  event text not null check (event in (
    'page_view_map','page_view_dashboard','page_view_sign_in',
    'search_submit','category_select','search_area','location_request',
    'business_card_open','chat_open','chat_start','directions_click','business_website_click',
    'claim_start','claim_complete','knowledge_upload','knowledge_delete',
    'billing_checkout_start','billing_portal_open'
  )),
  count bigint not null check (count > 0),
  primary key(day,event)
);
alter table public.website_event_daily enable row level security;
revoke all on public.website_event_daily from public, anon, authenticated;
grant select, insert, update, delete on public.website_event_daily to service_role;

create function public.record_website_event(p_event text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  -- The table constraint rejects unknown names; the server fixes both day and
  -- increment, so callers cannot supply raw data, historical dates, or counts.
  insert into public.website_event_daily(day,event,count)
  values ((now() at time zone 'UTC')::date,p_event,1)
  on conflict(day,event) do update set count = public.website_event_daily.count + 1;
end;
$$;

create function public.cleanup_website_analytics(p_batch_size integer default 10000)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare removed bigint;
begin
  if p_batch_size is null or p_batch_size not between 1 and 10000 then
    raise exception 'Maintenance batch size must be between 1 and 10000' using errcode = '22023';
  end if;
  with expired as (
    select day,event from public.website_event_daily
    where day < (now() at time zone 'UTC')::date - 364
    order by day,event limit p_batch_size for update skip locked
  )
  delete from public.website_event_daily target using expired
  where target.day = expired.day and target.event = expired.event
    and target.day < (now() at time zone 'UTC')::date - 364;
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.record_website_event(text), public.cleanup_website_analytics(integer) from public, anon, authenticated;
grant execute on function public.record_website_event(text), public.cleanup_website_analytics(integer) to service_role;

-- Independent bounded job; existing billing, budgets, and cleanup stay intact.
do $setup$
begin
  if not exists(select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron unavailable; website analytics scheduling skipped in this runtime.';
    return;
  end if;
  -- Avoid firing hosted Supabase extension hooks for an already-installed
  -- extension; the temporary CLI login role cannot revoke dependent grants.
  if not exists(select 1 from pg_extension where extname = 'pg_cron') then
    create extension pg_cron with schema pg_catalog;
  end if;
  perform cron.schedule('openbookly-website-analytics-maintenance', '35 3 * * *', $job$
    select public.cleanup_website_analytics(10000);
    with old_runs as (
      select runid from cron.job_run_details
      where jobid in (select jobid from cron.job where jobname = 'openbookly-website-analytics-maintenance' and username = current_user)
        and end_time < now() - interval '30 days'
      order by end_time limit 1000
    )
    delete from cron.job_run_details target using old_runs where target.runid = old_runs.runid;
  $job$);
end;
$setup$;
