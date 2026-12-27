-- The calendar (ADR-141): who may see and change the dates people add. Dates from other areas are
-- read through those areas' own tables and policies; only birthdays need a function here.

create or replace function app.permission_feature(perm text) returns text
language sql immutable set search_path = '' as $$
  select case
    when perm = 'contacts.import' then 'imports'
    else case split_part(perm, '.', 1)
      when 'contacts' then 'contacts'
      when 'activities' then 'contacts'
      when 'opportunities' then 'opportunities'
      when 'revenue' then 'opportunities'
      when 'products' then 'opportunities'
      when 'documents' then 'checklists'
      when 'partners' then 'partners'
      when 'organizations' then 'organizations'
      when 'reports' then 'reports'
      when 'tasks' then 'tasks'
      when 'calendar' then 'calendar'
      when 'rosters' then 'roster'
      when 'timeoff' then 'timeoff'
      when 'timesheets' then 'timesheets'
      when 'employees' then 'staff'
      when 'recruitment' then 'recruitment'
      when 'reviews' then 'reviews'
      when 'tickets' then 'helpdesk'
      when 'projects' then 'projects'
      when 'productivity' then 'productivity'
      when 'inventory' then 'inventory'
      when 'purchasing' then 'suppliers'
      when 'files' then 'files'
      when 'invoices' then 'invoices'
      when 'quotes' then 'quotes'
      when 'sales' then 'daily_sales'
      when 'webhooks' then 'webhooks'
      when 'automations' then 'automations'
      when 'expenses' then 'expenses'
      when 'payroll' then 'payroll'
      when 'concerns' then 'concerns'
      when 'training' then 'training'
      when 'books' then 'books'
      when 'social' then 'inbox'
      when 'kb' then 'knowledge_base'
      when 'ai' then 'ai_assistant'
      when 'portal' then 'client_portal'
      else null
    end
  end;
$$;

--> statement-breakpoint

alter table "calendar_entries" enable row level security;
--> statement-breakpoint

create trigger set_updated_at before update on "calendar_entries"
  for each row execute function app.set_updated_at();

--> statement-breakpoint

-- The signed-in person's role in the business they have open.
create function app.my_role_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.role_id from public.tenant_memberships m
  where m.tenant_id = app.active_tenant_id() and m.user_id = auth.uid() and m.status = 'active';
$$;
revoke all on function app.my_role_id() from public;
grant execute on function app.my_role_id() to authenticated;

--> statement-breakpoint

-- Whether the signed-in person belongs to the business, rather than visiting on support.
create function app.is_own_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tenant_memberships m
    where m.tenant_id = app.active_tenant_id() and m.user_id = auth.uid()
      and m.status = 'active' and not m.is_support);
$$;
revoke all on function app.is_own_member() from public;
grant execute on function app.is_own_member() to authenticated;

--> statement-breakpoint

-- Seeing a date: your own; everyone's; one that names you; one for your role. Whoever manages the
-- calendar also sees every role's dates, or could not look after them. Nobody else, the Admin
-- included, sees a private date or one shared with chosen people.
create policy calendar_entries_read on "calendar_entries" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'calendar.view'))
    and (
      owner_user_id = (select auth.uid())
      or audience = 'everyone'
      or (audience = 'people' and (select auth.uid()) = any (audience_user_ids))
      or (audience = 'roles' and (
        (select app.my_role_id()) = any (audience_role_ids)
        or (select app.has_permission((select app.active_tenant_id()), 'calendar.manage'))))
    )
  );
create policy calendar_entries_insert on "calendar_entries" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'calendar.create'))
    and (select app.is_own_member())
    and owner_user_id = (select auth.uid()) and deleted_at is null
    and (audience in ('me', 'people')
         or (select app.has_permission((select app.active_tenant_id()), 'calendar.manage')))
  );
