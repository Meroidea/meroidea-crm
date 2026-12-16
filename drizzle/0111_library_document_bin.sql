ALTER TABLE "library_documents" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "library_documents" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "library_documents_bin_idx" ON "library_documents" USING btree ("tenant_id","deleted_at" DESC NULLS LAST,"id") WHERE "library_documents"."deleted_at" is not null;