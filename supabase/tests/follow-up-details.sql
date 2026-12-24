-- Private disposable transaction: no customer request or fixture survives.
begin;
do $$
declare f oid:='public.save_conversation_followup_details(uuid,text,text,text,text,text,text,text)'::regprocedure;
begin
  if has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('authenticated',f,'EXECUTE') then raise exception 'Follow-up details RPC exposed'; end if;
  if not has_function_privilege('service_role',f,'EXECUTE') or (select prosecdef from pg_proc where oid=f) then raise exception 'Follow-up details privilege boundary incorrect'; end if;
  if not (select relrowsecurity from pg_class where oid='public.conversation_followups'::regclass)
    or has_table_privilege('anon','public.conversation_followups','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.conversation_followups','SELECT,INSERT,UPDATE,DELETE') then raise exception 'Follow-up details table exposed'; end if;
end;
$$;
set local role anon;
do $$ begin
  begin perform public.save_conversation_followup_details(gen_random_uuid(),repeat('a',64),'QA','qa@example.invalid',null,'manual','2026-09-13','Details'); raise exception 'Anonymous details RPC accepted'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role service_role;
do $$
declare c uuid; expired uuid; b uuid; saved public.conversation_followups; first_consent timestamptz; original_created timestamptz;
begin
  insert into public.conversations(place_id,visitor_hash) values ('google:qa_follow_up_details',repeat('f',64)) returning id,created_at into c,original_created;
  saved:=public.save_conversation_followup(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13');
  if saved.details<>'' then raise exception 'Legacy create did not default details'; end if;
  saved:=public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13',E'Please call after 5.\nA quote for two rooms.');
  first_consent:=saved.consent_at;
  if saved.details<>E'Please call after 5.\nA quote for two rooms.' then raise exception 'Multiline details not saved'; end if;
  begin perform public.save_conversation_followup_details(c,repeat('a',64),'Other','other@example.invalid',null,'manual','2026-09-13','Altered'); raise exception 'Different visitor altered details'; exception when no_data_found then null; end;
  insert into public.businesses(place_id,owner_id,owner_email,name,address,category,contact_name,profile_source)
    values ('google:qa_follow_up_details','qa-follow-up-owner','owner@example.invalid','QA fixture','Owner supplied','Moving','Owner','owner') returning id into b;
  begin perform public.update_followup_status(b,'other-owner',c,'closed'); raise exception 'Wrong owner accepted'; exception when no_data_found then null; end;
  saved:=public.update_followup_status(b,'qa-follow-up-owner',c,'contacted');
  if saved.details<>E'Please call after 5.\nA quote for two rooms.' then raise exception 'Owner status erased details'; end if;
  saved:=public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13',saved.details);
  if saved.status<>'contacted' or saved.consent_at<>first_consent then raise exception 'Identical retry reset state'; end if;
  saved:=public.save_conversation_followup(c,repeat('f',64),'QA updated','qa@example.invalid',null,'manual','2026-09-13');
  if saved.details<>E'Please call after 5.\nA quote for two rooms.' then raise exception 'Legacy update erased details'; end if;
  saved:=public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13',repeat('x',2000));
  if length(saved.details)<>2000 then raise exception 'Maximum details not accepted'; end if;
  begin perform public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13',repeat('x',2001)); raise exception 'Oversized details accepted'; exception when check_violation then null; end;
  begin perform public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13','Hidden'||chr(7)); raise exception 'Control characters accepted'; exception when check_violation then null; end;
  saved:=public.save_conversation_followup_details(c,repeat('f',64),'QA','qa@example.invalid',null,'manual','2026-09-13','');
  if saved.details<>'' or saved.status<>'requested' then raise exception 'Explicit clear did not save'; end if;
  if (select created_at from public.conversations where id=c)<>original_created then raise exception 'Details update renewed retention'; end if;
  insert into public.conversations(place_id,visitor_hash,created_at) values ('google:qa_expired_details',repeat('e',64),now()-interval '90 days') returning id into expired;
  insert into public.conversation_followups(conversation_id,email,source,consent_version,details) values (expired,'old@example.invalid','manual','2026-09-13','Old private details');
  begin perform public.save_conversation_followup_details(expired,repeat('e',64),'QA','qa@example.invalid',null,'manual','2026-09-13','Revive'); raise exception 'Expired details revived'; exception when no_data_found then null; end;
  perform public.cleanup_business_interactions();
  if exists(select 1 from public.conversation_followups where conversation_id=expired) then raise exception 'Expired details did not cascade'; end if;
  if not exists(select 1 from public.conversation_followups where conversation_id=c) then raise exception 'Cleanup removed current details'; end if;
end;
$$;
reset role;
rollback;
