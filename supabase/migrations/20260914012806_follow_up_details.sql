-- Optional request details remain in the private follow-up record, never in
-- the AI transcript. Existing conversation deletion cascades retain 90-day TTL.
alter table public.conversation_followups add column details text not null default ''
  constraint conversation_followups_details_check check (
    length(details) <= 2000 and octet_length(details) <= 8000
    and regexp_replace(details, E'[\n\r\t]', '', 'g') !~ '[[:cntrl:]]'
  );

create function public.save_conversation_followup_details(
  p_conversation_id uuid,p_visitor_hash text,p_name text,p_email text,p_phone text,
  p_source text,p_consent_version text,p_details text
)
returns public.conversation_followups language plpgsql security invoker set search_path='' as $$
declare saved public.conversation_followups%rowtype; next_details text;
begin
  perform 1 from public.conversations where id=p_conversation_id and visitor_hash=p_visitor_hash
    and created_at>now()-interval '90 days' for update;
  if not found then raise exception 'Conversation not found' using errcode='P0002'; end if;
  select * into saved from public.conversation_followups where conversation_id=p_conversation_id;
  -- Old clients cannot edit details: omission preserves them; explicit '' clears.
  next_details:=coalesce(p_details,saved.details,'');
  if found and saved.name=p_name and saved.email is not distinct from p_email and saved.phone is not distinct from p_phone
    and saved.source=p_source and saved.consent_version=p_consent_version and saved.details=next_details then return saved; end if;
  insert into public.conversation_followups(conversation_id,name,email,phone,source,consent_version,details)
    values(p_conversation_id,p_name,p_email,p_phone,p_source,p_consent_version,next_details)
    on conflict(conversation_id) do update set name=excluded.name,email=excluded.email,phone=excluded.phone,source=excluded.source,
      details=excluded.details,status='requested',consent_version=excluded.consent_version,consent_at=now(),updated_at=now() returning * into saved;
  update public.conversations set follow_up_status='requested',updated_at=now() where id=p_conversation_id;
  return saved;
end;
$$;
revoke all on function public.save_conversation_followup_details(uuid,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.save_conversation_followup_details(uuid,text,text,text,text,text,text,text) to service_role;

-- Keep the deployed seven-argument RPC available through the database-first
-- rollout, and prevent legacy follow-up edits from erasing a visitor's details.
create or replace function public.save_conversation_followup(
  p_conversation_id uuid,p_visitor_hash text,p_name text,p_email text,p_phone text,p_source text,p_consent_version text
)
returns public.conversation_followups language sql security invoker set search_path='' as $$
  select public.save_conversation_followup_details(p_conversation_id,p_visitor_hash,p_name,p_email,p_phone,p_source,p_consent_version,null);
$$;
