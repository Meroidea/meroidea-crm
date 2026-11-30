CREATE TABLE "workers_comp_declarations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"actual_wages" numeric(14, 2) NOT NULL,
	"other_wages" numeric(14, 2) DEFAULT '0' NOT NULL,
	"estimated_wages" numeric(14, 2) NOT NULL,
	"breakdown" jsonb NOT NULL,
	"included_parts" text[] NOT NULL,
	"currency" char(3) NOT NULL,
	"declared_on" date NOT NULL,
	"reference" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "workers_comp_declarations_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "workers_comp_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" text NOT NULL,
	"insurer" text,
	"policy_number" text,
	"period_start_month" smallint DEFAULT 7 NOT NULL,
	"rate" numeric(7, 4),
	"included_parts" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "workers_comp_policies_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workers_comp_policies_state_key" UNIQUE("tenant_id","state")
);
--> statement-breakpoint
ALTER TABLE "workers_comp_declarations" ADD CONSTRAINT "workers_comp_declarations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workers_comp_policies" ADD CONSTRAINT "workers_comp_policies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workers_comp_declarations_live_key" ON "workers_comp_declarations" USING btree ("tenant_id","state","period_start") WHERE voided_at is null;--> statement-breakpoint
-- Workers' compensation wage declarations (ADR-105): rules, who reads and writes, and the payroll
-- feature switch. See docs/database.md.
alter table "workers_comp_policies" add constraint workers_comp_policies_details
  check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT')
         and period_start_month between 1 and 12
         and (rate is null or (rate >= 0 and rate <= 100))
         and (insurer is null or char_length(insurer) <= 120)
         and (policy_number is null or char_length(policy_number) <= 60)
         and included_parts <@ array['ordinary', 'overtime', 'allowances', 'bonuses',
           'directorsFees', 'leaveTaken', 'leavePaidOut', 'parentalLeave', 'workersComp',
           'superGuarantee']);
alter table "workers_comp_declarations" add constraint workers_comp_declarations_details
  check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT')
         and period_end > period_start and actual_wages >= 0 and estimated_wages >= 0
         and jsonb_typeof(breakdown) = 'object' and declared_on >= period_start
         and (reference is null or char_length(reference) <= 100));
alter table "workers_comp_declarations" add constraint workers_comp_declarations_void_complete
  check ((voided_at is null) = (void_reason is null)
         and (void_reason is null or char_length(btrim(void_reason)) between 3 and 300));

create trigger set_updated_at before update on "workers_comp_policies"
  for each row execute function app.set_updated_at();
create trigger set_updated_at before update on "workers_comp_declarations"
  for each row execute function app.set_updated_at();

-- A declaration keeps its figures: only voiding it, once, is a change.
create function app.workers_comp_declarations_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.voided_at is not null then
    raise exception 'A voided declaration cannot be changed' using errcode = 'MB002';
  end if;
  if (to_jsonb(new) - array['voided_at', 'void_reason', 'updated_at', 'updated_by'])
     <> (to_jsonb(old) - array['voided_at', 'void_reason', 'updated_at', 'updated_by']) then
    raise exception 'A declaration cannot be changed; void it instead' using errcode = 'MB002';
  end if;
  return new;
end;
$$;
create trigger workers_comp_declarations_guard before update on "workers_comp_declarations"
  for each row execute function app.workers_comp_declarations_guard();

alter table "workers_comp_policies" enable row level security;
alter table "workers_comp_declarations" enable row level security;

create policy workers_comp_policies_manage on "workers_comp_policies" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));
create policy workers_comp_declarations_manage on "workers_comp_declarations" for all
  to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));
create policy feature_switch on "workers_comp_policies" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "workers_comp_declarations" as restrictive for all
  to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));

grant select, insert, update, delete on "workers_comp_policies" to authenticated;
grant select, insert on "workers_comp_declarations" to authenticated;
grant update (voided_at, void_reason, updated_by) on "workers_comp_declarations" to authenticated;
