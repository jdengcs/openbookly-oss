-- Developer access is deliberately separate from platform-administrator
-- authorization and Stripe billing. All writes come from verified admin routes.
create table public.developer_accounts (
  email text primary key check (email = lower(trim(email)) and length(email) between 3 and 254),
  user_id uuid not null unique,
  active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.business_premium_overrides (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  developer_user_id uuid not null references public.developer_accounts(user_id),
  enabled boolean not null default true,
  expires_at timestamptz not null,
  granted_by uuid not null,
  reason text not null check (length(reason) between 1 and 500),
  updated_at timestamptz not null default now(),
  check (expires_at <= updated_at + interval '365 days')
);
create index business_premium_overrides_developer_idx on public.business_premium_overrides(developer_user_id);
create table public.premium_override_audit (
  id uuid primary key default gen_random_uuid(),
  business_id uuid,
  developer_user_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('developer_enabled', 'developer_disabled', 'premium_granted', 'premium_revoked')),
  reason text not null check (length(reason) between 1 and 500),
  created_at timestamptz not null default now()
);
alter table public.developer_accounts enable row level security;
alter table public.business_premium_overrides enable row level security;
alter table public.premium_override_audit enable row level security;
revoke all on public.developer_accounts, public.business_premium_overrides, public.premium_override_audit from public, anon, authenticated;
grant select, insert, update on public.developer_accounts, public.business_premium_overrides to service_role;
grant select, insert on public.premium_override_audit to service_role;

create view public.business_entitlements with (security_invoker = true) as
select b.*,
  case when d.active and o.enabled and o.expires_at > now() and o.developer_user_id::text = b.owner_id then o.expires_at else null end as complimentary_until,
  (coalesce(b.subscription_status in ('active','trialing') and b.subscription_period_end > now(), false) or
    coalesce(d.active and o.enabled and o.expires_at > now() and o.developer_user_id::text = b.owner_id, false)) as premium,
  case when b.subscription_status in ('active','trialing') and b.subscription_period_end > now() then 'stripe'
    when d.active and o.enabled and o.expires_at > now() and o.developer_user_id::text = b.owner_id then 'complimentary'
    else null end as premium_source
from public.businesses b
left join public.business_premium_overrides o on o.business_id = b.id
left join public.developer_accounts d on d.user_id = o.developer_user_id;
revoke all on public.business_entitlements from public, anon, authenticated;
grant select on public.business_entitlements to service_role;

create function public.set_developer_account(p_email text, p_user_id uuid, p_active boolean, p_actor_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_email is null or p_user_id is null or p_actor_id is null or p_active is null then
    raise exception 'Missing developer identity' using errcode = '22023';
  end if;
  insert into public.developer_accounts(email,user_id,active,created_by)
    values(lower(trim(p_email)),p_user_id,p_active,p_actor_id)
    on conflict(email) do update set active=excluded.active,updated_at=now()
      where public.developer_accounts.user_id = excluded.user_id;
  if not found then raise exception 'Developer account identity does not match' using errcode = '22023'; end if;
  insert into public.premium_override_audit(developer_user_id,actor_id,action,reason)
    values(p_user_id,p_actor_id,case when p_active then 'developer_enabled' else 'developer_disabled' end,'Administrator updated developer account access');
end;
$$;

create function public.set_business_premium_override(p_business_id uuid, p_enabled boolean, p_expires_at timestamptz, p_reason text, p_actor_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare owner_key uuid; matched_owner text;
begin
  if p_enabled is null or p_actor_id is null or p_reason is null or length(trim(p_reason)) not between 1 and 500 or
     p_expires_at is null or p_expires_at > now() + interval '365 days' or (p_enabled and p_expires_at <= now()) then
    raise exception 'Invalid complimentary access settings' using errcode = '22023';
  end if;
  select owner_id into matched_owner from public.businesses where id = p_business_id and claim_status = 'self-attested'
    and place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$' for update;
  if not found then raise exception 'A claimed canonical business is required' using errcode = '22023'; end if;
  select user_id into owner_key from public.developer_accounts where user_id::text = matched_owner and (active or not p_enabled) for share;
  if not found then raise exception 'The business owner must be an active developer account' using errcode = '22023'; end if;
  insert into public.business_premium_overrides(business_id,developer_user_id,enabled,expires_at,granted_by,reason)
    values(p_business_id,owner_key,p_enabled,p_expires_at,p_actor_id,trim(p_reason))
    on conflict(business_id) do update set developer_user_id=excluded.developer_user_id,enabled=excluded.enabled,
      expires_at=excluded.expires_at,granted_by=excluded.granted_by,reason=excluded.reason,updated_at=now();
  insert into public.premium_override_audit(business_id,developer_user_id,actor_id,action,reason)
    values(p_business_id,owner_key,p_actor_id,case when p_enabled then 'premium_granted' else 'premium_revoked' end,trim(p_reason));
end;
$$;
revoke all on function public.set_developer_account(text,uuid,boolean,uuid), public.set_business_premium_override(uuid,boolean,timestamptz,text,uuid) from public, anon, authenticated;
grant execute on function public.set_developer_account(text,uuid,boolean,uuid), public.set_business_premium_override(uuid,boolean,timestamptz,text,uuid) to service_role;

-- No developer account is seeded. A platform administrator listed in
-- PLATFORM_ADMIN_EMAILS enables developer accounts from /platform/testing,
-- which calls public.set_developer_account for an existing confirmed user.
