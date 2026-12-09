CREATE TYPE "public"."document_level" AS ENUM('contact', 'opportunity', 'item');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('pending', 'received', 'verified', 'rejected', 'waived');--> statement-breakpoint
CREATE TABLE "document_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_type_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"opportunity_id" uuid,
	"opportunity_item_id" uuid,
	"status" "document_status" DEFAULT 'pending' NOT NULL,
	"expires_on" date,
	"due_date" date,
	"notes" text,
	"rejection_reason" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "document_requirements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_requirements_one_per_record_key" UNIQUE NULLS NOT DISTINCT("tenant_id","document_type_id","contact_id","opportunity_id","opportunity_item_id")
);
--> statement-breakpoint
CREATE TABLE "document_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"level" "document_level" DEFAULT 'contact' NOT NULL,
	"pipeline_id" uuid,
	"is_required" boolean DEFAULT false NOT NULL,
	"is_sensitive" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_types_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_types_tenant_name_key" UNIQUE("tenant_id","name")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"opportunity_id" uuid,
	"opportunity_item_id" uuid,
	"requirement_id" uuid,
	"document_type_id" uuid,
	"file_name" text NOT NULL,
	"storage_path" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "documents_storage_path_key" UNIQUE("storage_path"),
	CONSTRAINT "documents_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_type_fk" FOREIGN KEY ("tenant_id","document_type_id") REFERENCES "public"."document_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."contacts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_opportunity_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."opportunities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_item_fk" FOREIGN KEY ("tenant_id","opportunity_item_id") REFERENCES "public"."opportunity_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requirements" ADD CONSTRAINT "document_requirements_tenant_verified_by_fk" FOREIGN KEY ("tenant_id","verified_by") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_tenant_pipeline_fk" FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "public"."pipelines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."contacts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_opportunity_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."opportunities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_item_fk" FOREIGN KEY ("tenant_id","opportunity_item_id") REFERENCES "public"."opportunity_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_requirement_fk" FOREIGN KEY ("tenant_id","requirement_id") REFERENCES "public"."document_requirements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_type_fk" FOREIGN KEY ("tenant_id","document_type_id") REFERENCES "public"."document_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_uploaded_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_deleted_by_fk" FOREIGN KEY ("tenant_id","deleted_by") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_requirements_contact_idx" ON "document_requirements" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE INDEX "document_requirements_opportunity_idx" ON "document_requirements" USING btree ("tenant_id","opportunity_id") WHERE "document_requirements"."opportunity_id" is not null;--> statement-breakpoint
CREATE INDEX "document_requirements_expiry_idx" ON "document_requirements" USING btree ("tenant_id","expires_on") WHERE "document_requirements"."expires_on" is not null;--> statement-breakpoint
CREATE INDEX "documents_contact_idx" ON "documents" USING btree ("tenant_id","contact_id") WHERE "documents"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "documents_opportunity_idx" ON "documents" USING btree ("tenant_id","opportunity_id") WHERE "documents"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "documents_requirement_idx" ON "documents" USING btree ("tenant_id","requirement_id") WHERE "documents"."deleted_at" is null;--> statement-breakpoint

-- Record documents, milestone 10 (docs/database.md §6, ADR-010, ADR-106): document types, the
-- checklist of them on each contact, opportunity and item, and the files that satisfy it.
-- Row-level security, permission checks, the CRM feature switch and grants, all here with the
-- tables they protect.

alter table "document_types" add constraint document_types_name_length
  check (char_length(btrim(name)) between 1 and 100);
alter table "document_types" add constraint document_types_description_length
  check (description is null or char_length(description) <= 500);

alter table "document_requirements" add constraint document_requirements_item_has_opportunity
  check (opportunity_item_id is null or opportunity_id is not null);
alter table "document_requirements" add constraint document_requirements_notes_length
  check (notes is null or char_length(notes) <= 2000);
alter table "document_requirements" add constraint document_requirements_rejection_reason
  check ((status = 'rejected') = (rejection_reason is not null)
     and (rejection_reason is null or char_length(rejection_reason) between 1 and 500));

