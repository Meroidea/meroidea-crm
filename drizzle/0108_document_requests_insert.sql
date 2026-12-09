-- Custom SQL migration file, put your code below! ---- Drizzle writes `default` into every column it is not given, which needs insert on that column,
-- so a column list cannot narrow the insert. The whole row is granted instead, and the policy
-- pins what only the server sets: a new request is unrevoked, unused and created now.
grant insert on "document_requests" to authenticated;

drop policy document_requests_insert on "document_requests";
create policy document_requests_insert on "document_requests" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
    and created_by = (select auth.uid())
    and revoked_at is null and revoked_by is null and last_upload_at is null
    and created_at = now()
  );
