CREATE TABLE "payroll_tax_people" (
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"state" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "payroll_tax_people_pkey" PRIMARY KEY("tenant_id","employee_id")
);
--> statement-breakpoint
CREATE TABLE "payroll_tax_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" text NOT NULL,
	"monthly_returns" boolean DEFAULT true NOT NULL,
	"concession" boolean DEFAULT false NOT NULL,
	"group_deduction" numeric(14, 2),
	"entered_threshold" numeric(14, 2),
	"entered_rate" numeric(7, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "payroll_tax_registrations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payroll_tax_registrations_state_key" UNIQUE("tenant_id","state")
);
--> statement-breakpoint
CREATE TABLE "payroll_tax_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"state" text NOT NULL,
	"kind" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"payslip_wages" numeric(14, 2) NOT NULL,
	"other_wages" numeric(14, 2) DEFAULT '0' NOT NULL,
	"australian_wages" numeric(14, 2) NOT NULL,
	"deduction" numeric(14, 2) NOT NULL,
	"tax" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"lodged_on" date NOT NULL,
	"reference" text,
	"note" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "payroll_tax_returns_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "payroll_tax_settings" (
	"tenant_id" uuid NOT NULL,
	"default_state" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "payroll_tax_settings_pkey" PRIMARY KEY("tenant_id")
);
--> statement-breakpoint
ALTER TABLE "payroll_tax_people" ADD CONSTRAINT "payroll_tax_people_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_tax_people" ADD CONSTRAINT "payroll_tax_people_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_tax_registrations" ADD CONSTRAINT "payroll_tax_registrations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_tax_returns" ADD CONSTRAINT "payroll_tax_returns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_tax_settings" ADD CONSTRAINT "payroll_tax_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_tax_returns_live_key" ON "payroll_tax_returns" USING btree ("tenant_id","state","kind","period_start") WHERE voided_at is null;--> statement-breakpoint
-- State payroll tax (ADR-102): rules, who reads and writes, and the payroll feature switch.
-- See docs/database.md.
alter table "payroll_tax_settings" add constraint payroll_tax_settings_state_known
  check (default_state is null
         or default_state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));
alter table "payroll_tax_registrations" add constraint payroll_tax_registrations_state_known
  check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));
alter table "payroll_tax_registrations" add constraint payroll_tax_registrations_amounts
  check ((group_deduction is null or group_deduction >= 0)
         and (entered_threshold is null or entered_threshold >= 0)
         and (entered_rate is null or (entered_rate > 0 and entered_rate <= 20)));
alter table "payroll_tax_people" add constraint payroll_tax_people_state_known
  check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));
alter table "payroll_tax_returns" add constraint payroll_tax_returns_state_known
  check (state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));
alter table "payroll_tax_returns" add constraint payroll_tax_returns_kind_known
  check (kind in ('monthly', 'annual'));
alter table "payroll_tax_returns" add constraint payroll_tax_returns_figures
  check (period_end >= period_start and payslip_wages >= 0 and australian_wages >= 0
         and deduction >= 0 and tax >= 0
         and payslip_wages + other_wages >= 0 and lodged_on >= period_start);
alter table "payroll_tax_returns" add constraint payroll_tax_returns_text_lengths
  check ((reference is null or char_length(reference) <= 100)
         and (note is null or char_length(note) <= 300));
alter table "payroll_tax_returns" add constraint payroll_tax_returns_void_complete
  check ((voided_at is null) = (void_reason is null)
         and (void_reason is null or char_length(btrim(void_reason)) between 3 and 300));

create trigger set_updated_at before update on "payroll_tax_settings"
  for each row execute function app.set_updated_at();
create trigger set_updated_at before update on "payroll_tax_registrations"
  for each row execute function app.set_updated_at();
create trigger set_updated_at before update on "payroll_tax_returns"
  for each row execute function app.set_updated_at();

-- A return keeps its figures: only voiding it, once, is a change.
create function app.payroll_tax_returns_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.voided_at is not null then
    raise exception 'A voided return cannot be changed' using errcode = 'MB002';
  end if;
  if (to_jsonb(new) - array['voided_at', 'void_reason', 'updated_at', 'updated_by'])
     <> (to_jsonb(old) - array['voided_at', 'void_reason', 'updated_at', 'updated_by']) then
    raise exception 'A lodged return cannot be changed; void it instead' using errcode = 'MB002';
  end if;
  return new;
end;
$$;
create trigger payroll_tax_returns_guard before update on "payroll_tax_returns"
  for each row execute function app.payroll_tax_returns_guard();

alter table "payroll_tax_settings" enable row level security;
alter table "payroll_tax_registrations" enable row level security;
alter table "payroll_tax_people" enable row level security;
alter table "payroll_tax_returns" enable row level security;

-- Payroll tax is worked out from pay: whoever runs payroll, and nobody else.
create policy payroll_tax_settings_manage on "payroll_tax_settings" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));
create policy payroll_tax_registrations_manage on "payroll_tax_registrations" for all
  to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));
create policy payroll_tax_people_manage on "payroll_tax_people" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));
create policy payroll_tax_returns_manage on "payroll_tax_returns" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage')));

create policy feature_switch on "payroll_tax_settings" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "payroll_tax_registrations" as restrictive for all
  to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "payroll_tax_people" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "payroll_tax_returns" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));

grant select, insert, update on "payroll_tax_settings" to authenticated;
grant select, insert, update, delete on "payroll_tax_registrations" to authenticated;
grant select, insert, update, delete on "payroll_tax_people" to authenticated;
-- Returns are recorded and voided, never edited or removed.
grant select, insert on "payroll_tax_returns" to authenticated;
grant update (voided_at, void_reason, updated_by) on "payroll_tax_returns" to authenticated;
