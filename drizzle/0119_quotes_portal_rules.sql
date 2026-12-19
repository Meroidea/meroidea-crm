-- Quotes and the client portal (ADR-116): who may read and write what, a guard on quote status
-- changes, the feature mapping for the new permission families, merge and erasure, and the new
-- permissions for existing workspaces. See docs/database.md §7e and §6a, docs/permissions.md.
--
-- Customers have no login. Viewing the portal and accepting or declining a quote run on the
-- server's privileged connection in src/modules/portal/public.ts, starting from the link's hash.
-- Signed-in people therefore get no grant on the link's hash, nor on the columns that record the
-- customer's decision: otherwise a staff member could mark a quote accepted through the REST API.

create trigger set_updated_at before update on "quotes"
  for each row execute function app.set_updated_at();

--> statement-breakpoint

create or replace function app.permission_feature(perm text) returns text
language sql immutable set search_path = '' as $$
  select case split_part(perm, '.', 1)
    when 'contacts' then 'crm'
    when 'opportunities' then 'crm'
    when 'revenue' then 'crm'
    when 'activities' then 'crm'
    when 'documents' then 'crm'
    when 'partners' then 'crm'
    when 'organizations' then 'crm'
    when 'products' then 'crm'
    when 'reports' then 'crm'
    when 'tasks' then 'tasks'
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
    when 'purchasing' then 'purchasing'
    when 'files' then 'files'
    when 'invoices' then 'invoices'
    when 'quotes' then 'invoices'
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
  end;
$$;

--> statement-breakpoint

-- A session may send a draft, send it again, withdraw a sent quote, reassign it, link the invoice
-- raised from an accepted one, and remove one nobody agreed to. What the customer was sent stays
-- as sent; accepting and declining happen on the privileged connection only.
create or replace function app.quotes_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if new.decided_at is distinct from old.decided_at
     or new.decision_name is distinct from old.decision_name
     or new.decision_note is distinct from old.decision_note then
    raise exception 'Only the customer can accept or decline a quote.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status
     and not ((old.status = 'draft' and new.status = 'sent')
           or (old.status = 'sent' and new.status = 'withdrawn')) then
    raise exception 'That change to a quote is not allowed.' using errcode = '42501';
  end if;
  if new.invoice_id is distinct from old.invoice_id
     and not (old.invoice_id is null and old.status = 'accepted') then
    raise exception 'Only an accepted quote becomes an invoice, once.' using errcode = '42501';
  end if;
  if new.deleted_at is not null and old.deleted_at is null
     and old.status not in ('draft', 'declined', 'withdrawn') then
    raise exception 'A quote that is out with the customer, or accepted, cannot be removed.'
      using errcode = '42501';
  end if;
  if old.status <> 'draft' and (
       new.title is distinct from old.title
    or new.contact_id is distinct from old.contact_id
    or new.opportunity_id is distinct from old.opportunity_id
    or new.customer_name is distinct from old.customer_name
    or new.customer_email is distinct from old.customer_email
    or new.from_details is distinct from old.from_details
    or new.issue_date is distinct from old.issue_date
    or new.valid_until is distinct from old.valid_until
    or new.notes is distinct from old.notes
    or new.tax_rate is distinct from old.tax_rate
    or new.subtotal is distinct from old.subtotal
    or new.tax_total is distinct from old.tax_total
    or new.total is distinct from old.total
    or ((new.sent_at is distinct from old.sent_at or new.sent_by is distinct from old.sent_by)
        and not (old.status = 'sent' and new.status = 'sent'))) then
    raise exception 'A sent quote cannot be changed. Withdraw it and make a new one.'
      using errcode = '42501';
  end if;
  return new;
end $$;

create trigger quotes_guard before update on "quotes"
  for each row execute function app.quotes_guard();

--> statement-breakpoint

create policy quotes_read on "quotes" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.view'))
  );
create policy quotes_insert on "quotes" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.manage'))
    and created_by = (select auth.uid())
    and status = 'draft' and decided_at is null and decision_name is null
    and decision_note is null and invoice_id is null and sent_at is null and sent_by is null
    and deleted_at is null
  );
create policy quotes_update on "quotes" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.manage'))
  );
create policy feature_switch on "quotes" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'invoices')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'invoices')));

-- Lines are replaced as a set, and only while the quote is a draft.
create policy quote_lines_read on "quote_lines" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.view'))
  );
create policy quote_lines_insert on "quote_lines" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.manage'))
    and exists (select 1 from public.quotes q
                where q.tenant_id = quote_lines.tenant_id and q.id = quote_lines.quote_id
                  and q.status = 'draft' and q.deleted_at is null)
  );
