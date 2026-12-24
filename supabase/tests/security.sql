-- Execute as postgres against a migrated disposable database. Everything rolls
-- back, including synthetic businesses. No provider calls or real users.
begin;

-- Future migration objects must start private without per-object REVOKE. Test
-- as the actual application migration owner, not a role inheriting postgres.
set local role postgres;
create table public.security_default_table_probe(id integer);
alter table public.security_default_table_probe enable row level security;
create sequence public.security_default_sequence_probe;
create view public.security_default_view_probe with (security_invoker=true)
  as select id from public.security_default_table_probe;
create function public.security_default_function_probe() returns integer
  language sql security invoker set search_path='' as 'select 1';

do $$
declare privilege text;
begin
  foreach privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
    if not has_table_privilege('service_role','public.security_default_table_probe',privilege) then
      raise exception 'Server table default privilege lost: %',privilege;
    end if;
  end loop;
  foreach privilege in array array['SELECT','UPDATE','USAGE'] loop
    if not has_sequence_privilege('service_role','public.security_default_sequence_probe',privilege) then
      raise exception 'Server sequence default privilege lost: %',privilege;
    end if;
  end loop;
  if not has_function_privilege('service_role','public.security_default_function_probe()','EXECUTE') then
    raise exception 'Server function default privilege lost';
  end if;
end;
$$;

