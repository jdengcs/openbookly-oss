-- Disposable verification transaction. Never leaves fixture contacts or claims.
begin;
do $$
declare t text; f oid;
begin
  foreach t in array array['conversations','conversation_turns','conversation_followups','business_activity'] loop
    if has_table_privilege('anon','public.'||t,'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated','public.'||t,'SELECT,INSERT,UPDATE,DELETE') then raise exception 'Conversation client table access leaked: %',t; end if;
    if not has_table_privilege('service_role','public.'||t,'SELECT,INSERT,UPDATE,DELETE') then raise exception 'Conversation service access missing'; end if;
    if not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass) then raise exception 'Conversation RLS missing'; end if;
  end loop;
  for f in select oid from pg_proc where pronamespace='public'::regnamespace and proname in ('begin_conversation_turn','finish_conversation_turn','save_conversation_followup','update_followup_status','cleanup_business_interactions') loop
    if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE') then raise exception 'Conversation client RPC access leaked'; end if;
    if not has_function_privilege('service_role',f,'EXECUTE') or (select prosecdef from pg_proc where oid=f) then raise exception 'Conversation RPC privilege boundary incorrect'; end if;
  end loop;
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='business_activity') <> array['id','place_id','event','created_at'] then raise exception 'Activity identity metadata leaked'; end if;
end;
$$;
set local role anon;
do $$ begin
  begin perform count(*) from public.conversations; raise exception 'Anonymous transcripts accepted'; exception when insufficient_privilege then null; end;
  begin perform public.begin_conversation_turn(gen_random_uuid(),'google:qa',repeat('a',64),gen_random_uuid(),'Question'); raise exception 'Anonymous turn RPC accepted'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role authenticated;
do $$ begin
  begin perform count(*) from public.conversation_followups; raise exception 'Authenticated contacts accepted'; exception when insufficient_privilege then null; end;
  begin perform public.cleanup_business_interactions(); raise exception 'Authenticated cleanup accepted'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role service_role;
do $$
declare c uuid; other_c uuid; r uuid:=gen_random_uuid(); next_r uuid:=gen_random_uuid(); stale_r uuid:=gen_random_uuid(); b uuid; other_b uuid;
  result jsonb; saved public.conversation_followups; followup_id uuid; consent_time timestamptz; n integer; expired uuid; recent uuid; removed record;
  answer jsonb:='{"answer":"Ask about availability.","grounding":"general","sources":[],"lookup":"web","webSources":[{"url":"https://example.com","title":"Source","startIndex":0,"endIndex":3}]}'::jsonb;