-- People change their own; a manager changes shared ones, and cannot make someone else's private.
-- Removing your own stays possible after losing the right to share with everyone.
create policy calendar_entries_update on "calendar_entries" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and deleted_at is null
    and (
      (owner_user_id = (select auth.uid())
        and (select app.has_permission((select app.active_tenant_id()), 'calendar.create')))
      or (audience in ('roles', 'everyone')
        and (select app.has_permission((select app.active_tenant_id()), 'calendar.manage')))
    )
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (owner_user_id = (select auth.uid())
        and (audience in ('me', 'people') or deleted_at is not null))
      or (audience in ('roles', 'everyone')
        and (select app.has_permission((select app.active_tenant_id()), 'calendar.manage')))
    )
  );
create policy feature_switch on "calendar_entries" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'calendar')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'calendar')));

grant select, insert on "calendar_entries" to authenticated;
grant update (title, kind, starts_on, ends_on, all_day, starts_at, ends_at, repeats, repeats_until,
  location, note, audience, audience_user_ids, audience_role_ids, updated_by, deleted_at)
  on "calendar_entries" to authenticated;

--> statement-breakpoint

-- The people and roles a date names must belong to the same business. Checked only when they
-- change, so someone leaving later does not make the date impossible to edit.
create function app.calendar_audience_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' or new.audience_user_ids is distinct from old.audience_user_ids)
     and exists (
       select 1 from unnest(new.audience_user_ids) as wanted(id)
       where not exists (select 1 from public.tenant_memberships m
                         where m.tenant_id = new.tenant_id and m.user_id = wanted.id)) then
    raise exception 'calendar_unknown_person' using errcode = '23503';
  end if;
  if (tg_op = 'INSERT' or new.audience_role_ids is distinct from old.audience_role_ids)
     and exists (
       select 1 from unnest(new.audience_role_ids) as wanted(id)
       where not exists (select 1 from public.roles r
                         where r.tenant_id = new.tenant_id and r.id = wanted.id)) then
    raise exception 'calendar_unknown_role' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function app.calendar_audience_check() from public;
create trigger calendar_audience_check before insert or update on "calendar_entries"
  for each row execute function app.calendar_audience_check();

--> statement-breakpoint

-- Birthdays of current staff, from their staff records: the day and month, never the year or an
-- age (ADR-131 keeps the date someone gives at the age check private, and it is not used here).
-- The staff records themselves stay readable only with employees.manage.
create function app.staff_birthdays()
returns table (employee_id uuid, full_name text, birth_month integer, birth_day integer)
language sql stable security definer set search_path = '' as $$
  select e.id,
    coalesce(nullif(btrim(e.preferred_name), ''), e.first_name) || ' ' || e.last_name,
    extract(month from e.date_of_birth)::int, extract(day from e.date_of_birth)::int
  from public.employees e
  where e.tenant_id = app.active_tenant_id()
    and e.tenant_id in (select app.tenant_ids())
    and app.has_permission(e.tenant_id, 'calendar.birthdays')
    and app.feature_enabled(e.tenant_id, 'staff')
    and e.status = 'active' and e.deleted_at is null and e.date_of_birth is not null;
$$;
revoke all on function app.staff_birthdays() from public;
grant execute on function app.staff_birthdays() to authenticated;

--> statement-breakpoint

-- Existing businesses' roles get what new ones' do. The calendar itself stays off until the platform
-- owner switches it on.
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, p.permission, null
from public.roles r
join (values
  ('owner', 'calendar.view'), ('owner', 'calendar.create'), ('owner', 'calendar.manage'),
  ('owner', 'calendar.birthdays'),
  ('manager', 'calendar.view'), ('manager', 'calendar.create'), ('manager', 'calendar.manage'),
  ('manager', 'calendar.birthdays'),
  ('member', 'calendar.view'), ('member', 'calendar.create')
) as p(role_key, permission) on p.role_key = r.key
on conflict (role_id, permission) do nothing;
