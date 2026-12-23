ALTER TABLE "employment_contracts" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD COLUMN "change_reason" text;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD COLUMN "employer_signed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD COLUMN "employer_signed_by" uuid;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD COLUMN "employer_signed_name" text;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD COLUMN "employer_signed_ip" text;--> statement-breakpoint
CREATE UNIQUE INDEX "employment_contracts_one_open_change" ON "employment_contracts" USING btree ("tenant_id","employee_id") WHERE "employment_contracts"."supersedes_id" is not null and "employment_contracts"."status" in ('draft', 'sent') and "employment_contracts"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_tenant_employee_id_key" UNIQUE("tenant_id","employee_id","id");--> statement-breakpoint
ALTER TABLE "employment_contracts" ADD CONSTRAINT "employment_contracts_supersedes_fk" FOREIGN KEY ("tenant_id","employee_id","supersedes_id") REFERENCES "public"."employment_contracts"("tenant_id","employee_id","id") ON DELETE no action ON UPDATE no action;