begin
  -- Isolate the global test counter; ROLLBACK restores it when run against a shared database.
  delete from public.rate_limits where key='conversation-turn-global-day';
  insert into public.conversations(place_id,visitor_hash) values ('google:qa_conversation_a',repeat('a',64)) returning id into c;
  insert into public.conversations(place_id,visitor_hash) values ('google:qa_conversation_b',repeat('b',64)) returning id into other_c;
  begin perform public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('b',64),r,'Question'); raise exception 'Different visitor accepted'; exception when no_data_found then null; end;
  begin perform public.begin_conversation_turn(c,'google:qa_conversation_b',repeat('a',64),r,'Question'); raise exception 'Different place accepted'; exception when no_data_found then null; end;
  result:=public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),r,'Question');
  if result->>'state'<>'new' then raise exception 'First question not claimed'; end if;
  if (public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),r,'Question'))->>'state'<>'processing' then raise exception 'Duplicate processing question reclaimed'; end if;
  if (public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),next_r,'Different question'))->>'state'<>'processing' then raise exception 'Concurrent question accepted'; end if;
  begin perform public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),r,'Changed'); raise exception 'Request ID content change accepted'; exception when invalid_parameter_value then null; end;
  if public.finish_conversation_turn(c,repeat('b',64),r,answer) then raise exception 'Different visitor completed question'; end if;
  begin perform public.finish_conversation_turn(c,repeat('a',64),r,'{"answer":"Missing grounding","sources":[]}'); raise exception 'Malformed answer accepted'; exception when invalid_parameter_value then null; end;
  if not public.finish_conversation_turn(c,repeat('a',64),r,answer) then raise exception 'Answer not saved'; end if;
  if public.finish_conversation_turn(c,repeat('a',64),r,answer) then raise exception 'Duplicate completion accepted'; end if;
  result:=public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),r,'Question');
  if result->>'state'<>'completed' or result->'reply'<>answer then raise exception 'Completed retry changed citations or answer'; end if;
  if (select message_count from public.conversations where id=c)<>2 or (select count(*) from public.conversation_turns where conversation_id=c)<>1 then raise exception 'Duplicate messages saved'; end if;
  if (select count from public.rate_limits where key='conversation-turn-global-day')<>1 then raise exception 'Retry spent new-turn allocation'; end if;
  perform public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),stale_r,'Interrupted question');
  update public.conversation_turns set created_at=now()-interval '91 seconds' where conversation_id=c and request_id=stale_r;
  result:=public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),stale_r,'Interrupted question');
  if result->>'state'<>'failed' or result->>'errorCode'<>'answer_interrupted' then raise exception 'Interrupted question reclaimed'; end if;
  if public.finish_conversation_turn(c,repeat('a',64),stale_r,answer) then raise exception 'Stale completed worker overwrote failed turn'; end if;
  if (public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),next_r,'Explicit retry'))->>'state'<>'new' then raise exception 'Explicit new request could not recover'; end if;
  perform public.finish_conversation_turn(c,repeat('a',64),next_r,null,'moderation_blocked','This question cannot be answered.',400);
  result:=public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),next_r,'Explicit retry');
  if result->>'state'<>'failed' or result->>'errorCode'<>'moderation_blocked' then raise exception 'Failed result not stable'; end if;
  -- Follow-up arrives before registration; later legitimate owner sees its same canonical place.
  saved:=public.save_conversation_followup(c,repeat('a',64),'Visitor','visitor@example.invalid',null,'manual','2026-09-13');
  followup_id:=saved.id; consent_time:=saved.consent_at;
  begin perform public.save_conversation_followup(c,repeat('b',64),'Attacker','attacker@example.invalid',null,'manual','2026-09-13'); raise exception 'Different visitor altered contact'; exception when no_data_found then null; end;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values ('google:qa_conversation_a','qa-conversation-owner','owner@example.invalid','QA fixture','Owner supplied','Cafe','Owner','owner') returning id into b;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values ('google:qa_conversation_b','qa-other-owner','other@example.invalid','Other QA','Owner supplied','Cafe','Owner','owner') returning id into other_b;
  begin perform public.update_followup_status(b,'qa-other-owner',c,'closed'); raise exception 'Wrong owner accepted'; exception when no_data_found then null; end;
  begin perform public.update_followup_status(other_b,'qa-other-owner',c,'closed'); raise exception 'Wrong business accepted'; exception when no_data_found then null; end;
  saved:=public.update_followup_status(b,'qa-conversation-owner',c,'contacted');
  if saved.status<>'contacted' or saved.email<>'visitor@example.invalid' then raise exception 'Owner follow-up status failed'; end if;
  saved:=public.save_conversation_followup(c,repeat('a',64),'Visitor','visitor@example.invalid',null,'manual','2026-09-13');
  if saved.id<>followup_id or saved.status<>'contacted' or saved.consent_at<>consent_time then raise exception 'Identical follow-up retry reset consent or status'; end if;
  saved:=public.save_conversation_followup(c,repeat('a',64),'Visitor','changed@example.invalid',null,'manual','2026-09-13');
  if saved.id<>followup_id or saved.status<>'requested' or saved.email<>'changed@example.invalid' then raise exception 'Changed contact request not renewed'; end if;
  begin perform public.update_followup_status(b,'qa-conversation-owner',c,'paid'); raise exception 'Unknown status accepted'; exception when check_violation then null; end;
  -- 30 durable turns, including failures, prevent unbounded transcript growth.
  for n in 4..30 loop
    next_r:=gen_random_uuid(); perform public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),next_r,'Question');
    perform public.finish_conversation_turn(c,repeat('a',64),next_r,null,'answer_failed','Unavailable.',503);
  end loop;
  if (public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),gen_random_uuid(),'Too many'))->>'state'<>'full' then raise exception 'Unbounded turn count'; end if;
  -- The storage guard must admit a 500-request business allowance and leave
  -- room for other businesses, while still enforcing its own 2,000-turn cap.
  foreach n in array array[200,500,1999] loop
    update public.rate_limits set count=n where key='conversation-turn-global-day';
    next_r:=gen_random_uuid();
    if (public.begin_conversation_turn(other_c,'google:qa_conversation_b',repeat('b',64),next_r,'Capacity boundary'))->>'state'<>'new' then raise exception 'Global capacity rejected allowed turn %',n+1; end if;
    if (select count from public.rate_limits where key='conversation-turn-global-day')<>n+1 then raise exception 'Global capacity count incorrect'; end if;
    if not public.finish_conversation_turn(other_c,repeat('b',64),next_r,answer) then raise exception 'Capacity boundary completion failed'; end if;
  end loop;
  next_r:=gen_random_uuid();
  if (public.begin_conversation_turn(other_c,'google:qa_conversation_b',repeat('b',64),next_r,'Global exhausted'))->>'state'<>'limited' then raise exception 'Global turn 2001 accepted'; end if;
  if exists(select 1 from public.conversation_turns where conversation_id=other_c and request_id=next_r) or
    (select count(*) from public.conversation_turns where conversation_id=other_c)<>3 or
    (select message_count from public.conversations where id=other_c)<>6 then raise exception 'Global denied turn still stored'; end if;
  if (public.begin_conversation_turn(c,'google:qa_conversation_a',repeat('a',64),r,'Question'))->>'state'<>'completed' or
    (select count from public.rate_limits where key='conversation-turn-global-day')<>2001 then raise exception 'Global exhaustion changed replay or charged it again'; end if;
  -- Premium requests use independent business keys and an anchored 24-hour
  -- window. Seed near its edge so the real SQL can prove 500 allowed/501 denied.
  if not public.consume_rate_limit('premium-day:'||b,500,86400) then raise exception 'First Premium request denied'; end if;
  update public.rate_limits set count=499 where key='premium-day:'||b;
  if not public.consume_rate_limit('premium-day:'||b,500,86400) then raise exception 'Premium request 500 denied'; end if;
  if (select count from public.rate_limits where key='premium-day:'||b)<>500 then raise exception 'Premium request 500 count incorrect'; end if;
  if public.consume_rate_limit('premium-day:'||b,500,86400) then raise exception 'Premium request 501 accepted'; end if;
  if not public.consume_rate_limit('premium-day:'||other_b,500,86400) or
    (select count from public.rate_limits where key='premium-day:'||other_b)<>1 then raise exception 'One business exhausted another business allowance'; end if;
  update public.rate_limits set window_start=now()-interval '24 hours'+interval '1 second' where key='premium-day:'||b;
  if public.consume_rate_limit('premium-day:'||b,500,86400) then raise exception 'Premium window reset early'; end if;
  update public.rate_limits set window_start=now()-interval '24 hours' where key='premium-day:'||b;
  if not public.consume_rate_limit('premium-day:'||b,500,86400) then raise exception 'Premium window did not reset at 24 hours'; end if;
  if not exists(select 1 from public.rate_limits where key='premium-day:'||b and count=1 and window_start=now()) then raise exception 'Premium reset retained old count or anchor'; end if;
  -- Fixed creation-time retention, inclusive cutoff, cascades and bounded cleanup.
  insert into public.conversations(place_id,visitor_hash,created_at,updated_at) values ('google:qa_expired',repeat('c',64),now()-interval '90 days',now()) returning id into expired;
  insert into public.conversations(place_id,visitor_hash,created_at) values ('google:qa_recent',repeat('d',64),now()-interval '90 days'+interval '1 second') returning id into recent;
  insert into public.conversation_turns(conversation_id,request_id,user_message) values(expired,gen_random_uuid(),'Old question');
  insert into public.conversation_followups(conversation_id,name,email,source,consent_version) values(expired,'Old','old@example.invalid','manual','2026-09-13');
  begin perform public.begin_conversation_turn(expired,'google:qa_expired',repeat('c',64),gen_random_uuid(),'Revive'); raise exception 'Expired conversation revived'; exception when no_data_found then null; end;
  insert into public.business_activity(place_id,event,created_at) values ('google:qa_expired','chat_open',now()-interval '90 days'),('google:qa_recent','business_card_open',now()-interval '90 days'+interval '1 second');
  select * into removed from public.cleanup_business_interactions(1);
  if removed.conversations_deleted<>1 or removed.activity_deleted<>1 then raise exception 'Fixed cutoff cleanup incorrect'; end if;
  if exists(select 1 from public.conversation_turns where conversation_id=expired) or exists(select 1 from public.conversation_followups where conversation_id=expired) then raise exception 'Contact/transcript retention cascade missing'; end if;
  if not exists(select 1 from public.conversations where id=recent) or not exists(select 1 from public.businesses where id=b) or not exists(select 1 from public.conversation_followups where id=followup_id) then raise exception 'Retention deleted current or unrelated data'; end if;
  begin perform public.cleanup_business_interactions(10001); raise exception 'Unbounded cleanup accepted'; exception when invalid_parameter_value then null; end;
end;
$$;
reset role;
rollback;
