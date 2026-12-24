-- Application migrations and existing public objects are owned by postgres.
-- Supabase-managed creator roles are outside this application's boundary.
-- Default ACL changes affect future objects only, preserving every existing
-- object and the service_role defaults required by the server-only Data API.
alter default privileges for role postgres in schema public
  revoke all on tables from public,anon,authenticated;

alter default privileges for role postgres in schema public
  revoke all on sequences from public,anon,authenticated;

alter default privileges for role postgres in schema public
  revoke all on functions from public,anon,authenticated;

-- PostgreSQL grants new functions EXECUTE to PUBLIC globally. Per-schema
-- REVOKE cannot subtract that implicit grant, so this one rule is role-global:
-- future postgres-created functions in every schema need explicit grants.
-- Existing functions and other creator roles retain their permissions.
-- https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html
alter default privileges for role postgres
  revoke execute on functions from public;
