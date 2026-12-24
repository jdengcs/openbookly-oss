-- Synthetic records and failure injection are confined to this rollback.
begin;

do $$
declare function_oid oid;
begin
  for function_oid in select oid from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('set_developer_account','set_business_premium_override','grant_new_claim_developer_premium')
  loop
    if has_function_privilege('anon',function_oid,'EXECUTE') or
       has_function_privilege('authenticated',function_oid,'EXECUTE') or
       not has_function_privilege('service_role',function_oid,'EXECUTE') or
       (select prosecdef from pg_proc where oid=function_oid) then
      raise exception 'Automatic developer grants must remain service-only SECURITY INVOKER';
    end if;
  end loop;
end;
$$;

set local role service_role;
do $$
declare developer_key uuid := gen_random_uuid(); actor_key uuid := gen_random_uuid(); outsider_key uuid := gen_random_uuid();
  google_id uuid; osm_id uuid; future_id uuid; inactive_id uuid; invalid_id uuid; outsider_id uuid; legacy_id uuid;
  audit_before bigint; grant_until timestamptz; paid_before jsonb;
begin
  -- Email alone is never an authorization source; ownership must match user ID.
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_existing',developer_key::text,'automatic-developer@example.invalid','QA existing','Owner address','Cafe','Owner','owner') returning id into google_id;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('osm:N:876543210',developer_key::text,'automatic-developer@example.invalid','QA OSM','Owner address','Cafe','Owner','owner') returning id into osm_id;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_outsider',outsider_key::text,'automatic-developer@example.invalid','QA outsider','Owner address','Cafe','Owner','owner') returning id into outsider_id;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('legacy:not-canonical',developer_key::text,'automatic-developer@example.invalid','QA invalid place','Owner address','Cafe','Owner','owner') returning id into invalid_id;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_legacy_owner','historical-owner-not-a-uuid','automatic-developer@example.invalid','QA legacy owner','Owner address','Cafe','Owner','owner') returning id into legacy_id;
  update public.businesses set subscription_status='active',subscription_period_end=now()+interval '90 days',
    stripe_customer_id='cus_qa_auto_preserved',stripe_subscription_id='sub_qa_auto_preserved',stripe_event_created=42 where id=osm_id;
  select jsonb_build_array(subscription_status,subscription_period_end,stripe_customer_id,stripe_subscription_id,stripe_event_created)
    into paid_before from public.businesses where id=osm_id;
  if exists(select 1 from public.business_premium_overrides where business_id in (google_id,osm_id,outsider_id,invalid_id,legacy_id)) then
    raise exception 'Unregistered developer accounts must not receive overrides';
  end if;

  perform public.set_developer_account('automatic-developer@example.invalid',developer_key,true,actor_key);
  if (select count(*) from public.business_premium_overrides where developer_user_id=developer_key and enabled
      and expires_at=now()+interval '30 days' and granted_by=actor_key) <> 2 or
     not (select premium and premium_source='complimentary' from public.business_entitlements where id=google_id) then
    raise exception 'Enabling an account must grant existing canonical owner claims for 30 days';
  end if;
  if exists(select 1 from public.business_premium_overrides where business_id in (outsider_id,invalid_id,legacy_id)) then
    raise exception 'Automatic grants must isolate owners and reject noncanonical claims';
  end if;
  if (select jsonb_build_array(subscription_status,subscription_period_end,stripe_customer_id,stripe_subscription_id,stripe_event_created)
      from public.businesses where id=osm_id) <> paid_before or
     (select premium_source from public.business_entitlements where id=osm_id) <> 'stripe' or
     (select subscription_status from public.business_entitlements where id=google_id) <> 'free' then
    raise exception 'Developer enable must preserve Stripe state and source precedence';
  end if;
  if (select count(*) from public.premium_override_audit where developer_user_id=developer_key and actor_id=actor_key) <> 3 then
    raise exception 'Account enable and each automatic existing claim require separate audit records';
  end if;

  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_future',developer_key::text,'automatic-developer@example.invalid','QA future','Owner address','Cafe','Owner','owner') returning id into future_id;
  if not (select premium and premium_source='complimentary' and complimentary_until=now()+interval '30 days'
      from public.business_entitlements where id=future_id) or
     not exists(select 1 from public.premium_override_audit where business_id=future_id and developer_user_id=developer_key
       and actor_id=actor_key and action='premium_granted' and reason='Automatic 30-day developer Premium for a new owner claim') then
    raise exception 'A new developer claim must atomically receive an audited expiring entitlement';
  end if;

  perform public.set_business_premium_override(google_id,true,now()+interval '90 days','QA longer manual grant',actor_key);
  select expires_at into grant_until from public.business_premium_overrides where business_id=google_id;
  select count(*) into audit_before from public.premium_override_audit where developer_user_id=developer_key and action='premium_granted';
  perform public.set_developer_account('automatic-developer@example.invalid',developer_key,true,actor_key);
  if (select expires_at from public.business_premium_overrides where business_id=google_id) <> grant_until or
     (select count(*) from public.premium_override_audit where developer_user_id=developer_key and action='premium_granted') <> audit_before then
    raise exception 'Explicit enable must preserve longer grants without duplicate equal-duration grants';
  end if;

  perform public.set_business_premium_override(future_id,false,now()+interval '1 day','QA explicit revoke',actor_key);
  update public.businesses set name='QA edited after revoke' where id=future_id;
  perform * from public.business_entitlements where id=future_id;
  if (select premium from public.business_entitlements where id=future_id) or
     (select enabled from public.business_premium_overrides where business_id=future_id) then
    raise exception 'Reads and ordinary edits must not restore revoked Premium';
  end if;
  update public.business_premium_overrides set expires_at=now() where business_id=google_id;
  update public.businesses set description='QA edit after expiry' where id=google_id;
  if (select premium from public.business_entitlements where id=google_id) or
     (select expires_at from public.business_premium_overrides where business_id=google_id) <> now() then
    raise exception 'An expired automatic entitlement must remain expired on reads and edits';
  end if;

  perform public.set_developer_account('automatic-developer@example.invalid',developer_key,false,actor_key);
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_inactive',developer_key::text,'automatic-developer@example.invalid','QA inactive claim','Owner address','Cafe','Owner','owner') returning id into inactive_id;
  if exists(select 1 from public.business_premium_overrides where business_id=inactive_id) or
     (select premium from public.business_entitlements where id=future_id) or
     not (select premium and premium_source='stripe' from public.business_entitlements where id=osm_id) then
    raise exception 'Disabled developers must receive no automatic grants and paid access must survive';
  end if;
  perform public.set_developer_account('automatic-developer@example.invalid',developer_key,true,actor_key);
  if not (select premium from public.business_entitlements where id=inactive_id) or
     not (select premium from public.business_entitlements where id=google_id) or
     not (select premium from public.business_entitlements where id=future_id) then
    raise exception 'An explicit re-enable must grant current valid claims, including expired or revoked ones';
  end if;
  begin
    perform public.set_developer_account('automatic-developer@example.invalid',outsider_key,true,actor_key);
    raise exception 'Expected developer identity mismatch rejection';
  exception when invalid_parameter_value then null;
  end;
  if exists(select 1 from public.business_premium_overrides where business_id=outsider_id) then
    raise exception 'An email identity mismatch must not grant another owner Premium';
  end if;