create policy quote_lines_delete on "quote_lines" for delete to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'quotes.manage'))
    and exists (select 1 from public.quotes q
                where q.tenant_id = quote_lines.tenant_id and q.id = quote_lines.quote_id
                  and q.status = 'draft' and q.deleted_at is null)
  );
create policy feature_switch on "quote_lines" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'invoices')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'invoices')));

grant select, insert on "quotes" to authenticated;
grant update (status, owner_user_id, title, contact_id, opportunity_id, customer_name,
  customer_email, from_details, issue_date, valid_until, notes, tax_rate, subtotal, tax_total,
  total, sent_at, sent_by, invoice_id, updated_by, deleted_at) on "quotes" to authenticated;
grant select, insert, delete on "quote_lines" to authenticated;

--> statement-breakpoint

-- Portal links: portal.share sends and withdraws them, always in the sender's own name.
create policy portal_links_read on "portal_links" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'portal.share'))
  );
create policy portal_links_insert on "portal_links" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'portal.share'))
    and created_by = (select auth.uid())
    and revoked_at is null and revoked_by is null and last_viewed_at is null
    and emailed = false
    and expires_at > now() and expires_at <= now() + interval '91 days'
  );
create policy portal_links_revoke on "portal_links" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'portal.share'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'portal.share'))
    and revoked_by = (select auth.uid()) and revoked_at is not null
  );
create policy feature_switch on "portal_links" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'client_portal')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'client_portal')));

grant select (id, tenant_id, contact_id, opportunity_id, expires_at, emailed, last_viewed_at,
  revoked_at, revoked_by, created_by, created_at) on "portal_links" to authenticated;
-- Insert is granted on the whole table because Drizzle writes `default` into columns it is not
-- given; the policy above fixes what a new link may contain.
grant insert on "portal_links" to authenticated;
grant update (revoked_at, revoked_by) on "portal_links" to authenticated;

--> statement-breakpoint

-- The link is saved and committed before its email goes out; this then records that it went.
create or replace function app.mark_portal_link_emailed(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'portal.share') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.portal_links set emailed = true
  where tenant_id = t and id = p_link and created_by = auth.uid() and revoked_at is null;
end $$;
revoke all on function app.mark_portal_link_emailed(uuid) from public;
grant execute on function app.mark_portal_link_emailed(uuid) to authenticated;

--> statement-breakpoint

-- Merging people moves the duplicate's quotes and portal links onto the kept record.
create or replace function app.merge_contact_portal(p_keep uuid, p_drop uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'contacts.merge') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_keep = p_drop or (
    select count(*) from public.contacts
    where tenant_id = t and id in (p_keep, p_drop) and deleted_at is null
  ) <> 2 then
    raise exception 'records not found' using errcode = 'P0002';
  end if;
  update public.quotes set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
  update public.portal_links set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
end $$;
revoke all on function app.merge_contact_portal(uuid, uuid) from public;
grant execute on function app.merge_contact_portal(uuid, uuid) to authenticated;

-- Erasing a person on request closes their portal links and clears their name, address and
-- words from quotes. The amounts stay: they are the business's own record of what it offered.
create or replace function app.erase_contact_portal(p_contact uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'contacts.anonymize') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contacts where tenant_id = t and id = p_contact) then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  update public.portal_links set revoked_at = coalesce(revoked_at, now())
  where tenant_id = t and contact_id = p_contact;
  update public.quotes
  set customer_name = 'Erased', customer_email = null,
      decision_name = case when decision_name is null then null else 'Erased' end,
      decision_note = null,
      status = case when status = 'sent' then 'withdrawn'::public.quote_status else status end
  where tenant_id = t and contact_id = p_contact;
end $$;
revoke all on function app.erase_contact_portal(uuid) from public;
grant execute on function app.erase_contact_portal(uuid) to authenticated;

--> statement-breakpoint

-- Existing workspaces get the new permissions as new ones' roles do: the Admin everything,
-- Managers their team's quotes, Staff their own, and everyone may share the portal (which stays
-- off until the platform owner switches the feature on).
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, p.permission, p.scope::public.permission_scope
from public.roles r
join (values
  ('owner', 'quotes.view', 'all'), ('owner', 'quotes.manage', 'all'), ('owner', 'portal.share', null),
  ('manager', 'quotes.view', 'team'), ('manager', 'quotes.manage', 'team'), ('manager', 'portal.share', null),
  ('member', 'quotes.view', 'own'), ('member', 'quotes.manage', 'own'), ('member', 'portal.share', null)
) as p(role_key, permission, scope) on p.role_key = r.key
on conflict (role_id, permission) do nothing;