alter table "documents" add constraint documents_size
  check (size_bytes between 1 and 15728640);
alter table "documents" add constraint documents_file_name_length
  check (char_length(file_name) between 1 and 255);
alter table "documents" add constraint documents_mime_type
  check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
alter table "documents" add constraint documents_item_has_opportunity
  check (opportunity_item_id is null or opportunity_id is not null);
alter table "documents" add constraint documents_deleted_by
  check ((deleted_at is null) = (deleted_by is null));

create trigger set_updated_at before update on "document_types"
  for each row execute function app.set_updated_at();
create trigger set_updated_at before update on "document_requirements"
  for each row execute function app.set_updated_at();

-- The checklist's rules, whoever writes it:
--   * a requirement sits at its type's level (contact, opportunity or item), and an item's
--     requirement names that item's own opportunity;
--   * only someone with documents.verify may verify, reject or waive, or send a decision back
--     to pending. A new file may move a decided requirement back to received, because a new
--     file has to be checked again;
--   * "verified" needs a file that is still there;
--   * who decided, and when, is stamped here and cannot be written by anyone else, and a
--     rejection's reason is cleared once it is no longer rejected.
create function app.document_requirements_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  type_level public.document_level;
  decided boolean := new.status in ('verified', 'rejected', 'waived');
  changed boolean := tg_op = 'INSERT' or new.status is distinct from old.status;
  was_decided boolean := tg_op = 'UPDATE' and old.status in ('verified', 'rejected', 'waived');
begin
  if tg_op = 'INSERT' then
    select level into type_level from public.document_types
    where tenant_id = new.tenant_id and id = new.document_type_id;
    if (type_level = 'contact' and (new.opportunity_id is not null or new.opportunity_item_id is not null))
       or (type_level = 'opportunity' and (new.opportunity_id is null or new.opportunity_item_id is not null))
       or (type_level = 'item' and (new.opportunity_id is null or new.opportunity_item_id is null)) then
      raise exception 'a requirement must sit at its document type''s level' using errcode = '23514';
    end if;
    if new.opportunity_item_id is not null and not exists (
      select 1 from public.opportunity_items i
      where i.tenant_id = new.tenant_id and i.id = new.opportunity_item_id
        and i.opportunity_id = new.opportunity_id
    ) then
      raise exception 'that item belongs to another opportunity' using errcode = '23514';
    end if;
  end if;

  if changed and (select auth.uid()) is not null
     and (decided or (was_decided and new.status = 'pending'))
     and not app.has_permission(new.tenant_id, 'documents.verify') then
    raise exception 'documents.verify is needed to decide on a document' using errcode = '42501';
  end if;

  if changed and new.status = 'verified' and not exists (
    select 1 from public.documents d
    where d.tenant_id = new.tenant_id and d.requirement_id = new.id and d.deleted_at is null
  ) then
    raise exception 'a document can be verified only once a file is attached' using errcode = '23514';
  end if;

  -- A reason belongs to a rejection only; moving on from one clears it.
  if new.status <> 'rejected' then
    new.rejection_reason := null;
  end if;

  if not changed then
    new.verified_by := old.verified_by;
    new.verified_at := old.verified_at;
  elsif decided then
    new.verified_by := (select auth.uid());
    new.verified_at := now();
  else
    new.verified_by := null;
    new.verified_at := null;
  end if;
  return new;
end;
$$;
create trigger document_requirements_guard before insert or update on "document_requirements"
  for each row execute function app.document_requirements_guard();

-- A file belongs to its requirement's person and type; once taken out it stays out, and the
-- database records who took it out. (Merging people still moves removed files across.)
create function app.documents_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.requirement_id is not null and not exists (
      select 1 from public.document_requirements r
      where r.tenant_id = new.tenant_id and r.id = new.requirement_id
        and r.contact_id = new.contact_id
        and r.document_type_id is not distinct from new.document_type_id
    ) then
      raise exception 'a file must match its requirement' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.deleted_at is not null and new.deleted_at is null then
    raise exception 'a removed file cannot be brought back' using errcode = '23514';
  end if;
  if old.deleted_at is null and new.deleted_at is not null then
    new.deleted_by := coalesce((select auth.uid()), new.deleted_by);
  elsif old.deleted_at is not null then
    new.deleted_at := old.deleted_at;
    new.deleted_by := old.deleted_by;
  end if;
  return new;
