create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  place_id text not null check (place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$'),
  visitor_hash text not null check (visitor_hash ~ '^[a-f0-9]{64}$'),
  message_count integer not null default 0 check (message_count between 0 and 60),
  last_message_preview text not null default '' check (length(last_message_preview) <= 160),
  follow_up_status text check (follow_up_status in ('requested','contacted','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_place_created_idx on public.conversations(place_id,created_at desc,id desc);
create index conversations_created_idx on public.conversations(created_at);
create table public.conversation_turns (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  request_id uuid not null,
  user_message text not null check (length(user_message) between 1 and 2000 and octet_length(user_message) <= 8000),
  status text not null default 'processing' check (status in ('processing','completed','failed')),
  reply jsonb check (octet_length(reply::text) <= 16000),
  error_code text check (length(error_code) <= 80),
  error_message text check (length(error_message) <= 500),
  error_status integer check (error_status between 400 and 599),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(conversation_id,request_id),
  check ((status='completed' and reply is not null) or (status<>'completed' and reply is null))
);
create index conversation_turns_conversation_created_idx on public.conversation_turns(conversation_id,created_at,id);
create table public.conversation_followups (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null unique references public.conversations(id) on delete cascade,
  status text not null default 'requested' check (status in ('requested','contacted','closed')),
  name text not null default '' check (length(name)<=120),
  email text check (length(email)<=254),
  phone text check (length(phone)<=50),
  source text not null check (source in ('manual','profile')),
  consent_version text not null check (consent_version='2026-09-13'),
  consent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (coalesce(length(email),0)>0 or coalesce(length(phone),0)>0)
);
create table public.business_activity (
  id uuid primary key default gen_random_uuid(),
  place_id text not null check (place_id ~ '^(google:[A-Za-z0-9_-]{1,255}|osm:[NWR]:[0-9]{1,16})$'),
  event text not null check (event in ('business_card_open','chat_open','directions_click','business_website_click')),
  created_at timestamptz not null default now()
);
create index business_activity_place_created_idx on public.business_activity(place_id,created_at desc,id desc);
create index business_activity_created_idx on public.business_activity(created_at);
alter table public.conversations enable row level security;
alter table public.conversation_turns enable row level security;
alter table public.conversation_followups enable row level security;
alter table public.business_activity enable row level security;
revoke all on public.conversations,public.conversation_turns,public.conversation_followups,public.business_activity from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.conversations,public.conversation_turns,public.conversation_followups,public.business_activity to service_role;

-- A durable turn is claimed once before any paid provider call. An interrupted
-- attempt is never reclaimed; a new explicit user request must use a new ID.
create function public.begin_conversation_turn(p_conversation_id uuid,p_place_id text,p_visitor_hash text,p_request_id uuid,p_message text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare turn public.conversation_turns%rowtype;
begin
  perform 1 from public.conversations where id=p_conversation_id and place_id=p_place_id and visitor_hash=p_visitor_hash
    and created_at>now()-interval '90 days' for update;
  if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
  select * into turn from public.conversation_turns where conversation_id=p_conversation_id and request_id=p_request_id;
  if found then
    if turn.user_message<>p_message then raise exception 'Request content changed' using errcode='22023'; end if;
    if turn.status='processing' and turn.created_at<=now()-interval '90 seconds' then
      update public.conversation_turns set status='failed',error_code='answer_interrupted',error_status=503,
        error_message='This answer was interrupted. Choose Ask again to send a new request.',completed_at=now() where id=turn.id returning * into turn;
    end if;
    return jsonb_build_object('state',turn.status,'reply',turn.reply,'errorCode',turn.error_code,'errorMessage',turn.error_message,'errorStatus',turn.error_status);
  end if;
  update public.conversation_turns set status='failed',error_code='answer_interrupted',error_status=503,
    error_message='This answer was interrupted. Choose Ask again to send a new request.',completed_at=now()
    where conversation_id=p_conversation_id and status='processing' and created_at<=now()-interval '90 seconds';
  if exists(select 1 from public.conversation_turns where conversation_id=p_conversation_id and status='processing') then return '{"state":"processing"}'::jsonb; end if;
  if (select count(*) from public.conversation_turns where conversation_id=p_conversation_id)>=30 then return '{"state":"full"}'::jsonb; end if;
  if not public.consume_rate_limit('conversation-turn-global-day',200,86400) then return '{"state":"limited"}'::jsonb; end if;
  insert into public.conversation_turns(conversation_id,request_id,user_message) values(p_conversation_id,p_request_id,p_message);
  update public.conversations set message_count=message_count+1,last_message_preview=left(p_message,160),updated_at=now() where id=p_conversation_id;
  return '{"state":"new"}'::jsonb;
end;
$$;

create function public.finish_conversation_turn(p_conversation_id uuid,p_visitor_hash text,p_request_id uuid,p_reply jsonb,p_error_code text default null,p_error_message text default null,p_error_status integer default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.conversations where id=p_conversation_id and visitor_hash=p_visitor_hash and created_at>now()-interval '90 days' for update;
  if not found then return false; end if;
  if p_reply is not null and (jsonb_typeof(p_reply->'answer') is distinct from 'string' or length(p_reply->>'answer') not between 1 and 8000 or
    coalesce(p_reply->>'grounding','') not in ('business','general') or jsonb_typeof(p_reply->'sources') is distinct from 'array' or octet_length(p_reply::text)>16000) then
    raise exception 'Invalid assistant reply' using errcode='22023';
  end if;
  update public.conversation_turns set status=case when p_reply is null then 'failed' else 'completed' end,
    reply=p_reply,error_code=p_error_code,error_message=p_error_message,error_status=p_error_status,completed_at=now()
    where conversation_id=p_conversation_id and request_id=p_request_id and status='processing';
  if not found then return false; end if;
  update public.conversations set message_count=message_count+case when p_reply is null then 0 else 1 end,
    last_message_preview=case when p_reply is null then last_message_preview else left(p_reply->>'answer',160) end,updated_at=now() where id=p_conversation_id;
  return true;
end;
$$;

create function public.save_conversation_followup(p_conversation_id uuid,p_visitor_hash text,p_name text,p_email text,p_phone text,p_source text,p_consent_version text)
returns public.conversation_followups language plpgsql security invoker set search_path='' as $$
declare saved public.conversation_followups%rowtype;
begin
  perform 1 from public.conversations where id=p_conversation_id and visitor_hash=p_visitor_hash and created_at>now()-interval '90 days' for update;
  if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
  select * into saved from public.conversation_followups where conversation_id=p_conversation_id;
  if found and saved.name=p_name and saved.email is not distinct from p_email and saved.phone is not distinct from p_phone
    and saved.source=p_source and saved.consent_version=p_consent_version then return saved; end if;
  insert into public.conversation_followups(conversation_id,name,email,phone,source,consent_version)
    values(p_conversation_id,p_name,p_email,p_phone,p_source,p_consent_version)
    on conflict(conversation_id) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,source=excluded.source,
      status='requested',consent_version=excluded.consent_version,consent_at=now(),updated_at=now() returning * into saved;
  update public.conversations set follow_up_status='requested',updated_at=now() where id=p_conversation_id;
  return saved;
end;
$$;

create function public.update_followup_status(p_business_id uuid,p_owner_id text,p_conversation_id uuid,p_status text)
returns public.conversation_followups language plpgsql security invoker set search_path='' as $$
declare saved public.conversation_followups%rowtype;
begin
  perform 1 from public.businesses b join public.conversations c on c.place_id=b.place_id
    where b.id=p_business_id and b.owner_id=p_owner_id and c.id=p_conversation_id and c.created_at>now()-interval '90 days' for update of c;
  if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
  update public.conversation_followups set status=p_status,updated_at=now() where conversation_id=p_conversation_id returning * into saved;
  if not found then raise exception 'Follow-up not found' using errcode='P0002'; end if;
  update public.conversations set follow_up_status=p_status,updated_at=now() where id=p_conversation_id;
  return saved;
end;
$$;

create function public.cleanup_business_interactions(p_batch_size integer default 10000)
returns table(conversations_deleted bigint,activity_deleted bigint) language plpgsql security invoker set search_path='' as $$
begin
  if p_batch_size is null or p_batch_size not between 1 and 10000 then raise exception 'Invalid batch size' using errcode='22023'; end if;
  with expired as (select id from public.conversations where created_at<=now()-interval '90 days' order by created_at,id limit p_batch_size for update skip locked)
    delete from public.conversations c using expired where c.id=expired.id and c.created_at<=now()-interval '90 days';
  get diagnostics conversations_deleted=row_count;
  with expired as (select id from public.business_activity where created_at<=now()-interval '90 days' order by created_at,id limit p_batch_size for update skip locked)
    delete from public.business_activity a using expired where a.id=expired.id and a.created_at<=now()-interval '90 days';
  get diagnostics activity_deleted=row_count;
  return next;
end;
$$;
revoke all on function public.begin_conversation_turn(uuid,text,text,uuid,text),public.finish_conversation_turn(uuid,text,uuid,jsonb,text,text,integer),public.save_conversation_followup(uuid,text,text,text,text,text,text),public.update_followup_status(uuid,text,uuid,text),public.cleanup_business_interactions(integer) from public,anon,authenticated;
grant execute on function public.begin_conversation_turn(uuid,text,text,uuid,text),public.finish_conversation_turn(uuid,text,uuid,jsonb,text,text,integer),public.save_conversation_followup(uuid,text,text,text,text,text,text),public.update_followup_status(uuid,text,uuid,text),public.cleanup_business_interactions(integer) to service_role;

do $setup$
begin
  if not exists(select 1 from pg_available_extensions where name='pg_cron') then return; end if;
  if not exists(select 1 from pg_extension where extname='pg_cron') then create extension pg_cron with schema pg_catalog; end if;
  perform cron.schedule('openbookly-business-interaction-maintenance','50 3 * * *',$job$
    select public.cleanup_business_interactions(10000);
    delete from cron.job_run_details where runid in (
      select runid from cron.job_run_details where jobid in (select jobid from cron.job where jobname='openbookly-business-interaction-maintenance' and username=current_user)
        and end_time<now()-interval '30 days' order by end_time limit 1000
    );
  $job$);
end;
$setup$;
