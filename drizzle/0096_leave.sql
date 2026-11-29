CREATE TABLE "leave_settings" (
	"tenant_id" uuid NOT NULL,
	"annual_leave_weeks" smallint DEFAULT 4 NOT NULL,
	"long_service_state" text,
	"leave_loading_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "leave_settings_pkey" PRIMARY KEY("tenant_id")
);
--> statement-breakpoint
CREATE TABLE "leave_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_kind" text NOT NULL,
	"units" integer NOT NULL,
	"reason" text NOT NULL,
	"payslip_id" uuid,
	"effective_date" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "leave_transactions_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "annual_leave_weeks" smallint;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "long_service_state" text;--> statement-breakpoint
ALTER TABLE "leave_settings" ADD CONSTRAINT "leave_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_transactions" ADD CONSTRAINT "leave_transactions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_transactions" ADD CONSTRAINT "leave_transactions_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_transactions" ADD CONSTRAINT "leave_transactions_payslip_fk" FOREIGN KEY ("tenant_id","payslip_id") REFERENCES "public"."payslips"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leave_transactions_employee_idx" ON "leave_transactions" USING btree ("tenant_id","employee_id","effective_date");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_transactions_payslip_key" ON "leave_transactions" USING btree ("tenant_id","payslip_id","leave_kind","reason") WHERE payslip_id is not null;--> statement-breakpoint
-- Leave accruals and the leave liability (ADR-098): the rules, who reads and writes what, and the
-- payroll feature switch. See docs/database.md.
alter table "leave_settings" add constraint leave_settings_weeks_range
  check (annual_leave_weeks between 4 and 6);
alter table "leave_settings" add constraint leave_settings_state_known
  check (long_service_state is null
         or long_service_state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));
alter table "leave_settings" add constraint leave_settings_loading_range
  check (leave_loading_percent >= 0 and leave_loading_percent <= 100);
alter table "employees" add constraint employees_annual_leave_weeks_range
  check (annual_leave_weeks is null or annual_leave_weeks between 4 and 6);
alter table "employees" add constraint employees_long_service_state_known
  check (long_service_state is null
         or long_service_state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'));

alter table "leave_transactions" add constraint leave_transactions_kind_known
  check (leave_kind in ('annual', 'personal', 'long_service'));
alter table "leave_transactions" add constraint leave_transactions_reason_known
  check (reason in ('accrued', 'taken', 'paid_out', 'opening', 'adjusted'));
-- Accrued, taken and paid out come from a payslip, with the sign that says so; opening balances
-- and corrections are typed, with a reason.
alter table "leave_transactions" add constraint leave_transactions_source
  check ((reason in ('accrued', 'taken', 'paid_out')) = (payslip_id is not null)
         and (reason <> 'accrued' or units > 0)
         and (reason not in ('taken', 'paid_out') or units < 0)
         and (reason not in ('opening', 'adjusted') or char_length(btrim(coalesce(note, ''))) >= 3)
         and units <> 0);
alter table "leave_transactions" add constraint leave_transactions_note_length
  check (note is null or char_length(note) <= 300);

create trigger set_updated_at before update on "leave_settings"
  for each row execute function app.set_updated_at();

alter table "leave_settings" enable row level security;
alter table "leave_transactions" enable row level security;

create policy leave_settings_read on "leave_settings" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );
create policy leave_settings_write on "leave_settings" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );
create policy leave_settings_update on "leave_settings" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );

-- The signed-in person's own employee record in the active business. Staff cannot read the
-- employees table, so their own leave is found through this, which returns nothing else.
create function app.my_employee_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select e.id from public.employees e
  where e.tenant_id = app.active_tenant_id() and e.user_id = app.user_id()
    and e.deleted_at is null and app.active_tenant_id() in (select app.tenant_ids());
$$;
revoke all on function app.my_employee_ids() from public;
grant execute on function app.my_employee_ids() to authenticated;

-- Whoever runs payroll sees everyone's leave; each person sees their own.
create policy leave_transactions_read on "leave_transactions" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
      or employee_id in (select app.my_employee_ids())
    )
  );
create policy leave_transactions_insert on "leave_transactions" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );

create policy feature_switch on "leave_settings" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "leave_transactions" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));

grant select, insert, update on "leave_settings" to authenticated;
-- Never edited or removed: a mistake is corrected by another row.
grant select, insert on "leave_transactions" to authenticated;