end;
$$;
create trigger documents_guard before insert or update on "documents"
  for each row execute function app.documents_guard();

alter table "document_types" enable row level security;
alter table "document_requirements" enable row level security;
alter table "documents" enable row level security;

-- Everyone in the business reads the types; settings.manage changes them.
create policy document_types_read on "document_types" for select to authenticated
  using (tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids()));
create policy document_types_write on "document_types" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'settings.manage'))
  );
create policy document_types_update on "document_types" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'settings.manage'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'settings.manage'))
  );

-- The checklist and files are personal data (passports, transcripts): documents.view to see
-- them at all. Which records a person may see is their contact and opportunity scope, applied
-- by the service, as for opportunity items.
create policy document_requirements_read on "document_requirements" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.view'))
  );
create policy document_requirements_insert on "document_requirements" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
  );
create policy document_requirements_update on "document_requirements" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and ((select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
      or (select app.has_permission((select app.active_tenant_id()), 'documents.verify')))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and ((select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
      or (select app.has_permission((select app.active_tenant_id()), 'documents.verify')))
  );

create policy documents_read on "documents" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.view'))
  );
-- A file is added by the person uploading it, at a path under its own business and person.
create policy documents_insert on "documents" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
    and uploaded_by = (select auth.uid())
    and deleted_at is null
    and starts_with(storage_path, tenant_id::text || '/contacts/' || contact_id::text || '/')
  );
create policy documents_remove on "documents" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.delete'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.delete'))
  );

-- Part of the CRM feature (ADR-038).
create policy feature_switch on "document_types" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));
create policy feature_switch on "document_requirements" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));
create policy feature_switch on "documents" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));

-- Types are deactivated, never deleted. A requirement never moves to another person, type or
-- record, and its decision columns are written only by the guard trigger. A file is only ever
-- taken out (soft delete), never edited.
grant select, insert on "document_types" to authenticated;
grant update (name, description, level, pipeline_id, is_required, is_sensitive, position, is_active)
  on "document_types" to authenticated;
grant select, insert on "document_requirements" to authenticated;
grant update (status, expires_on, due_date, notes, rejection_reason, updated_by)
  on "document_requirements" to authenticated;
grant select, insert on "documents" to authenticated;
grant update (deleted_at, deleted_by) on "documents" to authenticated;

--> statement-breakpoint

