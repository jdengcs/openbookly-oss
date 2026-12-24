-- Hosted Supabase may grant service_role all privileges through schema default
-- ACLs. A narrow GRANT does not remove those inherited object privileges.
revoke all on public.developer_accounts, public.business_premium_overrides, public.premium_override_audit, public.business_entitlements from service_role;
grant select, insert, update on public.developer_accounts, public.business_premium_overrides to service_role;
grant select, insert on public.premium_override_audit to service_role;
grant select on public.business_entitlements to service_role;
