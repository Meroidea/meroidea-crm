CREATE TABLE "report_access_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"user_name" text NOT NULL,
	"role_name" text NOT NULL,
	"is_support" boolean DEFAULT false NOT NULL,
	"action" text NOT NULL,
	"report_key" text NOT NULL,
	"report_title" text NOT NULL,
	"category" text NOT NULL,
	"period_label" text NOT NULL,
	"parameters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_access_logs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_access_logs_action" CHECK ("report_access_logs"."action" in ('view', 'download_pdf', 'download_csv', 'ai_summary', 'ai_compare', 'ai_analysis', 'ai_question')),
	CONSTRAINT "report_access_logs_row_count" CHECK ("report_access_logs"."row_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "report_access_logs" ADD CONSTRAINT "report_access_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_access_logs_tenant_created_idx" ON "report_access_logs" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "report_access_logs_tenant_user_idx" ON "report_access_logs" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "report_access_logs_tenant_report_idx" ON "report_access_logs" USING btree ("tenant_id","report_key","created_at");