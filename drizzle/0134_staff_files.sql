CREATE TABLE "employee_availability" (
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"kind" text NOT NULL,
	"from_time" time,
	"to_time" time,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "employee_availability_tenant_id_employee_id_weekday_pk" PRIMARY KEY("tenant_id","employee_id","weekday"),
	CONSTRAINT "employee_availability_weekday_check" CHECK ("employee_availability"."weekday" between 1 and 7),
	CONSTRAINT "employee_availability_kind_check" CHECK ("employee_availability"."kind" in ('any', 'between', 'none')),
	CONSTRAINT "employee_availability_times_check" CHECK (("employee_availability"."kind" = 'between') = ("employee_availability"."from_time" is not null and "employee_availability"."to_time" is not null))
);
--> statement-breakpoint
CREATE TABLE "employee_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"category" text NOT NULL,
	"document_type" text NOT NULL,
	"title" text NOT NULL,
	"issuer" text,
	"issued_on" date,
	"expires_on" date,
	"storage_path" text,
	"file_name" text,
	"mime_type" text,
	"size_bytes" bigint,
	"sha256" text,
	"replaces_id" uuid,
	"superseded_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"checked_by" uuid,
	"uploaded_by" uuid,
	"reminded_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "employee_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "employee_documents_person_id_key" UNIQUE("tenant_id","employee_id","id"),
	CONSTRAINT "employee_documents_storage_path_key" UNIQUE("storage_path"),
	CONSTRAINT "employee_documents_category_check" CHECK ("employee_documents"."category" in ('identity', 'work_rights', 'qualification', 'cv', 'contract', 'other')),
	CONSTRAINT "employee_documents_dates_in_order" CHECK ("employee_documents"."expires_on" is null or "employee_documents"."issued_on" is null or "employee_documents"."expires_on" >= "employee_documents"."issued_on"),
	CONSTRAINT "employee_documents_own_folder" CHECK ("employee_documents"."storage_path" is null or "employee_documents"."storage_path" ~ ('^' || "employee_documents"."tenant_id"::text || '/staff/' || "employee_documents"."employee_id"::text || '/[0-9a-f-]{36}[.][a-z]{3,4}$')),
	CONSTRAINT "employee_documents_file_whole" CHECK (("employee_documents"."storage_path" is null) = ("employee_documents"."file_name" is null))
);
--> statement-breakpoint
CREATE TABLE "employee_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "employee_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "employee_notes_body_check" CHECK (length("employee_notes"."body") between 1 and 4000)
);
--> statement-breakpoint
ALTER TABLE "employee_availability" ADD CONSTRAINT "employee_availability_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_availability" ADD CONSTRAINT "employee_availability_tenant_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_tenant_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_replaces_fk" FOREIGN KEY ("tenant_id","employee_id","replaces_id") REFERENCES "public"."employee_documents"("tenant_id","employee_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_notes" ADD CONSTRAINT "employee_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_notes" ADD CONSTRAINT "employee_notes_tenant_employee_fk" FOREIGN KEY ("tenant_id","employee_id") REFERENCES "public"."employees"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_documents_person_idx" ON "employee_documents" USING btree ("tenant_id","employee_id","created_at" DESC NULLS LAST) WHERE "employee_documents"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "employee_documents_expiry_idx" ON "employee_documents" USING btree ("tenant_id","expires_on") WHERE "employee_documents"."deleted_at" is null and "employee_documents"."superseded_at" is null;--> statement-breakpoint
CREATE INDEX "employee_notes_person_idx" ON "employee_notes" USING btree ("tenant_id","employee_id","created_at" DESC NULLS LAST) WHERE "employee_notes"."deleted_at" is null;