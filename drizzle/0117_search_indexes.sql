-- The command bar's search (ADR-115): "contains" matches on the names people type to find a
-- record. Contacts and organizations have had these since 0005; this adds the other kinds the
-- command bar searches, so an ILIKE '%…%' stays an index lookup as a business grows.
-- pg_trgm is already installed (0005).

create index if not exists opportunities_name_trgm_idx on "opportunities"
  using gin ("name" extensions.gin_trgm_ops) where "deleted_at" is null;
--> statement-breakpoint
create index if not exists tasks_title_trgm_idx on "tasks"
  using gin ("title" extensions.gin_trgm_ops) where "deleted_at" is null;
--> statement-breakpoint
create index if not exists projects_name_trgm_idx on "projects"
  using gin ("name" extensions.gin_trgm_ops) where "deleted_at" is null;
--> statement-breakpoint
create index if not exists project_tasks_title_trgm_idx on "project_tasks"
  using gin ("title" extensions.gin_trgm_ops) where "deleted_at" is null;
