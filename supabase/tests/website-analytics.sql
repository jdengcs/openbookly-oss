-- Disposable transaction: aggregate boundaries, privileges, and retention.
begin;
do $$
declare function_oid oid;
begin
  if has_table_privilege('anon','public.website_event_daily','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.website_event_daily','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Website aggregate client access leaked';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.website_event_daily'::regclass) then raise exception 'Website aggregate RLS missing'; end if;
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='website_event_daily') <> array['day','event','count'] then
    raise exception 'Website aggregates contain unexpected identity/raw-data fields';
  end if;
  for function_oid in select oid from pg_proc where pronamespace='public'::regnamespace and proname in ('record_website_event','cleanup_website_analytics') loop
    if has_function_privilege('anon',function_oid,'EXECUTE') or has_function_privilege('authenticated',function_oid,'EXECUTE') then raise exception 'Website RPC client access leaked'; end if;
    if not has_function_privilege('service_role',function_oid,'EXECUTE') then raise exception 'Website RPC service access missing'; end if;
    if (select prosecdef from pg_proc where oid=function_oid) then raise exception 'Website RPC must be security invoker'; end if;
  end loop;
end;
$$;

set local role anon;
do $$
begin
  begin
    perform public.record_website_event('chat_start');
    raise exception 'Anonymous direct event execution accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.website_event_daily;
    raise exception 'Anonymous direct aggregate read accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
set local role service_role;
set local timezone = 'Pacific/Kiritimati';
do $$
declare n integer; cutoff date := (now() at time zone 'UTC')::date - 364; removed bigint;
begin
  for n in 1..200 loop perform public.record_website_event('chat_start'); end loop;
  perform public.record_website_event('search_submit');
  if (select count from public.website_event_daily where event='chat_start' and day=(now() at time zone 'UTC')::date) <> 200 then raise exception 'Atomic event increment or UTC day incorrect'; end if;
  if (select count(*) from public.website_event_daily where event='chat_start') <> 1 then raise exception 'Events were stored individually'; end if;
  begin
    perform public.record_website_event('private search text');
    raise exception 'Arbitrary event accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.record_website_event(null);
    raise exception 'Null event accepted';
  exception when not_null_violation then null;
  end;
  insert into public.website_event_daily(day,event,count) values
    (cutoff-2,'page_view_map',3),(cutoff-1,'page_view_map',4),(cutoff,'page_view_map',5);
  removed := public.cleanup_website_analytics(1);
  if removed <> 1 or not exists(select 1 from public.website_event_daily where day=cutoff-1) then raise exception 'Analytics cleanup exceeded batch'; end if;
  removed := public.cleanup_website_analytics(10000);
  if removed <> 1 then raise exception 'Analytics cleanup missed expired day'; end if;
  if not exists(select 1 from public.website_event_daily where day=cutoff and count=5) then raise exception '365-day boundary deleted'; end if;
  if not exists(select 1 from public.website_event_daily where event='chat_start' and count=200) then raise exception 'Current counts deleted'; end if;
  begin
    perform public.cleanup_website_analytics(10001);
    raise exception 'Unbounded analytics cleanup accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
reset role;
rollback;
