ALTER TABLE "automation_actions" DROP CONSTRAINT "automation_actions_type_known";--> statement-breakpoint
ALTER TABLE "automation_runs" DROP CONSTRAINT "automation_runs_status_known";--> statement-breakpoint
ALTER TABLE "automations" DROP CONSTRAINT "automations_trigger_known";--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "pending" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "resume_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD COLUMN "claimed_by" uuid;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "active_since" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_runs_open_idx" ON "automation_runs" USING btree ("tenant_id","status","resume_at") WHERE "automation_runs"."finished_at" is null;--> statement-breakpoint
ALTER TABLE "automation_actions" ADD CONSTRAINT "automation_actions_type_known" CHECK ("automation_actions"."type" in ('send_email', 'remind_invoice', 'create_task', 'create_project', 'notify', 'send_summary', 'draft_purchase_order', 'wait'));--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_pending_array" CHECK (jsonb_typeof("automation_runs"."pending") = 'array');--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_status_known" CHECK ("automation_runs"."status" in ('running', 'waiting', 'needs_approval', 'succeeded', 'failed', 'partial', 'skipped'));--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_trigger_known" CHECK ("automations"."trigger" in ('contact.created', 'contact.birthday', 'opportunity.stage_changed', 'opportunity.stale', 'quote.unanswered', 'quote.accepted', 'invoice.overdue', 'invoice.paid', 'task.overdue', 'ticket.created', 'review.received', 'leave.requested', 'inventory.low_stock', 'schedule'));