-- Developer membership grants 30 days of complimentary Premium to real claims.
-- Expiry is explicit: reads and ordinary business edits never renew a grant.
-- Serialize each owner's enable/claim/grant operations, including the case
-- where a concurrent first-time enable has not inserted its account row yet.
create or replace function public.set_business_premium_override(p_business_id uuid, p_enabled boolean, p_expires_at timestamptz, p_reason text, p_actor_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare owner_key uuid; matched_owner text;
begin
  if p_enabled is null or p_actor_id is null or p_reason is null or length(trim(p_reason)) not between 1 and 500 or
     p_expires_at is null or p_expires_at > now() + interval '365 days' or (p_enabled and p_expires_at <= now()) then
    raise exception 'Invalid complimentary access settings' using errcode = '22023';
  end if;
  select owner_id into matched_owner from public.businesses where id = p_business_id and claim_status = 'self-attested'
    and place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$';
  if not found then raise exception 'A claimed canonical business is required' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('openbookly:developer-premium:' || matched_owner, 0));
  -- Lock the developer before an existing business, matching account enable.
  -- Text comparison also keeps historical non-UUID owners from causing casts.
  select user_id into owner_key from public.developer_accounts where user_id::text = matched_owner and (active or not p_enabled) for share;
  if not found then raise exception 'The business owner must be an active developer account' using errcode = '22023'; end if;
  perform 1 from public.businesses where id = p_business_id and owner_id = matched_owner and claim_status = 'self-attested'
    and place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$' for update;
  if not found then raise exception 'A claimed canonical business with the same owner is required' using errcode = '22023'; end if;
  insert into public.business_premium_overrides(business_id,developer_user_id,enabled,expires_at,granted_by,reason)
    values(p_business_id,owner_key,p_enabled,p_expires_at,p_actor_id,trim(p_reason))
    on conflict(business_id) do update set developer_user_id=excluded.developer_user_id,enabled=excluded.enabled,
      expires_at=excluded.expires_at,granted_by=excluded.granted_by,reason=excluded.reason,updated_at=now();
  insert into public.premium_override_audit(business_id,developer_user_id,actor_id,action,reason)
    values(p_business_id,owner_key,p_actor_id,case when p_enabled then 'premium_granted' else 'premium_revoked' end,trim(p_reason));
end;
$$;

create or replace function public.set_developer_account(p_email text, p_user_id uuid, p_active boolean, p_actor_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare claimed_business record; grant_until timestamptz := now() + interval '30 days';
begin
  if p_email is null or p_user_id is null or p_actor_id is null or p_active is null then
    raise exception 'Missing developer identity' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('openbookly:developer-premium:' || p_user_id::text, 0));
  insert into public.developer_accounts(email,user_id,active,created_by)
    values(lower(trim(p_email)),p_user_id,p_active,p_actor_id)
    on conflict(email) do update set active=excluded.active,updated_at=now()
      where public.developer_accounts.user_id = excluded.user_id;
  if not found then raise exception 'Developer account identity does not match' using errcode = '22023'; end if;
  insert into public.premium_override_audit(developer_user_id,actor_id,action,reason)
    values(p_user_id,p_actor_id,case when p_active then 'developer_enabled' else 'developer_disabled' end,'Administrator updated developer account access');
  if p_active then
    for claimed_business in
      select b.id from public.businesses b
      where b.owner_id = p_user_id::text and b.claim_status = 'self-attested'
        and b.place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$'
        and not exists (
          select 1 from public.business_premium_overrides o where o.business_id = b.id
            and o.developer_user_id = p_user_id and o.enabled and o.expires_at >= grant_until
        )
      order by b.id
    loop
      perform public.set_business_premium_override(claimed_business.id,true,grant_until,
        'Automatic 30-day developer Premium for an existing owner claim',p_actor_id);
    end loop;
  end if;
end;
$$;

create function public.grant_new_claim_developer_premium()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare developer_actor uuid;
begin
  if new.claim_status <> 'self-attested' or new.place_id !~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$' then
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('openbookly:developer-premium:' || new.owner_id, 0));
  select created_by into developer_actor from public.developer_accounts
    where user_id::text = new.owner_id and active for share;
  if found then
    perform public.set_business_premium_override(new.id,true,now() + interval '30 days',
      'Automatic 30-day developer Premium for a new owner claim',developer_actor);
  end if;
  return new;
end;
$$;
create trigger businesses_grant_developer_premium
after insert on public.businesses
for each row execute function public.grant_new_claim_developer_premium();

revoke all on function public.set_developer_account(text,uuid,boolean,uuid),
  public.set_business_premium_override(uuid,boolean,timestamptz,text,uuid),
  public.grant_new_claim_developer_premium() from public, anon, authenticated;
grant execute on function public.set_developer_account(text,uuid,boolean,uuid),
  public.set_business_premium_override(uuid,boolean,timestamptz,text,uuid),
  public.grant_new_claim_developer_premium() to service_role;

-- Existing accounts are deliberately not renewed by deployment. An explicit
-- administrator enable operation applies the audited grants to current claims.
