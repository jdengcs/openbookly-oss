-- Disposable fixtures only. Provider reads are tested in the backend suite.
begin;
set local role service_role;
insert into public.businesses(id,place_id,owner_id,owner_email,name,address,category,contact_name,stripe_customer_id,stripe_event_created)
values('33333333-3333-4333-8333-333333333333','test:billing-reconcile','billing-owner','billing@example.invalid','Billing fixture','Test','test','Owner','cus_reconcile',100);

do $$
declare business_id uuid := '33333333-3333-4333-8333-333333333333';
  token uuid := gen_random_uuid(); stale_token uuid := gen_random_uuid();
  reconciliation_id text := 'internal:billing:' || gen_random_uuid()::text;
begin
  perform public.acquire_operation_lock('stripe:' || business_id::text,token,90);
  begin
    perform public.reconcile_stripe_subscription_fenced(reconciliation_id,business_id,'other-owner','cus_reconcile',null,'sub_reconcile','active',now()+interval '30 days',false,token);
    raise exception 'Wrong owner accepted';
  exception when raise_exception then
    if sqlerrm <> 'Subscription business not found' then raise; end if;
  end;
  begin
    perform public.reconcile_stripe_subscription_fenced(reconciliation_id,business_id,'billing-owner','cus_other',null,'sub_reconcile','active',now()+interval '30 days',false,token);
    raise exception 'Wrong customer accepted';
  exception when raise_exception then
    if sqlerrm <> 'Subscription customer mismatch' then raise; end if;
  end;
  begin
    perform public.reconcile_stripe_subscription_fenced('evt_forged',business_id,'billing-owner','cus_reconcile',null,'sub_reconcile','active',now()+interval '30 days',false,token);
    raise exception 'Forged Stripe event namespace accepted';
  exception when raise_exception then
    if sqlerrm <> 'Invalid billing reconciliation' then raise; end if;
  end;
  begin
    perform public.reconcile_stripe_subscription_fenced(reconciliation_id,business_id,'billing-owner','cus_reconcile',null,'sub_reconcile','active',now()+interval '30 days',false,stale_token);
    raise exception 'Stale lease accepted';
  exception when raise_exception then
    if sqlerrm <> 'Billing update lease expired' then raise; end if;
  end;
  if not public.reconcile_stripe_subscription_fenced(reconciliation_id,business_id,'billing-owner','cus_reconcile',null,'sub_reconcile','active',now()+interval '30 days',false,token) then raise exception 'Lost webhook recovery failed'; end if;
  if public.reconcile_stripe_subscription_fenced(reconciliation_id,business_id,'billing-owner','cus_reconcile',null,'sub_reconcile','canceled',now(),false,token) then raise exception 'Reconciliation replay changed state'; end if;
  if (select stripe_event_created from public.businesses where id=business_id) <> 100 then raise exception 'Reconciliation changed event watermark'; end if;
  if (select event_type from public.stripe_events where id=reconciliation_id) <> 'internal.subscription.reconciled' then raise exception 'Reconciliation was labeled as a Stripe event'; end if;
  begin
    perform public.reconcile_stripe_subscription_fenced('internal:billing:' || gen_random_uuid()::text,business_id,'billing-owner','cus_reconcile',null,'sub_other','active',now()+interval '30 days',false,token);
    raise exception 'Stale mapping accepted';
  exception when raise_exception then
    if sqlerrm <> 'Subscription mapping changed' then raise; end if;
  end;
  begin
    perform public.reconcile_stripe_subscription_fenced('internal:billing:' || gen_random_uuid()::text,business_id,'billing-owner','cus_reconcile','sub_reconcile','sub_other','active',now()+interval '30 days',false,token);
    raise exception 'Active subscription replacement accepted';
  exception when raise_exception then
    if sqlerrm <> 'Existing subscription mismatch' then raise; end if;
  end;
  perform public.reconcile_stripe_subscription_fenced('internal:billing:' || gen_random_uuid()::text,business_id,'billing-owner','cus_reconcile','sub_reconcile','sub_reconcile','canceled',now(),false,token);
  perform public.reconcile_stripe_subscription_fenced('internal:billing:' || gen_random_uuid()::text,business_id,'billing-owner','cus_reconcile','sub_reconcile','sub_replacement','active',now()+interval '30 days',true,token);
  if not (select stripe_subscription_id='sub_replacement' and subscription_status='active' and cancel_at_period_end and stripe_event_created=100 from public.businesses where id=business_id) then raise exception 'Replacement after verified cancellation failed'; end if;
  -- Real webhooks still use their own replay ledger/watermark after reconciliation.
  perform public.apply_stripe_subscription_fenced('evt_after_reconciliation','customer.subscription.updated',101,business_id,'billing-owner','cus_reconcile','sub_replacement','past_due',now()+interval '30 days',false,token);
  if (select subscription_status from public.businesses where id=business_id) <> 'past_due' then raise exception 'Reconciliation suppressed a later webhook'; end if;
  update public.operation_locks set expires_at=clock_timestamp()-interval '1 second' where key='stripe:' || business_id::text;
  begin
    perform public.reconcile_stripe_subscription_fenced('internal:billing:' || gen_random_uuid()::text,business_id,'billing-owner','cus_reconcile','sub_replacement','sub_replacement','active',now()+interval '30 days',false,token);
    raise exception 'Expired lease changed state';
  exception when raise_exception then
    if sqlerrm <> 'Billing update lease expired' then raise; end if;
  end;
end;
$$;
reset role;
rollback;
