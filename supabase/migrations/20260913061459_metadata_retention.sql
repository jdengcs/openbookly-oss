create index rate_limits_window_start_idx on public.rate_limits(window_start);
create index place_cache_updated_at_idx on public.place_cache(updated_at);
create index ai_requests_completed_at_idx on public.ai_requests(completed_at) where completed_at is not null;
create index operation_locks_expires_at_idx on public.operation_locks(expires_at);

-- Only disposable operational metadata is eligible. Budgets, pending AI
-- reservations, business knowledge, and payment idempotency records are retained.
create function public.cleanup_application_metadata(p_batch_size integer default 10000)
returns table(rate_limits_deleted bigint, place_cache_deleted bigint, ai_requests_deleted bigint, operation_locks_deleted bigint)
language plpgsql security invoker set search_path = '' as $$
begin
  if p_batch_size is null or p_batch_size not between 1 and 10000 then
    raise exception 'Maintenance batch size must be between 1 and 10000' using errcode = '22023';
  end if;

  with expired as (
    select key from public.rate_limits where window_start < now() - interval '2 days'
    order by window_start, key limit p_batch_size for update skip locked
  )
  delete from public.rate_limits target using expired
  where target.key = expired.key and target.window_start < now() - interval '2 days';
  get diagnostics rate_limits_deleted = row_count;

  with expired as (
    select place_id from public.place_cache where updated_at < now() - interval '7 days'
    order by updated_at, place_id limit p_batch_size for update skip locked
  )
  delete from public.place_cache target using expired
  where target.place_id = expired.place_id and target.updated_at < now() - interval '7 days';
  get diagnostics place_cache_deleted = row_count;

  with expired as (
    select id from public.ai_requests where completed_at < now() - interval '90 days'
    order by completed_at, id limit p_batch_size for update skip locked
  )
  delete from public.ai_requests target using expired
  where target.id = expired.id and target.completed_at < now() - interval '90 days';
  get diagnostics ai_requests_deleted = row_count;

  with expired as (
    select key from public.operation_locks where expires_at < now() - interval '1 day'
    order by expires_at, key limit p_batch_size for update skip locked
  )
  delete from public.operation_locks target using expired
  where target.key = expired.key and target.expires_at < now() - interval '1 day';
  get diagnostics operation_locks_deleted = row_count;
  return next;
end;
$$;

revoke all on function public.cleanup_application_metadata(integer) from public, anon, authenticated;
grant execute on function public.cleanup_application_metadata(integer) to service_role;
