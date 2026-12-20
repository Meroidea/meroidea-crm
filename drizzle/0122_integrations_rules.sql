-- Phase 4 integrations (ADR-117): a business's own mailbox, personal calendar feeds, webhooks in
-- and out, daily sales, merging organizations, and two gaps in merging people. See
-- docs/database.md §7f and docs/permissions.md.
--
-- Secrets never reach a session: the mailbox password is sealed in social_account_credentials
-- (no session grants), a calendar link and a webhook key are stored only as their sha256, and an
-- endpoint's signing secret is sealed with encryptField and never granted for reading. The sync,
-- the inbound route and the sender run on the server's privileged connection, from the hash or
-- from rows the database itself wrote, and act through the module services as a real person.

create trigger set_updated_at before update on "email_mailboxes"
  for each row execute function app.set_updated_at();
--> statement-breakpoint
create trigger set_updated_at before update on "webhook_endpoints"
  for each row execute function app.set_updated_at();
--> statement-breakpoint
create trigger set_updated_at before update on "daily_sales"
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
    when 'sales' then 'daily_sales'
    when 'webhooks' then 'webhooks'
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

-- Mailboxes: social.view sees which inbox reads a mailbox and how its last check went;
-- social.manage sets one up. The read position and the check's outcome belong to the sync.
create policy email_mailboxes_read on "email_mailboxes" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'social.view'))
  );
create policy email_mailboxes_insert on "email_mailboxes" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'social.manage'))
    and created_by = (select auth.uid())
    and uid_validity is null and last_uid is null and sync_claimed_at is null
    and last_checked_at is null and last_error is null
    and exists (select 1 from public.social_accounts a
                where a.tenant_id = email_mailboxes.tenant_id and a.id = email_mailboxes.account_id
                  and a.platform = 'email' and a.disconnected_at is null)
  );
create policy email_mailboxes_update on "email_mailboxes" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'social.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'social.manage'))
  );
create policy feature_switch on "email_mailboxes" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'email_channel')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'email_channel')));

grant select, insert on "email_mailboxes" to authenticated;
grant update (imap_host, imap_port, smtp_host, smtp_port, username) on "email_mailboxes"
  to authenticated;

--> statement-breakpoint

-- Pointing a mailbox somewhere else starts reading it afresh, from what arrives next.
create or replace function app.email_mailboxes_reset() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.imap_host is distinct from old.imap_host or new.imap_port is distinct from old.imap_port
     or new.username is distinct from old.username then
    new.uid_validity := null;
    new.last_uid := null;
    new.last_error := null;
  end if;
  return new;
end $$;
create trigger email_mailboxes_reset before update on "email_mailboxes"
  for each row execute function app.email_mailboxes_reset();

--> statement-breakpoint

-- Calendar feeds are their owner's alone. The link's hash is never granted.
create policy calendar_feeds_own on "calendar_feeds" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
  );
create policy calendar_feeds_insert on "calendar_feeds" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid()) and revoked_at is null and last_fetched_at is null
  );
create policy calendar_feeds_revoke on "calendar_feeds" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid()) and revoked_at is not null
  );

grant select (id, tenant_id, user_id, last_fetched_at, revoked_at, created_at) on "calendar_feeds"
  to authenticated;
-- Insert is granted on the whole table because Drizzle writes `default` into columns it is not
-- given; the policy above fixes what a new feed may contain.
grant insert on "calendar_feeds" to authenticated;
grant update (revoked_at) on "calendar_feeds" to authenticated;

--> statement-breakpoint

-- Webhook keys: webhooks.manage makes, renames and revokes them. A key acts as the person who
-- last saved it, so saving it makes it yours; the key's hash is never granted.
create policy webhook_keys_read on "webhook_keys" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
  );
create policy webhook_keys_insert on "webhook_keys" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and created_by = (select auth.uid())
    and revoked_at is null and revoked_by is null and last_used_at is null
  );
create policy webhook_keys_update on "webhook_keys" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and revoked_at is null
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and created_by = (select auth.uid())
    and (revoked_at is null or revoked_by = (select auth.uid()))
  );
