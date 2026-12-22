ALTER TABLE "social_conversations" ADD COLUMN "referral" jsonb;--> statement-breakpoint
ALTER TABLE "social_messages" ADD COLUMN "reactions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "social_messages" ADD COLUMN "unsent_at" timestamp with time zone;