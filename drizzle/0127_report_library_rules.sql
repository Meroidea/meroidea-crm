-- The reports library in Insight (ADR-120): every report in one place, open to the Admin and
-- Managers (`reports.library`), and a permanent record of who generated, downloaded or discussed
-- which report, when, for what period.

-- Sessions append their own rows and read nothing unless they hold `audit.view` (the Admin
-- only, ADR-119): who looked at which figures is oversight information, like the audit log.
-- Reading is deliberately not behind the Reports feature switch: the record stays readable if
-- the feature is switched off later. Appending needs `reports.library`, which the switch does
-- govern through app.has_permission (ADR-038).
alter table "report_access_logs" enable row level security;
grant select, insert on "report_access_logs" to authenticated;

create policy report_access_logs_read on "report_access_logs" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id())
    and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'audit.view'))
  );

create policy report_access_logs_append on "report_access_logs" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id())
    and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
    and (select app.has_permission((select app.active_tenant_id()), 'reports.library'))
  );

--> statement-breakpoint

-- Who did it comes from the database, never from the request: the person's name and role as
-- they are at this moment, kept on the row so the record still reads right after a rename, a
-- role change or the membership ending. The time is the database's own.
create or replace function app.report_access_logs_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  person record;
begin
  select coalesce(nullif(btrim(u.full_name), ''), u.email, 'Unknown') as name,
         r.name as role_name, m.is_support
    into person
  from public.tenant_memberships m
  join public.users u on u.id = m.user_id
  join public.roles r on r.tenant_id = m.tenant_id and r.id = m.role_id
  where m.tenant_id = new.tenant_id and m.user_id = new.user_id;
  if not found then
    raise exception 'report access must be recorded for a member of the business'
      using errcode = '42501';
  end if;
  new.user_name := person.name;
  new.role_name := person.role_name;
  new.is_support := person.is_support;
  new.created_at := now();
  return new;
end;
$$;

revoke all on function app.report_access_logs_stamp() from public;

create trigger report_access_logs_stamp
before insert on "report_access_logs"
for each row execute function app.report_access_logs_stamp();

--> statement-breakpoint

-- Permanent: no row ever changes, whoever asks (the service role included). The only removal is
-- deleting a whole business, which must already be suspended (ADR-056).
create or replace function app.report_access_logs_permanent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and exists (
    select 1 from public.tenants t where t.id = old.tenant_id and t.status = 'suspended'
  ) then
    return old;
  end if;
  raise exception 'the report access log is permanent' using errcode = '42501';
end;
$$;

revoke all on function app.report_access_logs_permanent() from public;

create trigger report_access_logs_permanent
before update or delete on "report_access_logs"
for each row execute function app.report_access_logs_permanent();

create or replace function app.report_access_logs_no_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'the report access log is permanent' using errcode = '42501';
end;
$$;

revoke all on function app.report_access_logs_no_truncate() from public;

create trigger report_access_logs_no_truncate
before truncate on "report_access_logs"
for each statement execute function app.report_access_logs_no_truncate();

--> statement-breakpoint

-- Who opens the library: the Admin and Managers, as the owner asked. Other roles can be given it
-- in Settings → Roles; each report still needs the permissions for its own data.
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, 'reports.library', null
from public.roles r
where r.key in ('owner', 'manager')
on conflict (role_id, permission) do nothing;

--> statement-breakpoint

-- The books' statements and the stock valuation now live in the library, so every business
-- with Books or Inventory keeps them by having Reports switched on.
update public.tenants t
set features = t.features || array['reports']
where not ('reports' = any(t.features))
  and ('books' = any(t.features) or 'inventory' = any(t.features));
