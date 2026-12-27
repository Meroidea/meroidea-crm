CREATE TABLE "calendar_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'event' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"all_day" boolean DEFAULT true NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"repeats" text DEFAULT 'none' NOT NULL,
	"repeats_until" date,
	"location" text,
	"note" text,
	"audience" text DEFAULT 'me' NOT NULL,
	"audience_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"audience_role_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "calendar_entries_title" CHECK (char_length("calendar_entries"."title") between 1 and 160),
	CONSTRAINT "calendar_entries_kind" CHECK ("calendar_entries"."kind" in ('event', 'meeting', 'birthday', 'deadline', 'reminder', 'other')),
	CONSTRAINT "calendar_entries_days" CHECK ("calendar_entries"."ends_on" >= "calendar_entries"."starts_on" and "calendar_entries"."ends_on" - "calendar_entries"."starts_on" <= 366),
	CONSTRAINT "calendar_entries_times" CHECK (case when "calendar_entries"."all_day" then "calendar_entries"."starts_at" is null and "calendar_entries"."ends_at" is null
        else "calendar_entries"."starts_at" is not null and "calendar_entries"."ends_at" is not null and "calendar_entries"."ends_at" > "calendar_entries"."starts_at" end),
	CONSTRAINT "calendar_entries_repeats" CHECK ("calendar_entries"."repeats" in ('none', 'weekly', 'fortnightly', 'monthly', 'yearly')
        and ("calendar_entries"."repeats_until" is null or ("calendar_entries"."repeats" <> 'none' and "calendar_entries"."repeats_until" >= "calendar_entries"."starts_on"))),
	CONSTRAINT "calendar_entries_audience" CHECK ("calendar_entries"."audience" in ('me', 'people', 'roles', 'everyone')
        and (cardinality("calendar_entries"."audience_user_ids") between 1 and 200) = ("calendar_entries"."audience" = 'people')
        and (cardinality("calendar_entries"."audience_role_ids") between 1 and 50) = ("calendar_entries"."audience" = 'roles')
        and ("calendar_entries"."audience" = 'people' or cardinality("calendar_entries"."audience_user_ids") = 0)
        and ("calendar_entries"."audience" = 'roles' or cardinality("calendar_entries"."audience_role_ids") = 0))
);
--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_owner_fk" FOREIGN KEY ("tenant_id","owner_user_id") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_entries_dates_idx" ON "calendar_entries" USING btree ("tenant_id","starts_on") WHERE "calendar_entries"."deleted_at" is null;