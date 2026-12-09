-- Document reminders (docs/database.md §6 and §12, ADR-106). One function checks a business's
-- checklists and writes in-app notices with dedupe keys, like app.sweep_lead_alerts: it runs from
-- the daily scheduled sweep and, at most every quarter hour, while the business's people use the
-- app. Notices carry the document type and the person's name inside the workspace; their emails
-- say only that a document needs attention (rules/security.md).
--
-- Who hears: the owner of the record the requirement belongs to (the contact for contact-level
-- documents, the item or else the opportunity for the others), when that person may see
-- documents. With no such owner, everyone who may verify documents across the business does, so
-- a reminder is never lost on an unowned record.
--
-- When: a document received or verified is flagged once when it is 60 days from expiring
-- (EXPIRY_WARNING_DAYS in src/modules/documents/formats.ts) and once when it expires (only within
-- 30 days of the date, so switching this on never floods anyone with old expiries). A document
-- still pending or rejected is flagged once when its due date passes (within 7 days). A new
-- expiry or due date is a new key, so the next document is reminded about in its turn.
create function app.sweep_document_alerts(p_tenant uuid)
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
      and (r.opportunity_item_id is null or (i.deleted_at is null and i.status = 'open'))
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

--> statement-breakpoint

-- Only the scheduler and the in-app sweep (both through the privileged connection) call it.
revoke all on function app.sweep_document_alerts(uuid) from public;

