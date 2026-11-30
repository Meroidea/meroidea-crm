CREATE TABLE "tpar_exclusions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "tpar_exclusions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "tpar_exclusions_source_key" UNIQUE("tenant_id","source","source_id")
);
--> statement-breakpoint
CREATE TABLE "tpar_payees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"abn" text,
	"address_line1" text,
	"address_line2" text,
	"suburb" text,
	"state" text,
	"postcode" text,
	"phone" text,
	"reportable" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "tpar_payees_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "tpar_exclusions" ADD CONSTRAINT "tpar_exclusions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tpar_payees" ADD CONSTRAINT "tpar_payees_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tpar_payees_name_key" ON "tpar_payees" USING btree ("tenant_id",lower(btrim(name)));--> statement-breakpoint
-- Taxable payments annual report (ADR-103): payee details and exclusions, kept by whoever
-- prepares the business's tax reporting (books.tax). See docs/database.md.
alter table "tpar_payees" add constraint tpar_payees_details
  check (char_length(btrim(name)) between 1 and 200
         and (abn is null or abn ~ '^[0-9]{11}$')
         and (state is null or state in ('NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT', 'OTH'))
         and (postcode is null or postcode ~ '^[0-9]{4}$')
         and (address_line1 is null or char_length(address_line1) <= 120)
         and (address_line2 is null or char_length(address_line2) <= 120)
         and (suburb is null or char_length(suburb) <= 60)
         and (phone is null or char_length(phone) <= 20));
alter table "tpar_exclusions" add constraint tpar_exclusions_details
  check (source in ('bill', 'entry') and char_length(btrim(reason)) between 3 and 300);

create trigger set_updated_at before update on "tpar_payees"
  for each row execute function app.set_updated_at();

alter table "tpar_payees" enable row level security;
alter table "tpar_exclusions" enable row level security;

create policy tpar_payees_manage on "tpar_payees" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'books.tax')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'books.tax')));
create policy tpar_exclusions_manage on "tpar_exclusions" for all to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
         and (select app.has_permission((select app.active_tenant_id()), 'books.tax')))
  with check (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
              and (select app.has_permission((select app.active_tenant_id()), 'books.tax')));
create policy feature_switch on "tpar_payees" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'books')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'books')));
create policy feature_switch on "tpar_exclusions" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'books')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'books')));

grant select, insert, update, delete on "tpar_payees" to authenticated;
grant select, insert, delete on "tpar_exclusions" to authenticated;
