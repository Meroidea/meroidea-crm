-- Custom SQL migration file, put your code below! ---- Fixes found in review (ADR-106 §16 and the reminders).

-- 1. Reminders skipped documents on won items. The Checklists page, the stage gates and customer
-- links all count every item that is not lost (an item won is often the one whose documents
-- matter most), so the reminders now do the same. Otherwise as in 0105.
create or replace function app.sweep_document_alerts(p_tenant uuid)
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
    and 'crm' = any(t.features);
  if not found then
    return 0;
  end if;
  today := (now() at time zone tz)::date;

  with members as (
    select m.user_id, rp.permission, rp.scope
    from public.tenant_memberships m
    join public.role_permissions rp on rp.tenant_id = m.tenant_id and rp.role_id = m.role_id
    where m.tenant_id = p_tenant and m.status = 'active' and not m.is_support
      and rp.permission in ('documents.view', 'documents.verify')
  ),
  viewers as (
    select distinct user_id from members where permission = 'documents.view'
  ),
  verifiers as (
    select distinct user_id from members
    where permission = 'documents.verify' and (scope is null or scope = 'all')
  ),
  due as (
    select r.id, dt.name as type_name, c.full_name,
      case when r.opportunity_id is null then '/contacts/' || r.contact_id
           else '/opportunities/' || r.opportunity_id end as url,
      case when r.opportunity_id is null then c.owner_user_id
           else coalesce(i.owner_user_id, o.owner_user_id) end as owner_id,
      case
        when r.status in ('received', 'verified')
          and r.expires_on between today and today + 60 then 'document_expiring'
        when r.status in ('received', 'verified')
          and r.expires_on between today - 30 and today - 1 then 'document_expired'
        when r.status in ('pending', 'rejected')
          and r.due_date between today - 7 and today - 1 then 'document_overdue'
      end as kind,
      r.expires_on, r.due_date
    from public.document_requirements r
    join public.document_types dt on dt.tenant_id = r.tenant_id and dt.id = r.document_type_id
    join public.contacts c on c.tenant_id = r.tenant_id and c.id = r.contact_id
    left join public.opportunities o on o.tenant_id = r.tenant_id and o.id = r.opportunity_id
    left join public.opportunity_items i
      on i.tenant_id = r.tenant_id and i.id = r.opportunity_item_id
    where r.tenant_id = p_tenant
      and c.deleted_at is null and c.anonymized_at is null
      and (r.opportunity_id is null or (o.deleted_at is null and o.status = 'open'))
      and (r.opportunity_item_id is null or (i.deleted_at is null and i.status <> 'lost'))
      and (r.expires_on between today - 30 and today + 60
           or r.due_date between today - 7 and today - 1)
  )
  insert into public.notifications (tenant_id, user_id, type, title, url, dedupe_key, email_wanted)
  select p_tenant, rcpt.user_id, d.kind,
    case d.kind
      when 'document_expiring' then
        d.type_name || ' expires on ' || to_char(d.expires_on, 'FMDD Mon YYYY') || ': ' || d.full_name
      when 'document_expired' then
        d.type_name || ' expired on ' || to_char(d.expires_on, 'FMDD Mon YYYY') || ': ' || d.full_name
      else
        d.type_name || ' was due on ' || to_char(d.due_date, 'FMDD Mon YYYY') || ': ' || d.full_name
    end,
    d.url,
    case d.kind
      when 'document_expiring' then 'doc-expiring:' || d.id || ':' || d.expires_on
      when 'document_expired' then 'doc-expired:' || d.id || ':' || d.expires_on
      else 'doc-overdue:' || d.id || ':' || d.due_date
    end,
    true
  from due d
  cross join lateral (
    select d.owner_id as user_id
    where d.owner_id in (select user_id from viewers)
    union all
    select v.user_id from verifiers v
    where d.owner_id is null or d.owner_id not in (select user_id from viewers)
  ) rcpt
  where d.kind is not null
  on conflict do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke all on function app.sweep_document_alerts(uuid) from public;

--> statement-breakpoint

-- 2. The link's email is sent after the request is committed, never inside its transaction (a
-- timeout after delivery would otherwise roll back the request and leave a dead link in the
-- customer's inbox). Once the provider accepts it, the sender marks the request emailed here:
-- only their own, unrevoked request in the business they have open. Sessions are not granted
-- `emailed` for update, so nothing else can change it.
create function app.mark_document_request_emailed(p_request uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'documents.upload') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.document_requests
  set emailed = true
  where tenant_id = t and id = p_request and created_by = (select auth.uid())
    and revoked_at is null;
end;
$$;
revoke all on function app.mark_document_request_emailed(uuid) from public;
grant execute on function app.mark_document_request_emailed(uuid) to authenticated;

--> statement-breakpoint

-- 3. A request's items, in the database as well as the service: added only by the person who
-- created that request, while it is unrevoked, and only for that request's own person.
drop policy document_request_items_insert on "document_request_items";
create policy document_request_items_insert on "document_request_items" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
    and exists (
      select 1 from public.document_requests q
      join public.document_requirements r
        on r.tenant_id = q.tenant_id and r.contact_id = q.contact_id
      where q.tenant_id = document_request_items.tenant_id
        and q.id = document_request_items.request_id
        and q.created_by = (select auth.uid())
        and q.revoked_at is null
        and r.id = document_request_items.requirement_id
    )
  );
