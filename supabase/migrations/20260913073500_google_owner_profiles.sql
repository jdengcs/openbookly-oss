-- Permanent business details are independently supplied by owners for Google
-- identifiers. Google responses must never become stored business snapshots.
alter table public.businesses alter column latitude drop not null;
alter table public.businesses alter column longitude drop not null;
alter table public.businesses add constraint businesses_coordinate_pair check ((latitude is null) = (longitude is null));
alter table public.businesses drop constraint businesses_place_id_check;
alter table public.businesses add constraint businesses_place_id_check check (length(place_id) between 1 and 262);
alter table public.businesses add column profile_source text not null default 'openstreetmap'
  check (profile_source in ('openstreetmap', 'owner'));
alter table public.businesses add constraint businesses_google_owner_profile
  check (place_id not like 'google:%' or profile_source = 'owner');
alter table public.place_cache add constraint place_cache_no_google_content check (place_id not like 'google:%');

-- Maps service-specific terms allow temporary latitude/longitude caching. This
-- separate table stores no other Google content, expires after 28 days, and is
-- never a source of model input or permanent business-profile coordinates.
create table public.google_place_locations (
  place_id text primary key check (place_id ~ '^google:[A-Za-z0-9_-]{1,255}$'),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  expires_at timestamptz not null check (expires_at <= now() + interval '28 days')
);
create index google_place_locations_expires_at_idx on public.google_place_locations(expires_at);
alter table public.google_place_locations enable row level security;
revoke all on public.google_place_locations from public, anon, authenticated;
grant select, insert, update, delete on public.google_place_locations to service_role;

create function public.cleanup_google_place_locations(p_batch_size integer default 10000)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare deleted_count bigint;
begin
  if p_batch_size is null or p_batch_size not between 1 and 10000 then
    raise exception 'Maintenance batch size must be between 1 and 10000' using errcode = '22023';
  end if;
  with expired as (
    select place_id from public.google_place_locations where expires_at <= now()
    order by expires_at, place_id limit p_batch_size for update skip locked
  )
  delete from public.google_place_locations target using expired
  where target.place_id = expired.place_id and target.expires_at <= now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
revoke all on function public.cleanup_google_place_locations(integer) from public, anon, authenticated;
grant execute on function public.cleanup_google_place_locations(integer) to service_role;

-- The extra two-day margin and hourly bounded cleanup keep coordinates below
-- Google's 30-day maximum even if a scheduled run is delayed. Provider detail
-- quotas cap normal writes at 150/day, far below this job's 10,000/hour capacity.
do $setup$
begin
  if not exists(select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is unavailable in this runtime; location cleanup scheduling is skipped.';
    return;
  end if;
  if not exists(select 1 from pg_extension where extname = 'pg_cron') then
    create extension pg_cron with schema pg_catalog;
  end if;
  perform cron.schedule('openbookly-google-location-maintenance', '40 * * * *', $job$
    select public.cleanup_google_place_locations(10000);
    with old_runs as (
      select runid from cron.job_run_details
      where jobid in (select jobid from cron.job where jobname = 'openbookly-google-location-maintenance' and username = current_user)
        and end_time < now() - interval '30 days'
      order by end_time limit 1000
    )
    delete from cron.job_run_details target using old_runs where target.runid = old_runs.runid;
  $job$);
end;
$setup$;
