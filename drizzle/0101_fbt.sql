CREATE TABLE "fbt_benefits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"fbt_year" integer NOT NULL,
	"recipient" text NOT NULL,
	"category" text NOT NULL,
	"description" text,
	"gst_creditable" boolean NOT NULL,
	"inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"employee_contribution" numeric(14, 2) DEFAULT '0' NOT NULL,
	"gross_value" numeric(14, 2) NOT NULL,
	"taxable_value" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "fbt_benefits_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "fbt_benefits" ADD CONSTRAINT "fbt_benefits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fbt_benefits_year_idx" ON "fbt_benefits" USING btree ("tenant_id","fbt_year") WHERE deleted_at is null;--> statement-breakpoint
-- Fringe benefits tax (ADR-104): benefits kept by whoever prepares the business's tax reporting.
-- See docs/database.md.
alter table "fbt_benefits" add constraint fbt_benefits_details
  check (fbt_year between 2000 and 2100
         and char_length(btrim(recipient)) between 1 and 160
         and (description is null or char_length(description) <= 300)
         and category in ('car_statutory', 'car_operating', 'loan', 'expense_payment', 'housing',
                          'living_away', 'property', 'residual', 'board', 'debt_waiver',
                          'meal_entertainment', 'car_parking')
         and jsonb_typeof(inputs) = 'object'
         and employee_contribution >= 0 and gross_value >= 0 and taxable_value >= 0
         and taxable_value <= gross_value);

create trigger set_updated_at before update on "fbt_benefits"
  for each row execute function app.set_updated_at();

alter table "fbt_benefits" enable row level security;
create policy fbt_benefits_manage on "fbt_benefits" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'books.tax')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'books.tax')));
create policy feature_switch on "fbt_benefits" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'books')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'books')));

-- Removed by soft delete, never deleted.
grant select, insert, update on "fbt_benefits" to authenticated;
