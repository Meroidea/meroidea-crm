ALTER TABLE "payslips" ADD COLUMN "tax_note" text;--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "review_notes" jsonb DEFAULT '[]'::jsonb NOT NULL;