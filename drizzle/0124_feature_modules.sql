-- Modules and sub-modules (ADR-118). The platform owner now switches on each sidebar item on its
-- own, so the features that covered several (crm, purchasing, staff, and quotes inside invoices)
-- are split into one key per sub-module, and automations, always on until now, gets a switch.
--
-- Every business keeps exactly what it had: each old key gains the sub-modules it covered. The old
-- keys stay on the businesses for one release, so a server still running the previous code while
-- this release rolls out sees no change; the new code ignores them and drops them when a
-- business's features are next saved.

update public.tenants t
set features = (
  select coalesce(array_agg(distinct key order by key), '{}'::text[])
  from unnest(
    t.features
    || case when 'crm' = any(t.features) then array[
         'contacts', 'leads', 'organizations', 'opportunities', 'pipeline', 'checklists',
         'partners', 'reports', 'imports'] else '{}'::text[] end
    || case when 'purchasing' = any(t.features) then array['suppliers', 'orders'] else '{}'::text[] end
    || case when 'staff' = any(t.features) then array['hiring'] else '{}'::text[] end
    -- Quotes were part of invoices; they are for contacts, so only where those were on too.
    || case when 'invoices' = any(t.features) and 'crm' = any(t.features)
         then array['quotes'] else '{}'::text[] end
    || array['automations']
  ) as key
);

--> statement-breakpoint

-- Which sub-module each permission belongs to (src/lib/features.ts must match). One permission,
-- importing contacts, belongs to a different sub-module from the rest of its family.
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

-- Tables that belong to one sub-module get that sub-module's switch. A restrictive policy only
-- ever takes rows away from the permissive ones. Tables that had the old combined switch are
-- given the new one; the automation tables get one for the first time.
do $$
declare
  entry record;
begin
  for entry in
    select * from (values
      ('contacts', 'contacts'), ('contact_links', 'contacts'),
      ('custom_field_definitions', 'contacts'), ('email_templates', 'contacts'),
      ('lead_reasons', 'contacts'), ('lead_sources', 'contacts'), ('lead_statuses', 'contacts'),
      ('lead_sub_sources', 'contacts'), ('sequences', 'contacts'),
      ('sequence_enrollments', 'contacts'), ('duplicate_dismissals', 'contacts'),
      ('lead_intake_events', 'leads'), ('routing_rules', 'leads'), ('web_forms', 'leads'),
      ('import_batches', 'imports'),
      ('organizations', 'organizations'), ('contact_organizations', 'organizations'),
      ('opportunities', 'opportunities'), ('opportunity_contacts', 'opportunities'),
      ('opportunity_items', 'opportunities'), ('pipelines', 'opportunities'),
      ('pipeline_stages', 'opportunities'), ('stage_history', 'opportunities'),
      ('stage_approvals', 'opportunities'), ('lost_reasons', 'opportunities'),
      ('documents', 'checklists'), ('document_types', 'checklists'),
      ('document_requirements', 'checklists'), ('document_requests', 'checklists'),
      ('document_request_items', 'checklists'), ('pipeline_stage_documents', 'checklists'),
      ('partners', 'partners'),
      ('quotes', 'quotes'), ('quote_lines', 'quotes'),
      ('suppliers', 'suppliers'), ('supplier_items', 'suppliers'),
      ('purchase_orders', 'orders'), ('purchase_order_lines', 'orders'),
      ('automations', 'automations'), ('automation_actions', 'automations'),
      ('automation_runs', 'automations')
    ) as t(table_name, feature)
  loop
    execute format('drop policy if exists feature_switch on public.%I', entry.table_name);
    execute format(
      'create policy feature_switch on public.%I as restrictive for all to authenticated
         using ((select app.feature_enabled((select app.active_tenant_id()), %L)))
         with check ((select app.feature_enabled((select app.active_tenant_id()), %L)))',
      entry.table_name, entry.feature, entry.feature
    );
  end loop;

  -- Nothing may still be switched by a key that no longer names a sub-module.
  if exists (
    select 1 from pg_policies
    where policyname = 'feature_switch'
      and qual ~ '''(crm|purchasing)'''
  ) then
    raise exception 'a feature_switch policy still names an old feature';
  end if;
end;
$$;

--> statement-breakpoint

-- The daily reminder sweeps follow the sub-module they serve: lead alerts follow Leads, document
-- reminders follow Checklists. Only the feature test changes, so the bodies are rewritten in place.
do $$
declare
  fn record;
  body text;
  changed text;
begin
  for fn in
    select * from (values
      ('app.sweep_lead_alerts(uuid)', 'leads'),
      ('app.sweep_document_alerts(uuid)', 'checklists')
    ) as t(signature, feature)
  loop
    body := pg_get_functiondef(fn.signature::regprocedure);
    changed := replace(body, '''crm'' = any(t.features)', format('%L = any(t.features)', fn.feature));
    if changed = body then
      raise exception '% no longer tests the crm feature as expected', fn.signature;
    end if;
    execute changed;
  end loop;
end;
$$;
