-- A verified server-side provider read can repair missed webhook delivery.
-- It shares the webhook lease but never invents a Stripe event timestamp.
create function public.reconcile_stripe_subscription_fenced(
  p_reconciliation_id text, p_business_id uuid, p_owner_id text, p_customer_id text,
  p_expected_subscription_id text, p_subscription_id text, p_status text,
  p_period_end timestamptz, p_cancel_at_period_end boolean, p_lock_token uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare row public.businesses;
begin
  perform token from public.operation_locks where key = 'stripe:' || p_business_id::text
    and token = p_lock_token and expires_at > clock_timestamp() for update;
  if not found then raise exception 'Billing update lease expired'; end if;
  if p_reconciliation_id is null or p_reconciliation_id !~ '^internal:billing:[0-9a-f-]{36}$'
    or p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9_]+$'
    or p_status is null or p_status not in ('active','trialing','past_due','unpaid','incomplete','incomplete_expired','canceled','paused','invalid_plan') then
    raise exception 'Invalid billing reconciliation';
  end if;
  select * into row from public.businesses where id = p_business_id and owner_id = p_owner_id for update;
  if not found then raise exception 'Subscription business not found'; end if;
  if row.stripe_customer_id is distinct from p_customer_id or p_customer_id is null then raise exception 'Subscription customer mismatch'; end if;
  if exists(select 1 from public.stripe_events where id = p_reconciliation_id) then return false; end if;
  if row.stripe_subscription_id is distinct from p_expected_subscription_id then raise exception 'Subscription mapping changed'; end if;
  if row.stripe_subscription_id is not null and row.stripe_subscription_id <> p_subscription_id
    and row.subscription_status not in ('canceled','incomplete_expired') then raise exception 'Existing subscription mismatch'; end if;
  update public.businesses set stripe_subscription_id = p_subscription_id, subscription_status = p_status,
    subscription_period_end = p_period_end, cancel_at_period_end = p_cancel_at_period_end,
    updated_at = now() where id = row.id;
  insert into public.stripe_events(id,event_type) values(p_reconciliation_id,'internal.subscription.reconciled');
  return true;
end;
$$;

revoke all on function public.reconcile_stripe_subscription_fenced(text,uuid,text,text,text,text,text,timestamptz,boolean,uuid) from public,anon,authenticated;
grant execute on function public.reconcile_stripe_subscription_fenced(text,uuid,text,text,text,text,text,timestamptz,boolean,uuid) to service_role;
