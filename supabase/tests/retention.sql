-- Fully transactional retention checks. Never alter live user rows or budgets.
begin;
do $$
begin
  if has_function_privilege('anon','public.cleanup_application_metadata(integer)','EXECUTE')
    or has_function_privilege('authenticated','public.cleanup_application_metadata(integer)','EXECUTE') then
    raise exception 'Public cleanup execution leaked';
  end if;
  if not has_function_privilege('service_role','public.cleanup_application_metadata(integer)','EXECUTE') then
    raise exception 'Service cleanup access missing';
  end if;
end;
$$;
set local role service_role;
insert into public.businesses(id,place_id,owner_id,owner_email,name,address,latitude,longitude,category,contact_name,created_at)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','retention-business','retention-owner','retention@example.invalid','Retention test','Test',0,0,'test','Owner',now()-interval '200 days');
insert into public.knowledge_documents(id,business_id,title,content,created_at)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Retained knowledge','Business knowledge must survive maintenance.',now()-interval '200 days');
insert into public.rate_limits(key,window_start,count) values
  ('retention-old-a',now()-interval '4 days',1),('retention-old-b',now()-interval '3 days',1),
  ('retention-boundary',now()-interval '2 days',1),('retention-current',now(),1);
insert into public.place_cache(place_id,data,updated_at) values
  ('retention-old-a','{}',now()-interval '9 days'),('retention-old-b','{}',now()-interval '8 days'),
  ('retention-boundary','{}',now()-interval '7 days'),('retention-current','{}',now());
insert into public.ai_requests(id,budget_keys,reserved_microdollars,model,created_at,completed_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',array['retention-budget'],100,'retention-test',now()-interval '100 days',now()-interval '100 days'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',array['retention-budget'],100,'retention-test',now()-interval '99 days',now()-interval '99 days'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',array['retention-budget'],100,'retention-test',now()-interval '100 days',now()-interval '90 days'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',array['retention-budget'],100,'retention-test',now()-interval '100 days',null);
insert into public.ai_budgets(key,used_microdollars) values ('retention-budget',400);
insert into public.stripe_events(id,event_type,processed_at) values ('evt_retention_preserved','retention-test',now()-interval '200 days');
insert into public.operation_locks(key,token,expires_at) values
  ('retention-old-a',gen_random_uuid(),now()-interval '3 days'),('retention-old-b',gen_random_uuid(),now()-interval '2 days'),
  ('retention-boundary',gen_random_uuid(),now()-interval '1 day'),('retention-current',gen_random_uuid(),now()+interval '90 seconds');

do $$
declare counts record;
begin
  select * into counts from public.cleanup_application_metadata(1);
  if counts.rate_limits_deleted <> 1 or counts.place_cache_deleted <> 1 or counts.ai_requests_deleted <> 1 or counts.operation_locks_deleted <> 1 then
    raise exception 'Maintenance did not respect batch limit';
  end if;
  if not exists(select 1 from public.rate_limits where key='retention-old-b') then raise exception 'Rate batch deleted too much'; end if;
  if not exists(select 1 from public.place_cache where place_id='retention-old-b') then raise exception 'Cache batch deleted too much'; end if;
  select * into counts from public.cleanup_application_metadata(10000);
  if not exists(select 1 from public.rate_limits where key='retention-boundary') or not exists(select 1 from public.rate_limits where key='retention-current') then raise exception 'Active rate limits removed'; end if;
  if not exists(select 1 from public.place_cache where place_id='retention-boundary') or not exists(select 1 from public.place_cache where place_id='retention-current') then raise exception 'Current cache removed'; end if;
  if not exists(select 1 from public.ai_requests where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3') then raise exception 'AI cutoff boundary removed'; end if;
  if not exists(select 1 from public.ai_requests where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4' and completed_at is null) then raise exception 'Pending reservation removed'; end if;
  if not exists(select 1 from public.ai_budgets where key='retention-budget' and used_microdollars=400) then raise exception 'Budget changed'; end if;
  if not exists(select 1 from public.stripe_events where id='evt_retention_preserved') then raise exception 'Payment idempotency removed'; end if;
  if not exists(select 1 from public.businesses where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') then raise exception 'Business removed'; end if;
  if not exists(select 1 from public.knowledge_documents where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc') then raise exception 'Knowledge removed'; end if;
  if not exists(select 1 from public.operation_locks where key='retention-boundary') or not exists(select 1 from public.operation_locks where key='retention-current') then raise exception 'Active or boundary lease removed'; end if;
  begin
    perform public.cleanup_application_metadata(10001);
    raise exception 'Unbounded maintenance accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
reset role;
rollback;
