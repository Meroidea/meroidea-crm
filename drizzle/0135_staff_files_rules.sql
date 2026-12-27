-- Staff files (ADR-133): who may read and write them, and the reminders about expiry dates.

create trigger set_updated_at before update on "employee_documents"
  for each row execute function app.set_updated_at();

--> statement-breakpoint

alter table "employee_documents" enable row level security;
alter table "employee_notes" enable row level security;
alter table "employee_availability" enable row level security;

-- As with the rest of an employment record, the database itself limits these to people holding
-- employees.manage.
create policy employee_documents_manage on "employee_documents" for all to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  );
-- A person sees their own documents, except those filed under "other", which are the admin's.
create policy employee_documents_read_own on "employee_documents" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and employee_id in (select app.my_employee_ids())
    and category <> 'other' and deleted_at is null
  );
-- They may send one in for themselves. It arrives unchecked and changes nothing else.
create policy employee_documents_send_own on "employee_documents" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and employee_id in (select app.my_employee_ids())
    and category in ('identity', 'work_rights', 'qualification', 'cv')
    and uploaded_by = (select app.user_id())
    and storage_path is not null
    and checked_at is null and checked_by is null
    and superseded_at is null and deleted_at is null and reminded_stage is null
  );
create policy employee_notes_manage on "employee_notes" for all to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  );
create policy employee_availability_manage on "employee_availability" for all to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
  );

create policy feature_switch on "employee_documents" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'staff')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'staff')));
create policy feature_switch on "employee_notes" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'staff')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'staff')));
create policy feature_switch on "employee_availability" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'staff')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'staff')));

-- `reminded_stage` can be neither read nor changed: it is the reminder run's. Which person a
-- document belongs to, and which file it names, never change.
grant select (id, tenant_id, employee_id, category, document_type, title, issuer, issued_on,
    expires_on, storage_path, file_name, mime_type, size_bytes, sha256, replaces_id,
    superseded_at, checked_at, checked_by, uploaded_by, created_at, updated_at, updated_by,
    deleted_at, deleted_by),
  insert,
  update (title, issuer, issued_on, expires_on, superseded_at, checked_at, checked_by,
    updated_by, deleted_at, deleted_by)
  on "employee_documents" to authenticated;
grant select, insert on "employee_notes" to authenticated;
-- A note is taken away or left; it is never rewritten.
grant update (deleted_at, deleted_by) on "employee_notes" to authenticated;
grant select, insert, update, delete on "employee_availability" to authenticated;

--> statement-breakpoint

-- Which reminder a document is due: 60, 30 and 7 days ahead, then once it has expired. Nothing
-- for one that expired over a month ago, so old records entered late do not raise an alarm.
create function app.staff_document_stage(expires date, today date) returns text
language sql immutable set search_path = '' as $$
  select case
    when expires < today - 30 or expires > today + 60 then null
    when expires < today then 'expired'
    when expires <= today + 7 then '7'
    when expires <= today + 30 then '30'
    else '60'
  end;
$$;
revoke all on function app.staff_document_stage(date, date) from public;

--> statement-breakpoint

-- Tells the person and everyone who manages staff, once per stage. A document waiting to be
-- checked is not counted yet, and the one it would renew still is.
create function app.sweep_staff_document_alerts(p_tenant uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  tz text;
  today date;
  added int := 0;
begin
  select t.timezone into tz
  from public.tenants t
  where t.id = p_tenant
    and t.status in ('trialing', 'active', 'past_due')
    and 'staff' = any(t.features);
  if not found then
    return 0;
  end if;
  today := (now() at time zone tz)::date;

  with managers as (
    select distinct m.user_id
    from public.tenant_memberships m
    join public.role_permissions rp on rp.tenant_id = m.tenant_id and rp.role_id = m.role_id
    where m.tenant_id = p_tenant and m.status = 'active' and not m.is_support
      and rp.permission = 'employees.manage'
  ),
  due as (
    select d.id, d.employee_id, d.title, d.category, d.expires_on, e.user_id,
      coalesce(e.preferred_name, e.first_name || ' ' || e.last_name) as person,
      app.staff_document_stage(d.expires_on, today) as stage
    from public.employee_documents d
    join public.employees e on e.tenant_id = d.tenant_id and e.id = d.employee_id
    where d.tenant_id = p_tenant and d.deleted_at is null and d.superseded_at is null
      and d.checked_at is not null
      and e.deleted_at is null and e.status <> 'ended'
      and d.expires_on between today - 30 and today + 60
  )
  insert into public.notifications (tenant_id, user_id, type, title, url, dedupe_key, email_wanted)
  select p_tenant, rcpt.user_id,
    rcpt.prefix || case when d.stage = 'expired' then '_expired' else '_expiring' end,
    left(d.title || case when d.stage = 'expired' then ' expired on ' else ' expires on ' end
      || to_char(d.expires_on, 'FMDD Mon YYYY') || rcpt.suffix, 200),
    rcpt.url,
    'staff-doc:' || d.id || ':' || d.expires_on || ':' || d.stage,
    true
  from due d
  cross join lateral (
    select m.user_id, 'staff_document' as prefix, ': ' || d.person as suffix,
      '/staff/' || d.employee_id || '?section=documents&tab='
        || case d.category when 'qualification' then 'qualifications'
                           when 'contract' then 'contracts' else 'files' end as url
    from managers m
    where m.user_id is distinct from d.user_id
    union all
    select m.user_id, 'my_document', '', '/settings/profile#staff-documents'
    from public.tenant_memberships m
    where m.tenant_id = p_tenant and m.user_id = d.user_id and m.status = 'active'
      and (d.category <> 'other' or m.user_id in (select user_id from managers))
  ) rcpt
  where d.stage is not null
  on conflict do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke all on function app.sweep_staff_document_alerts(uuid) from public;

--> statement-breakpoint

-- People without a login cannot be sent a notification, so they are emailed at the address on
-- their staff record. Claimed here first, so two runs never both send one.
create function app.claim_staff_document_emails(p_tenant uuid)
returns table (id uuid, email text, first_name text, document_type text, expires_on date, stage text)
language sql security definer set search_path = '' as $$
  with place as (
    select t.id, (now() at time zone t.timezone)::date as today
    from public.tenants t
    where t.id = p_tenant and t.status in ('trialing', 'active', 'past_due')
      and 'staff' = any(t.features)
  ),
  due as (
    select d.id, e.email, e.first_name,
      app.staff_document_stage(d.expires_on, place.today) as stage
    from place
    join public.employee_documents d on d.tenant_id = place.id
    join public.employees e on e.tenant_id = d.tenant_id and e.id = d.employee_id
    where d.deleted_at is null and d.superseded_at is null and d.checked_at is not null
      and d.category <> 'other' and d.expires_on is not null
      and e.deleted_at is null and e.status <> 'ended'
      and not exists (
        select 1 from public.tenant_memberships m
        where m.tenant_id = e.tenant_id and m.user_id = e.user_id and m.status = 'active'
      )
  )
  update public.employee_documents d
  set reminded_stage = d.expires_on || ':' || due.stage
  from due
  where d.id = due.id and due.stage is not null
    and d.reminded_stage is distinct from d.expires_on || ':' || due.stage
  returning d.id, due.email, due.first_name, d.document_type, d.expires_on, due.stage;
$$;
revoke all on function app.claim_staff_document_emails(uuid) from public;