end;
$$;
reset role;

-- Fail at the last audit write to prove neither a claim nor an account enable
-- can report success while leaving its automatic grant partly saved.
create function public.qa_fail_automatic_premium_audit()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.reason like 'Automatic 30-day developer Premium%' and
     new.developer_user_id::text = current_setting('openbookly.qa_failed_developer',true) then
    raise exception 'QA automatic premium audit failure';
  end if;
  return new;
end;
$$;
create trigger qa_fail_automatic_premium_audit before insert on public.premium_override_audit
  for each row execute function public.qa_fail_automatic_premium_audit();

set local role service_role;
do $$
declare developer_key uuid := gen_random_uuid(); new_developer_key uuid := gen_random_uuid(); actor_key uuid := gen_random_uuid();
  rejected_claim_id uuid := gen_random_uuid(); existing_claim_id uuid; audit_before bigint;
begin
  perform public.set_developer_account('automatic-rollback-claim@example.invalid',developer_key,true,actor_key);
  select count(*) into audit_before from public.premium_override_audit where developer_user_id=developer_key;
  perform set_config('openbookly.qa_failed_developer',developer_key::text,true);
  begin
    insert into public.businesses(id,place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
      values(rejected_claim_id,'google:qa_auto_rolled_back_claim',developer_key::text,'qa@example.invalid','QA rollback','Owner address','Cafe','Owner','owner');
    raise exception 'Expected automatic grant audit failure';
  exception when raise_exception then
    if sqlerrm <> 'QA automatic premium audit failure' then raise; end if;
  end;
  if exists(select 1 from public.businesses where id=rejected_claim_id) or
     exists(select 1 from public.business_premium_overrides where business_id=rejected_claim_id) or
     (select count(*) from public.premium_override_audit where developer_user_id=developer_key) <> audit_before then
    raise exception 'Failed automatic grant must roll back the entire claim and audit';
  end if;

  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_auto_rolled_back_enable',new_developer_key::text,'qa@example.invalid','QA rollback enable','Owner address','Cafe','Owner','owner') returning id into existing_claim_id;
  perform set_config('openbookly.qa_failed_developer',new_developer_key::text,true);
  begin
    perform public.set_developer_account('automatic-rollback-enable@example.invalid',new_developer_key,true,actor_key);
    raise exception 'Expected account enable grant failure';
  exception when raise_exception then
    if sqlerrm <> 'QA automatic premium audit failure' then raise; end if;
  end;
  if exists(select 1 from public.developer_accounts where user_id=new_developer_key) or
     exists(select 1 from public.business_premium_overrides where business_id=existing_claim_id) or
     exists(select 1 from public.premium_override_audit where developer_user_id=new_developer_key) or
     not exists(select 1 from public.businesses where id=existing_claim_id) then
    raise exception 'Failed account enable must roll back membership, all grants, and audit without deleting an existing claim';
  end if;
end;
$$;
reset role;
rollback;
