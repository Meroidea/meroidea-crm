CREATE TABLE "award_data" (
	"award_code" text NOT NULL,
	"kind" text NOT NULL,
	"item_key" text DEFAULT '' NOT NULL,
	"rows" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "award_data_award_code_kind_item_key_pk" PRIMARY KEY("award_code","kind","item_key")
);
--> statement-breakpoint
CREATE TABLE "employee_award_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"award_code" text NOT NULL,
	"award_name" text NOT NULL,
	"classification_ref" text NOT NULL,
	"classification" text NOT NULL,
	"schedule" jsonb NOT NULL,
	"effective_from" date NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "employee_award_rates" ADD CONSTRAINT "employee_award_rates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_award_rates" ADD CONSTRAINT "employee_award_rates_contract_fk" FOREIGN KEY ("tenant_id","employee_id","contract_id") REFERENCES "public"."employment_contracts"("tenant_id","employee_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_award_rates_contract_idx" ON "employee_award_rates" USING btree ("tenant_id","contract_id","effective_from");--> statement-breakpoint
CREATE INDEX "employee_award_rates_employee_idx" ON "employee_award_rates" USING btree ("tenant_id","employee_id","created_at" desc);