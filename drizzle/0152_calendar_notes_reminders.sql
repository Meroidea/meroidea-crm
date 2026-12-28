ALTER TABLE "calendar_entries" DROP CONSTRAINT "calendar_entries_kind";--> statement-breakpoint
ALTER TABLE "calendar_entries" DROP CONSTRAINT "calendar_entries_times";--> statement-breakpoint
CREATE INDEX "calendar_entries_reminders_idx" ON "calendar_entries" USING btree ("starts_on") WHERE "calendar_entries"."kind" = 'reminder' and "calendar_entries"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_kind" CHECK ("calendar_entries"."kind" in ('event', 'meeting', 'birthday', 'deadline', 'reminder', 'note', 'other'));--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_times" CHECK (case when "calendar_entries"."all_day" then "calendar_entries"."starts_at" is null and "calendar_entries"."ends_at" is null
        else "calendar_entries"."starts_at" is not null and "calendar_entries"."ends_at" is not null and ("calendar_entries"."ends_at" > "calendar_entries"."starts_at"
          or ("calendar_entries"."kind" in ('reminder', 'note') and "calendar_entries"."ends_at" = "calendar_entries"."starts_at")) end);