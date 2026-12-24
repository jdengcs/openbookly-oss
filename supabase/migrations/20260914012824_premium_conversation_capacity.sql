-- Allow the platform to accommodate multiple 500-request Premium business windows.
-- This durable storage guard remains separate from per-business AI request limits
-- and monetary budget reservations; it neither resets nor relaxes those controls.
create or replace function public.begin_conversation_turn(p_conversation_id uuid,p_place_id text,p_visitor_hash text,p_request_id uuid,p_message text)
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
  if not public.consume_rate_limit('conversation-turn-global-day',2000,86400) then return '{"state":"limited"}'::jsonb; end if;
  insert into public.conversation_turns(conversation_id,request_id,user_message) values(p_conversation_id,p_request_id,p_message);
  update public.conversations set message_count=message_count+1,last_message_preview=left(p_message,160),updated_at=now() where id=p_conversation_id;
  return '{"state":"new"}'::jsonb;
end;
$$;

-- Preserve service-only access when replacing the existing invoker function.
revoke all on function public.begin_conversation_turn(uuid,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.begin_conversation_turn(uuid,text,text,uuid,text) to service_role;