create policy feature_switch on "webhook_keys" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')));

grant select (id, tenant_id, name, kind, key_prefix, settings, last_used_at, revoked_at,
  revoked_by, created_by, created_at) on "webhook_keys" to authenticated;
grant insert on "webhook_keys" to authenticated;
grant update (name, settings, created_by, revoked_at, revoked_by) on "webhook_keys"
  to authenticated;

--> statement-breakpoint

-- What arrived: read by webhooks.manage, written only by the inbound route.
create policy webhook_receipts_read on "webhook_receipts" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
  );
create policy feature_switch on "webhook_receipts" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')));
grant select on "webhook_receipts" to authenticated;

--> statement-breakpoint

-- Endpoints: the signing secret may be replaced but never read back.
create policy webhook_endpoints_read on "webhook_endpoints" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
  );
create policy webhook_endpoints_insert on "webhook_endpoints" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and created_by = (select auth.uid())
    and last_success_at is null and last_failure_at is null and paused_reason is null
    and deleted_at is null
  );
create policy webhook_endpoints_update on "webhook_endpoints" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and deleted_at is null
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
    and created_by = (select auth.uid())
  );
create policy feature_switch on "webhook_endpoints" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')));

grant select (id, tenant_id, name, url, events, is_active, paused_reason, last_success_at,
  last_failure_at, created_by, created_at, updated_at, deleted_at) on "webhook_endpoints"
  to authenticated;
grant insert on "webhook_endpoints" to authenticated;
grant update (name, url, events, is_active, paused_reason, secret_ciphertext, created_by,
  deleted_at) on "webhook_endpoints" to authenticated;

--> statement-breakpoint

create policy webhook_deliveries_read on "webhook_deliveries" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'webhooks.manage'))
  );
create policy feature_switch on "webhook_deliveries" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'webhooks')));
grant select on "webhook_deliveries" to authenticated;

--> statement-breakpoint

