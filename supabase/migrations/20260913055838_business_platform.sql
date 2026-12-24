-- The application verifies identities in Next.js. Only the server service role can
-- reach these tables; every owner API operation also checks owner_id explicitly.
create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  place_id text not null unique check (length(place_id) between 1 and 180),
  owner_id text not null,
  owner_email text not null,
  name text not null check (length(name) between 1 and 300),
  address text not null check (length(address) <= 1500),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  category text not null,
  website text,
  phone text,
  description text not null default '',
  contact_name text not null check (length(contact_name) between 1 and 120),
  claim_status text not null default 'self-attested' check (claim_status = 'self-attested'),
  attested_at timestamptz not null default now(),
  subscription_status text not null default 'free',
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  subscription_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  stripe_event_created bigint not null default 0,
  chat_count bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index businesses_owner_id_idx on public.businesses(owner_id);
create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title text not null check (length(title) between 1 and 160),
  content text not null check (length(content) between 1 and 100000),
  created_at timestamptz not null default now()
);
create index knowledge_documents_business_id_idx on public.knowledge_documents(business_id);
create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  position integer not null,
  content text not null check (length(content) between 1 and 2500),
  search_vector tsvector generated always as (to_tsvector('english', content)) stored
);
create index knowledge_chunks_business_id_idx on public.knowledge_chunks(business_id);
create index knowledge_chunks_document_id_idx on public.knowledge_chunks(document_id);
create index knowledge_chunks_search_idx on public.knowledge_chunks using gin(search_vector);
create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count integer not null
);
create table public.ai_budgets (
  key text primary key,
  used_microdollars bigint not null default 0 check (used_microdollars >= 0)
);
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete set null,
  budget_keys text[] not null,
  reserved_microdollars bigint not null,
  charged_microdollars bigint,
  model text not null,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index ai_requests_business_id_idx on public.ai_requests(business_id);
