CREATE TABLE "website_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "website_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"is_visit" boolean DEFAULT false NOT NULL,
	"channel" text,
	"source" text,
	"campaign" text,
	"device" text NOT NULL,
	"country" char(2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_events_kind_check" CHECK ("website_events"."kind" in ('page_view', 'contact_seen', 'form_started')),
	CONSTRAINT "website_events_device_check" CHECK ("website_events"."device" in ('phone', 'tablet', 'computer')),
	CONSTRAINT "website_events_visit_check" CHECK (not "website_events"."is_visit" or "website_events"."kind" = 'page_view')
);
--> statement-breakpoint
ALTER TABLE "website_enquiries" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "website_enquiries" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "website_enquiries" ADD COLUMN "campaign" text;--> statement-breakpoint
CREATE INDEX "website_events_created_idx" ON "website_events" USING btree ("created_at");