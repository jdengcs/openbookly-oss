begin;
do $$
declare owner_key uuid := gen_random_uuid(); actor_key uuid := gen_random_uuid(); outsider_key uuid := gen_random_uuid();
  owned_id uuid; other_id uuid; before_audit bigint; entitlement record;
begin
  if has_table_privilege('anon','public.developer_accounts','SELECT') or
     has_table_privilege('authenticated','public.business_premium_overrides','UPDATE') or
     has_table_privilege('anon','public.business_entitlements','SELECT') or
     has_table_privilege('service_role','public.premium_override_audit','DELETE') or
     has_function_privilege('authenticated','public.set_business_premium_override(uuid,boolean,timestamptz,text,uuid)','EXECUTE') then
    raise exception 'Private developer access permissions failed';
  end if;
  perform public.set_developer_account('developer-qa@example.invalid',owner_key,true,actor_key);
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_developer',owner_key::text,'developer-qa@example.invalid','QA independent owner','Owner address','Cafe','Owner','owner') returning id into owned_id;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values('google:qa_outsider',outsider_key::text,'outsider-qa@example.invalid','QA other owner','Owner address','Cafe','Owner','owner') returning id into other_id;
  begin
    perform public.set_business_premium_override(other_id,true,now()+interval '30 days','QA invalid owner',actor_key);
    raise exception 'Expected non-developer owner rejection';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_business_premium_override(owned_id,true,now()+interval '366 days','QA invalid duration',actor_key);
    raise exception 'Expected excessive expiry rejection';
  exception when invalid_parameter_value then null;
  end;
  perform public.set_business_premium_override(owned_id,true,now()+interval '30 days','QA grant',actor_key);
  select * into entitlement from public.business_entitlements where id=owned_id;
  if not entitlement.premium or entitlement.premium_source <> 'complimentary' or entitlement.subscription_status <> 'free' or entitlement.stripe_subscription_id is not null then
    raise exception 'Complimentary access must not fabricate Stripe payment history';
  end if;
  perform public.set_developer_account('developer-qa@example.invalid',owner_key,false,actor_key);
  if (select premium from public.business_entitlements where id=owned_id) then raise exception 'Developer disable must revoke immediately'; end if;
  perform public.set_developer_account('developer-qa@example.invalid',owner_key,true,actor_key);
  update public.businesses set subscription_status='active',subscription_period_end=now()+interval '10 days',stripe_subscription_id='sub_qa_preserved' where id=owned_id;
  perform public.set_business_premium_override(owned_id,false,now()+interval '1 day','QA revoke',actor_key);
  select * into entitlement from public.business_entitlements where id=owned_id;
  if not entitlement.premium or entitlement.premium_source <> 'stripe' or entitlement.stripe_subscription_id <> 'sub_qa_preserved' then
    raise exception 'Removing complimentary access must preserve paid entitlement';
  end if;
  update public.businesses set subscription_status='canceled' where id=owned_id;
  if (select premium from public.business_entitlements where id=owned_id) then raise exception 'Canceled paid and revoked complimentary must be free'; end if;
  perform public.set_business_premium_override(owned_id,true,now()+interval '1 day','QA owner change',actor_key);
  update public.businesses set owner_id=outsider_key::text where id=owned_id;
  if (select premium from public.business_entitlements where id=owned_id) then raise exception 'Ownership change must not transfer developer benefit'; end if;
  update public.businesses set owner_id=owner_key::text where id=owned_id;
  update public.business_premium_overrides set expires_at=now() where business_id=owned_id;
  if (select premium from public.business_entitlements where id=owned_id) then raise exception 'Expiry boundary must be exclusive'; end if;
  if (select count(*) from public.premium_override_audit where developer_user_id=owner_key) <> 7 then raise exception 'Each developer/grant/revoke mutation, including the automatic claim grant, requires an audit row'; end if;
  select count(*) into before_audit from public.premium_override_audit where developer_user_id=owner_key;
  delete from public.businesses where id=owned_id;
  if exists(select 1 from public.business_premium_overrides where business_id=owned_id) or
     (select count(*) from public.premium_override_audit where developer_user_id=owner_key) <> before_audit then
    raise exception 'Deleting a business must remove override and preserve audit';
  end if;
end;
$$;
rollback;