-- Discover the whole application schema: a fixed list silently misses new
-- tables and RPC overloads. These checks also cover grants at column level,
-- inherited PUBLIC privileges, and RLS-bypassing TRUNCATE permissions.
do $$
declare relation record; routine record; client_role text;
begin
  for relation in select oid,relname,relkind,relrowsecurity,reloptions
    from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p','v','m','S') loop
    if relation.relkind='S' then
      foreach client_role in array array['anon','authenticated'] loop
        if has_sequence_privilege(client_role,relation.oid,'SELECT,UPDATE,USAGE') then
          raise exception 'Client sequence access leaked: % to %',relation.relname,client_role;
        end if;
      end loop;
      continue;
    end if;
    foreach client_role in array array['anon','authenticated'] loop
      if has_table_privilege(client_role,relation.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(client_role,relation.oid,'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'Client relation access leaked: % to %',relation.relname,client_role;
      end if;
    end loop;
    if relation.relkind in ('r','p') and not relation.relrowsecurity then
      raise exception 'RLS missing: %',relation.relname;
    end if;
    if relation.relkind='v' and not coalesce('security_invoker=true'=any(relation.reloptions),false) then
      raise exception 'View must use security_invoker: %',relation.relname;
    end if;
  end loop;
  for routine in select oid,prosecdef,proconfig from pg_proc where pronamespace='public'::regnamespace loop
    foreach client_role in array array['anon','authenticated'] loop
      if has_function_privilege(client_role,routine.oid,'EXECUTE') then
        raise exception 'Client RPC access leaked: % to %',routine.oid::regprocedure,client_role;
      end if;
    end loop;
    if routine.prosecdef then raise exception 'Application RPC must use security invoker: %',routine.oid::regprocedure; end if;
    if not coalesce('search_path=""'=any(routine.proconfig),false) then
      raise exception 'Application RPC must use an empty search_path: %',routine.oid::regprocedure;
    end if;
  end loop;
end;
$$;

set local role service_role;
insert into public.businesses(id,place_id,owner_id,owner_email,name,address,latitude,longitude,category,contact_name,stripe_customer_id)
values ('11111111-1111-4111-8111-111111111111','test:one','owner-one','one@example.invalid','One','Test',0,0,'test','One','cus_test_one'),
('22222222-2222-4222-8222-222222222222','test:two','owner-two','two@example.invalid','Two','Test',0,0,'test','Two','cus_test_two');

do $$
declare document uuid; request_id uuid; value text; n integer; allowed boolean;
begin
  begin
    perform public.add_knowledge_document('11111111-1111-4111-8111-111111111111','owner-two','Leak','Secret','["Secret"]');
    raise exception 'Unauthorized owner was accepted';
  exception when insufficient_privilege then null;
  end;
  document := public.add_knowledge_document('11111111-1111-4111-8111-111111111111','owner-one','Menu','The first business serves tea.','["The first business serves tea."]');
  perform public.add_knowledge_document('22222222-2222-4222-8222-222222222222','owner-two','Private other business','TENANT_TWO_SENTINEL','["TENANT_TWO_SENTINEL"]');
  select string_agg(content, ' ') into value from public.search_business_knowledge('11111111-1111-4111-8111-111111111111', 'TENANT_TWO_SENTINEL; DROP TABLE businesses; --');
  if value like '%TENANT_TWO_SENTINEL%' or value not like '%tea%' then raise exception 'Retrieval did not isolate business'; end if;
  delete from public.knowledge_documents where id = document;
  if exists(select 1 from public.knowledge_chunks where document_id = document) then raise exception 'Knowledge deletion did not cascade'; end if;
  for n in 1..3 loop
    allowed := public.consume_rate_limit('test-security-counter',3,60);
    if not allowed then raise exception 'Rate limit refused permitted request'; end if;
  end loop;
  if public.consume_rate_limit('test-security-counter',3,60) then raise exception 'Rate limit exceeded'; end if;
  update public.rate_limits set window_start = now() - interval '61 seconds' where key='test-security-counter';
  if not public.consume_rate_limit('test-security-counter',3,60) then raise exception 'Rate window did not reset'; end if;
  request_id := public.reserve_ai_budget('11111111-1111-4111-8111-111111111111','test',100,500,150);
  if request_id is null then raise exception 'Budget reserve failed'; end if;
  if public.reserve_ai_budget('11111111-1111-4111-8111-111111111111','test',100,500,150) is not null then raise exception 'Business budget exceeded'; end if;
  perform public.complete_ai_request(request_id,20,1,1,true);
  perform public.complete_ai_request(request_id,20,1,1,true);
  if (select chat_count from public.businesses where id='11111111-1111-4111-8111-111111111111') <> 1 then raise exception 'Duplicate completion inflated analytics'; end if;
  if (select used_microdollars from public.ai_budgets where key like 'business:11111111%') <> 20 then raise exception 'Budget settlement incorrect'; end if;
  if public.reserve_ai_budget('11111111-1111-4111-8111-111111111111','test',100,500,150) is null then raise exception 'Unused budget was not released'; end if;
end;
$$;

do $$
declare applied boolean;
begin
  applied := public.apply_stripe_subscription('evt_test_1','customer.subscription.updated',100,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','active',now()+interval '30 days',false);
  if not applied then raise exception 'Valid subscription update failed'; end if;
  if public.apply_stripe_subscription('evt_test_1','customer.subscription.updated',100,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','active',now()+interval '30 days',false) then raise exception 'Duplicate Stripe event was applied'; end if;
  perform public.apply_stripe_subscription('evt_test_2','customer.subscription.deleted',101,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','canceled',now(),false);
  perform public.apply_stripe_subscription('evt_test_late','customer.subscription.updated',99,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','active',now()+interval '30 days',false);
  if (select subscription_status from public.businesses where id='11111111-1111-4111-8111-111111111111') <> 'canceled' then raise exception 'Late event restored premium'; end if;
  begin
    perform public.apply_stripe_subscription('evt_test_attack','customer.subscription.updated',200,'11111111-1111-4111-8111-111111111111','owner-one','cus_wrong','sub_test_one','active',now()+interval '30 days',false);
    raise exception 'Customer mismatch accepted';
  exception when raise_exception then
    if sqlerrm <> 'Subscription customer mismatch' then raise; end if;
  end;
end;
$$;
reset role;
set local role service_role;
do $$
declare token_one uuid := gen_random_uuid(); token_two uuid := gen_random_uuid(); key_name text := 'stripe:11111111-1111-4111-8111-111111111111';
begin
  if not public.acquire_operation_lock(key_name,token_one,90) then raise exception 'Initial lease failed'; end if;
  if public.acquire_operation_lock(key_name,token_two,90) then raise exception 'Concurrent lease was granted'; end if;
  perform public.release_operation_lock(key_name,token_two);
  if not exists(select 1 from public.operation_locks where key=key_name and token=token_one) then raise exception 'Wrong token released lease'; end if;
  update public.operation_locks set expires_at=now()-interval '1 second' where key=key_name;
  if not public.acquire_operation_lock(key_name,token_two,90) then raise exception 'Expired lease was not recovered'; end if;
  begin
    perform public.apply_stripe_subscription_fenced('evt_expired_worker','customer.subscription.updated',200,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','active',now()+interval '30 days',false,token_one);
    raise exception 'Expired worker changed billing';
  exception when raise_exception then
    if sqlerrm <> 'Billing update lease expired' then raise; end if;
  end;
  perform public.apply_stripe_subscription_fenced('evt_current_worker','customer.subscription.updated',200,'11111111-1111-4111-8111-111111111111','owner-one','cus_test_one','sub_test_one','canceled',now(),false,token_two);
  perform public.release_operation_lock(key_name,token_two);
  if exists(select 1 from public.operation_locks where key=key_name) then raise exception 'Current worker could not release lease'; end if;
end;
$$;
reset role;
rollback;
