-- A separate anonymous-browser counter. No account/chat joins or fake seeds.
create table public.community_totals (
  singleton boolean primary key default true check (singleton),
  unique_visitors bigint not null default 0 check (unique_visitors >= 0),
  started_at timestamptz not null default now()
);
insert into public.community_totals(singleton) values (true);
create table public.community_visitors (
  visitor_hash text primary key check (visitor_hash ~ '^[a-f0-9]{64}$'),
  accepted_at timestamptz not null default now()
);
create table public.community_presence (
  visitor_hash text primary key references public.community_visitors(visitor_hash),
  last_seen_at timestamptz not null default now()
);
create index community_presence_seen_idx on public.community_presence(last_seen_at);
alter table public.community_totals enable row level security;
alter table public.community_visitors enable row level security;
alter table public.community_presence enable row level security;
revoke all on public.community_totals,public.community_visitors,public.community_presence from public,anon,authenticated,service_role;
grant select,update on public.community_totals to service_role;
-- Dedupe hashes are permanent: application cleanup cannot erase and recount them.
grant select,insert on public.community_visitors to service_role;
grant select,insert,update,delete on public.community_presence to service_role;

create function public.guard_community_totals() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.unique_visitors<old.unique_visitors or new.started_at<>old.started_at or new.singleton<>old.singleton then
    raise exception 'Community totals are monotonic' using errcode='22023';
  end if;
  return new;
end;
$$;
create trigger community_totals_monotonic before update on public.community_totals for each row execute function public.guard_community_totals();

create function public.community_snapshot() returns jsonb language sql security invoker set search_path='' as $$
  select jsonb_build_object('uniqueVisitors',unique_visitors,'hereNow',
    (select count(*) from public.community_presence where last_seen_at>now()-interval '5 minutes'),
    'goal',10000,'startedAt',started_at,'asOf',now())
  from public.community_totals where singleton=true;
$$;

-- Server verifies the signed cookie and its ten-second age before this RPC.
-- New enrollment is serialized under the singleton lock, then checked again.
-- Existing identities avoid that lock and never consume enrollment allowance.
create function public.record_community_presence(p_visitor_hash text,p_network_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  if p_visitor_hash is null or p_network_hash is null or p_visitor_hash!~'^[a-f0-9]{64}$' or p_network_hash!~'^[a-f0-9]{64}$' then
    raise exception 'Invalid community identity' using errcode='22023';
  end if;
  if not exists(select 1 from public.community_visitors where visitor_hash=p_visitor_hash) then
    perform 1 from public.community_totals where singleton=true for update;
    if not found then raise exception 'Community counter unavailable' using errcode='P0002'; end if;
    if not exists(select 1 from public.community_visitors where visitor_hash=p_visitor_hash) then
      if not public.consume_rate_limit('community-enroll-hour:'||p_network_hash,10,3600)
        or not public.consume_rate_limit('community-enroll-day:'||p_network_hash,50,86400)
        or not public.consume_rate_limit('community-enroll-global-day',2000,86400) then
        return '{"status":"limited"}'::jsonb;
      end if;
      insert into public.community_visitors(visitor_hash) values (p_visitor_hash);
      update public.community_totals set unique_visitors=unique_visitors+1 where singleton=true;
    end if;
  end if;
  insert into public.community_presence(visitor_hash,last_seen_at) values(p_visitor_hash,now())
    on conflict(visitor_hash) do update set last_seen_at=excluded.last_seen_at
      where public.community_presence.last_seen_at<=now()-interval '1 minute';
  return jsonb_build_object('status','accepted','snapshot',public.community_snapshot());
end;
$$;

create function public.cleanup_community_presence(p_batch_size integer default 10000) returns bigint
language plpgsql security invoker set search_path='' as $$
declare removed bigint;
begin
  if p_batch_size is null or p_batch_size not between 1 and 10000 then raise exception 'Invalid cleanup batch' using errcode='22023'; end if;
  with expired as (
    select visitor_hash from public.community_presence where last_seen_at<=now()-interval '10 minutes'
      order by last_seen_at,visitor_hash limit p_batch_size for update skip locked
  ) delete from public.community_presence p using expired e where p.visitor_hash=e.visitor_hash and p.last_seen_at<=now()-interval '10 minutes';
  get diagnostics removed=row_count;
  return removed;
end;
$$;
revoke all on function public.guard_community_totals(),public.community_snapshot(),public.record_community_presence(text,text),public.cleanup_community_presence(integer) from public,anon,authenticated;
grant execute on function public.guard_community_totals(),public.community_snapshot(),public.record_community_presence(text,text),public.cleanup_community_presence(integer) to service_role;

do $setup$
begin
  if not exists(select 1 from pg_available_extensions where name='pg_cron') then return; end if;
  if not exists(select 1 from pg_extension where extname='pg_cron') then create extension pg_cron with schema pg_catalog; end if;
  perform cron.schedule('openbookly-community-maintenance','12 * * * *',$job$
    select public.cleanup_community_presence(10000);
    delete from cron.job_run_details where runid in (
      select runid from cron.job_run_details where jobid in (select jobid from cron.job where jobname='openbookly-community-maintenance' and username=current_user)
        and end_time<now()-interval '30 days' order by end_time limit 1000
    );
  $job$);
end;
$setup$;
