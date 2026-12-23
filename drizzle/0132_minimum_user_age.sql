CREATE TABLE "user_birth_dates" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"date_of_birth" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "minimum_user_age" integer DEFAULT 16 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_birth_dates" ADD CONSTRAINT "user_birth_dates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;