-- Queues an event for every live endpoint that listens for it. Ids only: the sender reads the
-- record when it posts, as the endpoint's person, so the body never shows more than they see.
create or replace function app.webhook_emit(
  p_tenant uuid, p_event text, p_subject_type text, p_subject uuid, p_dedupe text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.feature_enabled(p_tenant, 'webhooks') then
    return;
  end if;
  insert into public.webhook_deliveries
    (tenant_id, endpoint_id, event_type, subject_type, subject_id, dedupe_key)
  select e.tenant_id, e.id, p_event, p_subject_type, p_subject, p_dedupe
  from public.webhook_endpoints e
  where e.tenant_id = p_tenant and e.is_active and e.deleted_at is null
    and p_event = any (e.events)
  on conflict (endpoint_id, dedupe_key) do nothing;
end $$;
revoke all on function app.webhook_emit(uuid, text, text, uuid, text) from public;

--> statement-breakpoint

create or replace function app.contacts_webhook() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and new.anonymized_at is null then
    perform app.webhook_emit(new.tenant_id, 'contact.created', 'contact', new.id,
      'contact.created:' || new.id);
  end if;
  return null;
end $$;
create trigger contacts_webhook after insert on "contacts"
  for each row execute function app.contacts_webhook();

--> statement-breakpoint

create or replace function app.opportunities_webhook() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  stamp text := ((extract(epoch from clock_timestamp()) * 1000000)::bigint)::text;
begin
  if new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'INSERT' then
    perform app.webhook_emit(new.tenant_id, 'opportunity.created', 'opportunity', new.id,
      'opportunity.created:' || new.id);
    return null;
  end if;
  if new.stage_id is distinct from old.stage_id then
    perform app.webhook_emit(new.tenant_id, 'opportunity.stage_changed', 'opportunity', new.id,
      'opportunity.stage_changed:' || new.id || ':' || new.stage_id || ':' || stamp);
  end if;
  if new.status is distinct from old.status and new.status in ('won', 'lost') then
    perform app.webhook_emit(new.tenant_id, 'opportunity.' || new.status, 'opportunity', new.id,
      'opportunity.' || new.status || ':' || new.id || ':' || stamp);
  end if;
  return null;
end $$;
create trigger opportunities_webhook after insert or update of stage_id, status
  on "opportunities" for each row execute function app.opportunities_webhook();

--> statement-breakpoint

create or replace function app.invoices_webhook() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('sent', 'paid', 'void') then
    perform app.webhook_emit(new.tenant_id, 'invoice.' || new.status, 'invoice', new.id,
      'invoice.' || new.status || ':' || new.id || ':'
        || ((extract(epoch from clock_timestamp()) * 1000000)::bigint)::text);
  end if;
  return null;
end $$;
create trigger invoices_webhook after update of status on "invoices"
  for each row execute function app.invoices_webhook();

--> statement-breakpoint

create or replace function app.quotes_webhook() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('accepted', 'declined') then
    perform app.webhook_emit(new.tenant_id, 'quote.' || new.status, 'quote', new.id,
      'quote.' || new.status || ':' || new.id);
  end if;
  return null;
end $$;
create trigger quotes_webhook after update of status on "quotes"
  for each row execute function app.quotes_webhook();

--> statement-breakpoint

create or replace function app.tasks_webhook() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status = 'completed' then
    perform app.webhook_emit(new.tenant_id, 'task.completed', 'task', new.id,
      'task.completed:' || new.id || ':'
        || ((extract(epoch from clock_timestamp()) * 1000000)::bigint)::text);
  end if;
  return null;
end $$;
create trigger tasks_webhook after update of status on "tasks"
  for each row execute function app.tasks_webhook();

--> statement-breakpoint

-- "Send a test" from the endpoint's page, and "Send again" for one that failed.
create or replace function app.webhook_send_test(p_endpoint uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'webhooks.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.webhook_endpoints
                 where tenant_id = t and id = p_endpoint and deleted_at is null) then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  insert into public.webhook_deliveries
    (tenant_id, endpoint_id, event_type, subject_type, subject_id, dedupe_key)
  values (t, p_endpoint, 'ping', 'webhook_endpoint', p_endpoint,
    'ping:' || gen_random_uuid());
end $$;
revoke all on function app.webhook_send_test(uuid) from public;
grant execute on function app.webhook_send_test(uuid) to authenticated;

create or replace function app.webhook_retry_delivery(p_delivery uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'webhooks.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.webhook_deliveries
  set status = 'pending', attempts = 0, next_attempt_at = now(), claimed_at = null, error = null
  where tenant_id = t and id = p_delivery and status in ('failed', 'abandoned');
  if not found then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
end $$;
revoke all on function app.webhook_retry_delivery(uuid) from public;
grant execute on function app.webhook_retry_delivery(uuid) to authenticated;

--> statement-breakpoint

-- Daily sales: sales.view reads them; sales.record types them in, corrects and removes them.
-- Linking a day to the books needs books.record as well, in the database too.
create policy daily_sales_read on "daily_sales" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'sales.view'))
  );
create policy daily_sales_insert on "daily_sales" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'sales.record'))
    and created_by = (select auth.uid())
    and ledger_entry_id is null and posting_error is null and deleted_at is null
  );
create policy daily_sales_update on "daily_sales" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'sales.record'))
    and deleted_at is null
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'sales.record'))
  );
create policy feature_switch on "daily_sales" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'daily_sales')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'daily_sales')));

grant select, insert on "daily_sales" to authenticated;
grant update (business_date, location, gross, tax, cash, card, other, transactions, notes,
  ledger_entry_id, posting_error, deleted_at) on "daily_sales" to authenticated;

--> statement-breakpoint

create or replace function app.daily_sales_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if new.ledger_entry_id is distinct from old.ledger_entry_id
     and not app.has_permission(new.tenant_id, 'books.record') then
    raise exception 'Posting to the books needs permission to record money.'
      using errcode = '42501';
  end if;
  -- A posted day changes only together with its entry in the books.
  if old.ledger_entry_id is not null and new.ledger_entry_id is not distinct from old.ledger_entry_id
     and (new.business_date is distinct from old.business_date
       or new.gross is distinct from old.gross or new.tax is distinct from old.tax
       or new.deleted_at is distinct from old.deleted_at) then
    raise exception 'This day is in the books. Its entry is reversed when it changes.'
      using errcode = '42501';
  end if;
  return new;