-- Adds the required, still-missing documents to a record's checklist: its person's contact-level
-- ones, the opportunity's own, and each named item's. Opening an opportunity or adding an item
-- calls it, as does "Add required documents" for records made before a type existed. It runs as
-- definer so that someone who may open opportunities but not upload files still gets a
-- checklist; it only ever adds empty, pending rows for the active business's own records.
create function app.ensure_document_checklist(p_opportunity uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
  opp record;
  added integer := 0;
  n integer;
begin
  if t is null or t not in (select app.tenant_ids()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select id, contact_id, pipeline_id into opp from public.opportunities
  where tenant_id = t and id = p_opportunity and deleted_at is null;
  if not found then
    raise exception 'record not found' using errcode = 'P0002';
  end if;

  insert into public.document_requirements (tenant_id, document_type_id, contact_id)
  select t, dt.id, opp.contact_id from public.document_types dt
  where dt.tenant_id = t and dt.level = 'contact' and dt.is_required and dt.is_active
    and (dt.pipeline_id is null or dt.pipeline_id = opp.pipeline_id)
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  insert into public.document_requirements (tenant_id, document_type_id, contact_id, opportunity_id)
  select t, dt.id, opp.contact_id, opp.id from public.document_types dt
  where dt.tenant_id = t and dt.level = 'opportunity' and dt.is_required and dt.is_active
    and (dt.pipeline_id is null or dt.pipeline_id = opp.pipeline_id)
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  insert into public.document_requirements
    (tenant_id, document_type_id, contact_id, opportunity_id, opportunity_item_id)
  select t, dt.id, opp.contact_id, opp.id, i.id
  from public.opportunity_items i
  join public.document_types dt
    on dt.tenant_id = t and dt.level = 'item' and dt.is_required and dt.is_active
   and (dt.pipeline_id is null or dt.pipeline_id = opp.pipeline_id)
  where i.tenant_id = t and i.opportunity_id = opp.id and i.deleted_at is null
  on conflict on constraint document_requirements_one_per_record_key do nothing;
  get diagnostics n = row_count; added := added + n;

  return added;
end;
$$;
revoke all on function app.ensure_document_checklist(uuid) from public;
grant execute on function app.ensure_document_checklist(uuid) to authenticated;

--> statement-breakpoint

-- Merging two records of the same person (docs/leads.md §3.4) brings their documents across.
-- Where both have the same contact-level type, the better-placed requirement (verified, then
-- waived, received, rejected, pending) survives and the other's files join it, so nothing is
-- lost and no decision is rewritten. Same checks as app.merge_contact_references.
create function app.merge_contact_documents(p_keep uuid, p_drop uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
  pair record;
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'contacts.merge') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_keep = p_drop or (
    select count(*) from public.contacts
    where tenant_id = t and id in (p_keep, p_drop) and deleted_at is null
  ) <> 2 then
    raise exception 'records not found' using errcode = 'P0002';
  end if;

  for pair in
    select k.id as keep_id, d.id as drop_id,
      array_position(array['verified', 'waived', 'received', 'rejected', 'pending']::public.document_status[], k.status)
        <= array_position(array['verified', 'waived', 'received', 'rejected', 'pending']::public.document_status[], d.status)
        as keep_wins
    from public.document_requirements d
    join public.document_requirements k
      on k.tenant_id = t and k.contact_id = p_keep and k.document_type_id = d.document_type_id
     and k.opportunity_id is null and k.opportunity_item_id is null
    where d.tenant_id = t and d.contact_id = p_drop
      and d.opportunity_id is null and d.opportunity_item_id is null
  loop
    if pair.keep_wins then
      update public.documents set requirement_id = pair.keep_id
      where tenant_id = t and requirement_id = pair.drop_id;
      delete from public.document_requirements where tenant_id = t and id = pair.drop_id;
    else
      update public.documents set requirement_id = pair.drop_id
      where tenant_id = t and requirement_id = pair.keep_id;
      delete from public.document_requirements where tenant_id = t and id = pair.keep_id;
    end if;
  end loop;

  update public.document_requirements set contact_id = p_keep
  where tenant_id = t and contact_id = p_drop;
  update public.documents set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
end;
$$;
revoke all on function app.merge_contact_documents(uuid, uuid) from public;
grant execute on function app.merge_contact_documents(uuid, uuid) to authenticated;

--> statement-breakpoint

-- Erasing a person on request (docs/leads.md §6.5) deletes their files' records and returns the
-- storage paths, which the service removes once the erasure has committed. The checklist stays
-- (the fact that a passport was verified is not the passport) without its notes.
create function app.erase_contact_documents(p_contact uuid)
returns setof text
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'contacts.anonymize') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contacts where tenant_id = t and id = p_contact) then
    raise exception 'record not found' using errcode = 'P0002';
  end if;

  update public.document_requirements
  set notes = null,
      rejection_reason = case when status = 'rejected' then 'Erased on request' end
  where tenant_id = t and contact_id = p_contact;
  return query
    delete from public.documents where tenant_id = t and contact_id = p_contact
    returning storage_path;
end;
$$;
revoke all on function app.erase_contact_documents(uuid) from public;
grant execute on function app.erase_contact_documents(uuid) to authenticated;