create table public.stripe_events (
  id text primary key,
  event_type text not null,
  processed_at timestamptz not null default now()
);
create table public.place_cache (
  place_id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.businesses enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.rate_limits enable row level security;
alter table public.ai_budgets enable row level security;
alter table public.ai_requests enable row level security;
alter table public.stripe_events enable row level security;
alter table public.place_cache enable row level security;
revoke all on public.businesses, public.knowledge_documents, public.knowledge_chunks,
  public.rate_limits, public.ai_budgets, public.ai_requests, public.stripe_events, public.place_cache from public, anon, authenticated;
grant select, insert, update, delete on public.businesses, public.knowledge_documents,
  public.knowledge_chunks, public.rate_limits, public.ai_budgets, public.ai_requests,
  public.stripe_events, public.place_cache to service_role;

create function public.consume_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare resulting_count integer;
begin
  if p_limit < 1 or p_window_seconds < 1 or length(p_key) > 300 then raise exception 'Invalid rate limit'; end if;
  insert into public.rate_limits(key, window_start, count) values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when public.rate_limits.window_start + make_interval(secs => p_window_seconds) <= now() then 1 else public.rate_limits.count + 1 end,
    window_start = case when public.rate_limits.window_start + make_interval(secs => p_window_seconds) <= now() then now() else public.rate_limits.window_start end
  returning count into resulting_count;
  return resulting_count <= p_limit;
end;
$$;

create function public.add_knowledge_document(p_business_id uuid, p_owner_id text, p_title text, p_content text, p_chunks jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare document_id uuid; existing_count integer; existing_size bigint;
begin
  perform id from public.businesses where id = p_business_id and owner_id = p_owner_id for update;
  if not found then raise exception 'Business not found' using errcode = '42501'; end if;
  select count(*), coalesce(sum(length(content)), 0) into existing_count, existing_size from public.knowledge_documents where business_id = p_business_id;
  if existing_count >= 50 or existing_size + length(p_content) > 2000000 then raise exception 'Knowledge limit reached' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_chunks) <> 'array' or jsonb_array_length(p_chunks) not between 1 and 50 then raise exception 'Invalid chunks'; end if;
  insert into public.knowledge_documents(business_id, title, content) values (p_business_id, p_title, p_content) returning id into document_id;
  insert into public.knowledge_chunks(document_id, business_id, position, content)
    select document_id, p_business_id, (ordinality - 1)::integer, value
    from jsonb_array_elements_text(p_chunks) with ordinality;
  return document_id;
end;
$$;

create function public.search_business_knowledge(p_business_id uuid, p_query text)
returns table(document_id uuid, title text, content text, rank real)
language sql stable security invoker set search_path = '' as $$
  select c.document_id, d.title, c.content, ts_rank_cd(c.search_vector, websearch_to_tsquery('english', left(p_query, 2000))) as rank
  from public.knowledge_chunks c join public.knowledge_documents d on d.id = c.document_id and d.business_id = c.business_id
  where c.business_id = p_business_id
  order by rank desc, d.created_at desc, c.position asc limit 6;
$$;

-- Reserve the conservative maximum before a paid API call, atomically across
-- global and per-business monthly budgets. An interrupted request keeps its
-- reservation, favoring bounded spend over an optimistic refund.
create function public.reserve_ai_budget(p_business_id uuid, p_model text, p_reserve bigint, p_global_limit bigint, p_business_limit bigint)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare budget_key text; keys text[]; request_id uuid; existing bigint; maximum bigint;
begin
  if p_reserve < 1 or p_reserve > 1000000 or p_global_limit < 1 then raise exception 'Invalid budget'; end if;
  keys := array['global:' || to_char(now() at time zone 'UTC', 'YYYY-MM')];
  if p_business_id is not null and p_business_limit > 0 then keys := array_append(keys, 'business:' || p_business_id::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM')); end if;
  -- Sorted locks prevent lock inversion between businesses and the shared budget.
  for budget_key in select unnest(keys) order by 1 loop
    insert into public.ai_budgets(key) values (budget_key) on conflict do nothing;
    select used_microdollars into existing from public.ai_budgets where key = budget_key for update;
    maximum := case when budget_key like 'global:%' then p_global_limit else p_business_limit end;
    if existing + p_reserve > maximum then return null; end if;
  end loop;
  update public.ai_budgets set used_microdollars = used_microdollars + p_reserve where key = any(keys);
  insert into public.ai_requests(business_id, budget_keys, reserved_microdollars, model) values (p_business_id, keys, p_reserve, p_model) returning id into request_id;
  return request_id;
end;
$$;

create function public.complete_ai_request(p_request_id uuid, p_charge bigint, p_input_tokens integer, p_output_tokens integer, p_answered boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare request_row public.ai_requests; budget_key text; charge bigint;
begin
  select * into request_row from public.ai_requests where id = p_request_id for update;
  if not found or request_row.completed_at is not null then return; end if;
  charge := greatest(0, p_charge);
  for budget_key in select unnest(request_row.budget_keys) order by 1 loop
    update public.ai_budgets set used_microdollars = greatest(0, used_microdollars - request_row.reserved_microdollars + charge) where key = budget_key;
  end loop;
  update public.ai_requests set charged_microdollars = charge, input_tokens = p_input_tokens, output_tokens = p_output_tokens, completed_at = now() where id = p_request_id;
  if p_answered and request_row.business_id is not null then update public.businesses set chat_count = chat_count + 1 where id = request_row.business_id; end if;
end;
$$;

-- Apply a verified Stripe event and mark it processed in one transaction.
create function public.apply_stripe_subscription(p_event_id text, p_event_type text, p_event_created bigint,
  p_business_id uuid, p_owner_id text, p_customer_id text, p_subscription_id text,
  p_status text, p_period_end timestamptz, p_cancel_at_period_end boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare row public.businesses;
begin
  select * into row from public.businesses where id = p_business_id and owner_id = p_owner_id for update;
  if not found then raise exception 'Subscription business not found'; end if;
  if row.stripe_customer_id is distinct from p_customer_id then raise exception 'Subscription customer mismatch'; end if;
  if exists(select 1 from public.stripe_events where id = p_event_id) then return false; end if;
  if p_event_created < row.stripe_event_created or (p_event_created = row.stripe_event_created and row.subscription_status = 'canceled' and row.stripe_subscription_id = p_subscription_id) then
    insert into public.stripe_events(id, event_type) values(p_event_id, p_event_type) on conflict do nothing;
    return false;
  end if;
  if row.stripe_subscription_id is not null and row.stripe_subscription_id <> p_subscription_id and row.subscription_status in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete') then raise exception 'Existing subscription mismatch'; end if;
  if p_event_created >= row.stripe_event_created then
    update public.businesses set stripe_subscription_id = p_subscription_id, subscription_status = p_status,
      subscription_period_end = p_period_end, cancel_at_period_end = p_cancel_at_period_end,
      stripe_event_created = p_event_created, updated_at = now() where id = row.id;
  end if;
  insert into public.stripe_events(id, event_type) values(p_event_id, p_event_type) on conflict do nothing;
  return true;
end;
$$;

revoke all on function public.consume_rate_limit(text,integer,integer),
  public.add_knowledge_document(uuid,text,text,text,jsonb), public.search_business_knowledge(uuid,text),
  public.reserve_ai_budget(uuid,text,bigint,bigint,bigint), public.complete_ai_request(uuid,bigint,integer,integer,boolean),
  public.apply_stripe_subscription(text,text,bigint,uuid,text,text,text,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text,integer,integer),
  public.add_knowledge_document(uuid,text,text,text,jsonb), public.search_business_knowledge(uuid,text),
  public.reserve_ai_budget(uuid,text,bigint,bigint,bigint), public.complete_ai_request(uuid,bigint,integer,integer,boolean),
  public.apply_stripe_subscription(text,text,bigint,uuid,text,text,text,text,timestamptz,boolean) to service_role;
