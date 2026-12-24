-- All assertions run in a disposable transaction; no fake public visitor seed.
begin;
do $$
declare t text; f oid;
begin
  foreach t in array array['community_totals','community_visitors','community_presence'] loop
    if not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass) then raise exception 'Community RLS missing'; end if;
    if has_table_privilege('anon','public.'||t,'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated','public.'||t,'SELECT,INSERT,UPDATE,DELETE') then raise exception 'Community table exposed directly'; end if;
  end loop;
  if has_table_privilege('service_role','public.community_visitors','DELETE,UPDATE') then raise exception 'Application can erase permanent dedupe'; end if;
  if has_table_privilege('service_role','public.community_totals','DELETE,INSERT') then raise exception 'Application can replace shared totals'; end if;
  for f in select oid from pg_proc where pronamespace='public'::regnamespace and proname in ('guard_community_totals','community_snapshot','record_community_presence','cleanup_community_presence') loop
    if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE') or (select prosecdef from pg_proc where oid=f) then raise exception 'Community RPC access exposed'; end if;
    if not has_function_privilege('service_role',f,'EXECUTE') then raise exception 'Community service function unavailable'; end if;
  end loop;
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='community_visitors')<>array['visitor_hash','accepted_at'] then raise exception 'Unexpected personal data in visitor dedupe'; end if;
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='community_presence')<>array['visitor_hash','last_seen_at'] then raise exception 'Unexpected personal data in presence'; end if;
end;
$$;
set local role anon;
do $$ begin
  begin perform public.community_snapshot(); raise exception 'Public snapshot RPC direct access accepted'; exception when insufficient_privilege then null; end;
  begin perform public.record_community_presence(repeat('a',64),repeat('b',64)); raise exception 'Public enrollment RPC accepted'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.community_visitors; raise exception 'Public visitor hash read accepted'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role authenticated;
do $$ begin
  begin perform count(*) from public.community_presence; raise exception 'Account can read visitor identities'; exception when insufficient_privilege then null; end;
  begin perform public.cleanup_community_presence(); raise exception 'Account can alter presence'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role service_role;
do $$
declare initial bigint; result jsonb; first_seen timestamptz; started timestamptz; n integer; removed bigint;
  visitor text:=repeat('a',64); network text:=repeat('b',64); next_network text:=repeat('c',64); global_network text:=repeat('d',64);
begin
  initial:=(public.community_snapshot()->>'uniqueVisitors')::bigint;
  started:=(public.community_snapshot()->>'startedAt')::timestamptz;
  -- Counters and test identities are restored by the enclosing rollback.
  delete from public.rate_limits where key like 'community-%';
  result:=public.record_community_presence(visitor,network);
  if result->>'status'<>'accepted' or (result->'snapshot'->>'uniqueVisitors')::bigint<>initial+1 or (result->'snapshot'->>'hereNow')::bigint<1 then raise exception 'First browser not atomically counted'; end if;
  first_seen:=(select last_seen_at from public.community_presence where visitor_hash=visitor);
  for n in 1..20 loop perform public.record_community_presence(visitor,network); end loop;
  if (public.community_snapshot()->>'uniqueVisitors')::bigint<>initial+1 then raise exception 'Repeat or replay counted again'; end if;
  if (select count from public.rate_limits where key='community-enroll-hour:'||network)<>1 then raise exception 'Existing browser consumes enrollment allowance'; end if;
  if (select last_seen_at from public.community_presence where visitor_hash=visitor)<>first_seen then raise exception 'Heartbeat wrote more often than once/minute'; end if;
  -- Change IPs, repeat POST, and resume a long idle browser: same identity.
  perform public.record_community_presence(visitor,next_network);
  if (public.community_snapshot()->>'uniqueVisitors')::bigint<>initial+1 then raise exception 'Network change recounted browser'; end if;
  update public.community_presence set last_seen_at=now()-interval '5 minutes' where visitor_hash=visitor;
  if exists(select 1 from public.community_presence where visitor_hash=visitor and last_seen_at>now()-interval '5 minutes') then raise exception 'Presence cutoff incorrect'; end if;
  result:=public.community_snapshot();
  if (result->>'hereNow')::bigint<>(select count(*) from public.community_presence where last_seen_at>now()-interval '5 minutes') then raise exception 'Snapshot includes stale presence'; end if;
  update public.community_presence set last_seen_at=now()-interval '11 minutes' where visitor_hash=visitor;
  removed:=public.cleanup_community_presence(1);
  if removed<>1 or exists(select 1 from public.community_presence where visitor_hash=visitor) then raise exception 'Expired presence not removed'; end if;
  if not exists(select 1 from public.community_visitors where visitor_hash=visitor) then raise exception 'Cleanup erased lifetime dedupe'; end if;
  perform public.record_community_presence(visitor,network);
  if (public.community_snapshot()->>'uniqueVisitors')::bigint<>initial+1 then raise exception 'Returning browser recounted after cleanup'; end if;
  -- Exactly ten enrollments per network/hour; a rejected attempt inserts none.
  for n in 2..10 loop perform public.record_community_presence(lpad(to_hex(n),64,'0'),network); end loop;
  result:=public.record_community_presence(repeat('e',64),network);
  if result->>'status'<>'limited' or exists(select 1 from public.community_visitors where visitor_hash=repeat('e',64)) then raise exception 'Network enrollment bound failed'; end if;
  if (public.community_snapshot()->>'uniqueVisitors')::bigint<>initial+10 then raise exception 'Rejected enrollment incremented total'; end if;
  insert into public.rate_limits(key,window_start,count) values('community-enroll-day:'||next_network,now(),50) on conflict(key) do update set count=50,window_start=now();
  result:=public.record_community_presence(repeat('f',64),next_network);
  if result->>'status'<>'limited' then raise exception 'Network daily enrollment bound failed'; end if;
  update public.rate_limits set count=2000 where key='community-enroll-global-day';
  result:=public.record_community_presence(repeat('1',64),global_network);
  if result->>'status'<>'limited' then raise exception 'Global enrollment bound failed'; end if;
  result:=public.record_community_presence(visitor,global_network);
  if result->>'status'<>'accepted' or (result->'snapshot'->>'uniqueVisitors')::bigint<>initial+10 then raise exception 'Global enrollment cap blocked returning visitor or recounted it'; end if;
  begin update public.community_totals set unique_visitors=unique_visitors-1; raise exception 'Counter decrease accepted'; exception when invalid_parameter_value then null; end;
  begin update public.community_totals set started_at=now()+interval '1 day'; raise exception 'Start date changed'; exception when invalid_parameter_value then null; end;
  begin delete from public.community_visitors where visitor_hash=visitor; raise exception 'Dedupe delete accepted'; exception when insufficient_privilege then null; end;
  begin perform public.record_community_presence('not-a-hash',network); raise exception 'Malformed hash accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.cleanup_community_presence(10001); raise exception 'Unbounded cleanup accepted'; exception when invalid_parameter_value then null; end;
  if (public.community_snapshot()->>'startedAt')::timestamptz<>started then raise exception 'Milestone start moved'; end if;
end;
$$;
reset role;
rollback;
