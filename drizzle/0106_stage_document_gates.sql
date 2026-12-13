CREATE TABLE "pipeline_stage_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"document_type_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pipeline_stage_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pipeline_stage_documents_one_key" UNIQUE("tenant_id","stage_id","document_type_id")
);
--> statement-breakpoint
ALTER TABLE "pipeline_stage_documents" ADD CONSTRAINT "pipeline_stage_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stage_documents" ADD CONSTRAINT "pipeline_stage_documents_tenant_stage_fk" FOREIGN KEY ("tenant_id","stage_id") REFERENCES "public"."pipeline_stages"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_stage_documents" ADD CONSTRAINT "pipeline_stage_documents_tenant_type_fk" FOREIGN KEY ("tenant_id","document_type_id") REFERENCES "public"."document_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pipeline_stage_documents_type_idx" ON "pipeline_stage_documents" USING btree ("tenant_id","document_type_id");--> statement-breakpoint

-- Document stage gates (docs/database.md §6, ADR-106). Everyone in the business reads which
-- documents a stage needs (the opportunity page says why a move is blocked); settings.manage
-- changes them. A gate is added or removed, never edited.
alter table "pipeline_stage_documents" enable row level security;

create policy pipeline_stage_documents_read on "pipeline_stage_documents" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids()));
create policy pipeline_stage_documents_insert on "pipeline_stage_documents" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'settings.manage'))
  );
create policy pipeline_stage_documents_delete on "pipeline_stage_documents" for delete to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'settings.manage'))
  );
create policy feature_switch on "pipeline_stage_documents" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));

grant select, insert, delete on "pipeline_stage_documents" to authenticated;

--> statement-breakpoint

-- The documents an opportunity still needs before entering a stage: each gated, active type whose
-- requirement is missing or not yet verified or waived. Contact-level types are looked for on the
-- opportunity's person, opportunity-level ones on the opportunity, item-level ones on each live
-- item that is not lost. Security definer so a person who may move the opportunity but not see
-- documents is told what blocks the move (type names and statuses only, never files). Only server
-- code calls it, after its own record-scope check: the `app` schema is not exposed over the API.
create function app.stage_documents_missing(p_opportunity uuid, p_stage uuid)
returns table (type_name text, item_title text, status public.document_status)
language plpgsql stable security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
  opp record;
begin
  if t is null or t not in (select app.tenant_ids()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select o.id, o.contact_id into opp from public.opportunities o
  where o.tenant_id = t and o.id = p_opportunity and o.deleted_at is null;
  if not found then
    raise exception 'record not found' using errcode = 'P0002';
  end if;

  return query
  with gate as (
    select dt.id, dt.name, dt.level, dt.position
    from public.pipeline_stage_documents g
    join public.document_types dt
      on dt.tenant_id = g.tenant_id and dt.id = g.document_type_id and dt.is_active
    where g.tenant_id = t and g.stage_id = p_stage
  )
  select missing.name, missing.title, missing.status from (
    select gate.name, null::text as title, r.status, gate.position, 0 as item_position
    from gate
    left join public.document_requirements r
      on r.tenant_id = t and r.document_type_id = gate.id and r.contact_id = opp.contact_id
     and r.opportunity_id is null
    where gate.level = 'contact' and (r.status is null or r.status not in ('verified', 'waived'))
    union all
    select gate.name, null::text, r.status, gate.position, 0
    from gate
    left join public.document_requirements r
      on r.tenant_id = t and r.document_type_id = gate.id and r.opportunity_id = opp.id
     and r.opportunity_item_id is null
    where gate.level = 'opportunity' and (r.status is null or r.status not in ('verified', 'waived'))
    union all
    select gate.name, i.title, r.status, gate.position, i.position
    from gate
    join public.opportunity_items i
      on i.tenant_id = t and i.opportunity_id = opp.id and i.deleted_at is null
     and i.status <> 'lost'
    left join public.document_requirements r
      on r.tenant_id = t and r.document_type_id = gate.id and r.opportunity_item_id = i.id
    where gate.level = 'item' and (r.status is null or r.status not in ('verified', 'waived'))
  ) missing
  order by missing.position, missing.name, missing.item_position;
end;
$$;
revoke all on function app.stage_documents_missing(uuid, uuid) from public;
grant execute on function app.stage_documents_missing(uuid, uuid) to authenticated;

--> statement-breakpoint

-- A type that gates a stage of the opportunity's pipeline is needed on its checklist just as a
-- required one is, so the checklist fills with it from the start. Otherwise unchanged from 0103.
create or replace function app.ensure_document_checklist(p_opportunity uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
  opp record;
  added integer := 0;
  n integer;
  contact_types uuid[];
  opportunity_types uuid[];
  item_types uuid[];
begin
  if t is null or t not in (select app.tenant_ids()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select id, contact_id, pipeline_id into opp from public.opportunities
  where tenant_id = t and id = p_opportunity and deleted_at is null;
  if not found then
    raise exception 'record not found' using errcode = 'P0002';
  end if;

  select
    coalesce(array_agg(dt.id) filter (where dt.level = 'contact'), '{}'),
    coalesce(array_agg(dt.id) filter (where dt.level = 'opportunity'), '{}'),
    coalesce(array_agg(dt.id) filter (where dt.level = 'item'), '{}')
  into contact_types, opportunity_types, item_types
  from public.document_types dt
  where dt.tenant_id = t and dt.is_active
    and (dt.pipeline_id is null or dt.pipeline_id = opp.pipeline_id)
    and (dt.is_required or exists (
      select 1 from public.pipeline_stage_documents g
      join public.pipeline_stages s on s.tenant_id = g.tenant_id and s.id = g.stage_id
      where g.tenant_id = t and g.document_type_id = dt.id and s.pipeline_id = opp.pipeline_id
    ));

  insert into public.document_requirements (tenant_id, document_type_id, contact_id)
  select t, x.id, opp.contact_id from unnest(contact_types) as x(id)
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  insert into public.document_requirements (tenant_id, document_type_id, contact_id, opportunity_id)
  select t, x.id, opp.contact_id, opp.id from unnest(opportunity_types) as x(id)
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  insert into public.document_requirements
    (tenant_id, document_type_id, contact_id, opportunity_id, opportunity_item_id)
  select t, x.id, opp.contact_id, opp.id, i.id
  from public.opportunity_items i
  cross join unnest(item_types) as x(id)
  where i.tenant_id = t and i.opportunity_id = opp.id and i.deleted_at is null
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  return added;
end;
$$;