end $$;
create trigger daily_sales_guard before update on "daily_sales"
  for each row execute function app.daily_sales_guard();

--> statement-breakpoint

-- Merging people (0057, 0119) also moves their inbox conversations and knowledge base reads.
create or replace function app.merge_contact_inbox(p_keep uuid, p_drop uuid) returns void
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
  update public.social_conversations set contact_id = p_keep
  where tenant_id = t and contact_id = p_drop;
  update public.kb_article_views set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
  update public.kb_article_links set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
end $$;
revoke all on function app.merge_contact_inbox(uuid, uuid) from public;
grant execute on function app.merge_contact_inbox(uuid, uuid) to authenticated;

--> statement-breakpoint

-- Folds one organization into another: its people, opportunities, items, tickets, activities and
-- partner record move to the kept one. Two partner records cannot become one, so that is refused.
create or replace function app.merge_organization_references(p_keep uuid, p_drop uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'organizations.merge') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_keep = p_drop or (
    select count(*) from public.organizations
    where tenant_id = t and id in (p_keep, p_drop) and deleted_at is null
  ) <> 2 then
    raise exception 'records not found' using errcode = 'P0002';
  end if;
  if (select count(*) from public.partners where tenant_id = t and organization_id in (p_keep, p_drop)) > 1 then
    raise exception 'Both organizations are partners.' using errcode = '23505';
  end if;

  delete from public.contact_organizations d
  using public.contact_organizations k
  where d.tenant_id = t and d.organization_id = p_drop
    and k.tenant_id = t and k.organization_id = p_keep
    and k.contact_id = d.contact_id and k.relationship = d.relationship;
  update public.contact_organizations set organization_id = p_keep
  where tenant_id = t and organization_id = p_drop;

  update public.partners set organization_id = p_keep where tenant_id = t and organization_id = p_drop;
  update public.opportunities set organization_id = p_keep
  where tenant_id = t and organization_id = p_drop;
  update public.opportunity_items set organization_id = p_keep
  where tenant_id = t and organization_id = p_drop;
  update public.tickets set organization_id = p_keep where tenant_id = t and organization_id = p_drop;
  update public.activities set organization_id = p_keep
  where tenant_id = t and organization_id = p_drop;
end $$;
revoke all on function app.merge_organization_references(uuid, uuid) from public;
grant execute on function app.merge_organization_references(uuid, uuid) to authenticated;

--> statement-breakpoint

-- "Not the same": a pair marked in Find and merge duplicates is not offered again. Marking and
-- unmarking need the merge permission for that kind of record, and are always in your own name.
create policy duplicate_dismissals_read on "duplicate_dismissals" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()),
      case kind when 'contact' then 'contacts.merge' else 'organizations.merge' end))
  );
create policy duplicate_dismissals_insert on "duplicate_dismissals" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()),
      case kind when 'contact' then 'contacts.merge' else 'organizations.merge' end))
    and dismissed_by = (select auth.uid())
  );
create policy duplicate_dismissals_delete on "duplicate_dismissals" for delete to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()),
      case kind when 'contact' then 'contacts.merge' else 'organizations.merge' end))
  );
create policy feature_switch on "duplicate_dismissals" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));
grant select, insert, delete on "duplicate_dismissals" to authenticated;

--> statement-breakpoint

-- Existing workspaces get the new permissions as new ones' roles do: the Admin everything, and
-- Managers merging organizations and the daily sales. Each stays off until the platform owner
-- switches its feature on.
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, p.permission, null
from public.roles r
join (values
  ('owner', 'organizations.merge'), ('owner', 'sales.view'), ('owner', 'sales.record'),
  ('owner', 'webhooks.manage'),
  ('manager', 'organizations.merge'), ('manager', 'sales.view'), ('manager', 'sales.record')
) as p(role_key, permission) on p.role_key = r.key
on conflict (role_id, permission) do nothing;
