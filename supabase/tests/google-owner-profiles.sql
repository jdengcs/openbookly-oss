begin;

do $$
declare fixture_id uuid; deleted_count bigint;
begin
  if has_table_privilege('anon', 'public.google_place_locations', 'SELECT') or
     has_table_privilege('authenticated', 'public.google_place_locations', 'SELECT') or
     has_function_privilege('anon', 'public.cleanup_google_place_locations(integer)', 'EXECUTE') or
     has_function_privilege('authenticated', 'public.cleanup_google_place_locations(integer)', 'EXECUTE') then
    raise exception 'Google locations must not be exposed to public roles';
  end if;
  if not has_table_privilege('service_role', 'public.google_place_locations', 'SELECT,INSERT,UPDATE,DELETE') or
     not has_function_privilege('service_role', 'public.cleanup_google_place_locations(integer)', 'EXECUTE') then
    raise exception 'Service operations unavailable';
  end if;

  insert into public.businesses(place_id, owner_id, owner_email, name, address, category, contact_name, profile_source)
  values ('google:qa_owner_profile', 'qa-owner-profile', 'qa@example.invalid', 'Independently supplied', 'Owner address', 'Cafe', 'Owner', 'owner') returning id into fixture_id;
  if exists(select 1 from public.businesses where id = fixture_id and (latitude is not null or longitude is not null)) then
    raise exception 'Google claim must not copy coordinates into its owner profile';
  end if;
  begin
    update public.businesses set profile_source = 'openstreetmap' where id = fixture_id;
    raise exception 'Expected provenance rejection';
  exception when check_violation then null;
  end;
  begin
    update public.businesses set latitude = 40 where id = fixture_id;
    raise exception 'Expected incomplete coordinate-pair rejection';
  exception when check_violation then null;
  end;
  begin
    insert into public.place_cache(place_id, data) values ('google:qa_snapshot', '{"name":"Forbidden Google snapshot"}'::jsonb);
    raise exception 'Expected Google snapshot rejection';
  exception when check_violation then null;
  end;
  begin
    insert into public.google_place_locations values ('google:qa_too_long', 40, -74, now() + interval '29 days');
    raise exception 'Expected excessive TTL rejection';
  exception when check_violation then null;
  end;

  insert into public.google_place_locations values
    ('google:qa_expired_old', 40, -74, now() - interval '1 day'),
    ('google:qa_expired_now', 40, -74, now()),
    ('google:qa_live', 40, -74, now() + interval '28 days');
  select public.cleanup_google_place_locations(1) into deleted_count;
  if deleted_count <> 1 or exists(select 1 from public.google_place_locations where place_id = 'google:qa_expired_old') then
    raise exception 'Bounded cleanup must delete the oldest expired row first';
  end if;
  perform public.cleanup_google_place_locations(10000);
  if exists(select 1 from public.google_place_locations where place_id = 'google:qa_expired_now') or
     not exists(select 1 from public.google_place_locations where place_id = 'google:qa_live') or
     not exists(select 1 from public.businesses where id = fixture_id) then
    raise exception 'Cleanup must remove expired coordinates only';
  end if;
  begin
    perform public.cleanup_google_place_locations(10001);
    raise exception 'Expected excessive batch rejection';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

rollback;
