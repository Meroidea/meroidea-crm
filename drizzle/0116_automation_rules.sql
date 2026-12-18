-- Automations (ADR-114): rules, their steps, the events that start them and the log of runs.
-- Rules are for `automations.manage`. Events are written only by the triggers and the stale
-- sweep below (security definer), never by a session, so nobody can start a rule with an
-- event that did not happen. Runs are written by the runner. Sessions may read both.

alter table "automations" enable row level security;
--> statement-breakpoint
alter table "automation_actions" enable row level security;
--> statement-breakpoint
alter table "automation_events" enable row level security;
--> statement-breakpoint
alter table "automation_runs" enable row level security;
--> statement-breakpoint
grant select, insert, update on "automations" to authenticated;
--> statement-breakpoint
grant select, insert, delete on "automation_actions" to authenticated;
--> statement-breakpoint
grant select on "automation_events", "automation_runs" to authenticated;
--> statement-breakpoint
create trigger set_updated_at before update on "automations"
  for each row execute function app.set_updated_at();
--> statement-breakpoint

create policy automations_read on "automations" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint
-- Whoever saves a rule is the one it runs as: nobody can make a rule act with another person's
-- permissions.
create policy automations_insert on "automations" for insert to authenticated
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage'))
    and run_as_user_id = (select auth.uid()));
--> statement-breakpoint
create policy automations_update on "automations" for update to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage'))
    and run_as_user_id = (select auth.uid()));
--> statement-breakpoint
create policy automation_actions_read on "automation_actions" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint
create policy automation_actions_write on "automation_actions" for insert to authenticated
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint
create policy automation_actions_delete on "automation_actions" for delete to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint
create policy automation_events_read on "automation_events" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint
create policy automation_runs_read on "automation_runs" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'automations.manage')));
--> statement-breakpoint

-- Records an event, only when the business has a live rule for it (so the table stays small).
-- Ids only: never a name or anything a customer wrote.
create or replace function app.automation_emit(
  p_tenant uuid, p_type text, p_subject_type text, p_subject uuid, p_payload jsonb, p_dedupe text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.automations a
    where a.tenant_id = p_tenant and a.trigger = p_type and a.is_active and a.deleted_at is null
  ) then
    return;
  end if;
  insert into public.automation_events
    (tenant_id, type, subject_type, subject_id, payload, dedupe_key, actor_user_id)
  values (p_tenant, p_type, p_subject_type, p_subject, p_payload, p_dedupe, auth.uid())
  on conflict (tenant_id, dedupe_key) do nothing;
end;
$$;
--> statement-breakpoint
revoke all on function app.automation_emit(uuid, text, text, uuid, jsonb, text) from public;
--> statement-breakpoint

-- An opportunity entered a new stage (a person's move, an approval or an item moving it).
create or replace function app.opportunities_automation_stage() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and new.stage_id is distinct from old.stage_id then
    perform app.automation_emit(
      new.tenant_id, 'opportunity.stage_changed', 'opportunity', new.id,
      jsonb_build_object(
        'pipelineId', new.pipeline_id, 'fromStageId', old.stage_id,
        'toStageId', new.stage_id, 'status', new.status),
      'stage:' || new.id || ':' || new.stage_id || ':'
        || (extract(epoch from new.stage_entered_at) * 1000)::bigint);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger opportunities_automation_stage after update of stage_id on "opportunities"
  for each row execute function app.opportunities_automation_stage();
--> statement-breakpoint

-- Stock fell to or below its reorder level: only when it crosses the line, not on every
-- movement while it stays low.
create or replace function app.inventory_items_automation_low() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and new.is_active and new.reorder_level is not null
     and new.quantity_on_hand <= new.reorder_level
     and (old.reorder_level is null or old.quantity_on_hand > old.reorder_level) then
    perform app.automation_emit(
      new.tenant_id, 'inventory.low_stock', 'inventory_item', new.id,
      jsonb_build_object('categoryId', new.category_id),
      'low:' || new.id || ':' || (extract(epoch from clock_timestamp()) * 1000000)::bigint);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger inventory_items_automation_low
  after update of quantity_on_hand, reorder_level on "inventory_items"
  for each row execute function app.inventory_items_automation_low();
--> statement-breakpoint

-- Open opportunities past their stage's own "stale after" days, the same rule as the stale
-- notice (0058): once per quiet spell, again if it goes quiet again after new activity.
create or replace function app.automation_emit_stale(p_tenant uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if not exists (
    select 1 from public.automations a
    where a.tenant_id = p_tenant and a.trigger = 'opportunity.stale'
      and a.is_active and a.deleted_at is null
  ) then
    return 0;
  end if;
  insert into public.automation_events
    (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
  select p_tenant, 'opportunity.stale', 'opportunity', o.id,
    jsonb_build_object('pipelineId', o.pipeline_id, 'stageId', o.stage_id),
    'stale:' || o.id || ':' || o.stage_id || ':'
      || to_char(coalesce(o.last_activity_at, o.stage_entered_at), 'YYYYMMDD')
  from public.opportunities o
  join public.pipeline_stages ps on ps.tenant_id = o.tenant_id and ps.id = o.stage_id
  where o.tenant_id = p_tenant and o.deleted_at is null and o.status = 'open'
    and ps.stale_after_days is not null
    and coalesce(o.last_activity_at, o.stage_entered_at)
      < now() - make_interval(days => ps.stale_after_days)
  on conflict (tenant_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
--> statement-breakpoint
revoke all on function app.automation_emit_stale(uuid) from public;
--> statement-breakpoint

-- Every Admin and Manager may set up automations, as new businesses' roles do.
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, 'automations.manage', null
from public.roles r where r.key in ('owner', 'manager')
on conflict (role_id, permission) do nothing;
