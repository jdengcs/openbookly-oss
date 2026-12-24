-- A database lease serializes provider reads and state writes across Vercel
-- instances. The write transaction verifies the token, fencing expired workers.
create table public.operation_locks (
  key text primary key,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.operation_locks enable row level security;
revoke all on public.operation_locks from public, anon, authenticated;
grant select, insert, update, delete on public.operation_locks to service_role;

create function public.acquire_operation_lock(p_key text, p_token uuid, p_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare acquired uuid;
begin
  if length(p_key) > 200 or p_seconds not between 1 and 180 then raise exception 'Invalid operation lock'; end if;
  insert into public.operation_locks(key, token, expires_at) values (p_key, p_token, clock_timestamp() + make_interval(secs => p_seconds))
  on conflict(key) do update set token = excluded.token, expires_at = excluded.expires_at
    where public.operation_locks.expires_at <= clock_timestamp()
  returning token into acquired;
  return coalesce(acquired = p_token, false);
end;
$$;

create function public.release_operation_lock(p_key text, p_token uuid)
returns void language sql security invoker set search_path = '' as $$
  delete from public.operation_locks where key = p_key and token = p_token;
$$;

create function public.apply_stripe_subscription_fenced(p_event_id text, p_event_type text, p_event_created bigint,
  p_business_id uuid, p_owner_id text, p_customer_id text, p_subscription_id text,
  p_status text, p_period_end timestamptz, p_cancel_at_period_end boolean, p_lock_token uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform token from public.operation_locks where key = 'stripe:' || p_business_id::text
    and token = p_lock_token and expires_at > clock_timestamp() for update;
  if not found then raise exception 'Billing update lease expired'; end if;
  return public.apply_stripe_subscription(p_event_id, p_event_type, p_event_created, p_business_id,
    p_owner_id, p_customer_id, p_subscription_id, p_status, p_period_end, p_cancel_at_period_end);
end;
$$;

revoke all on function public.acquire_operation_lock(text,uuid,integer), public.release_operation_lock(text,uuid),
  public.apply_stripe_subscription_fenced(text,text,bigint,uuid,text,text,text,text,timestamptz,boolean,uuid) from public, anon, authenticated;
grant execute on function public.acquire_operation_lock(text,uuid,integer), public.release_operation_lock(text,uuid),
  public.apply_stripe_subscription_fenced(text,text,bigint,uuid,text,text,text,text,timestamptz,boolean,uuid) to service_role;
