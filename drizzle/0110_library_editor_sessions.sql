CREATE TABLE "library_document_editors" (
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	CONSTRAINT "library_document_editors_tenant_id_document_id_user_id_pk" PRIMARY KEY("tenant_id","document_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "library_document_versions" ADD COLUMN "edit_session" uuid;--> statement-breakpoint
ALTER TABLE "library_document_editors" ADD CONSTRAINT "library_document_editors_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_document_editors" ADD CONSTRAINT "library_document_editors_tenant_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "public"."library_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- In-browser editing (ADR-108). The editor runs in the person's browser and saves through the
-- server as that person, so the database itself must let files.edit save a new version of a
-- document's file, and nothing else, and must keep files that an e-signature pinned.

-- files.edit may update a document, but only its file: the guard below turns away any other
-- change unless the person also has files.manage.
drop policy library_documents_update on "library_documents";
create policy library_documents_update on "library_documents" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'files.manage'))
      or (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
    )
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'files.manage'))
      or (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
    )
  );

create function app.library_documents_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Server-side work with no signed-in person (platform console, migrations) is not limited here.
  if (select auth.uid()) is null then
    return new;
  end if;
  if new.tenant_id <> old.tenant_id or new.extension <> old.extension
     or new.mime_type <> old.mime_type or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'a document''s kind and origin cannot change' using errcode = '23514';
  end if;
  if new.version <> old.version and new.version <> old.version + 1 then
    raise exception 'a document moves one version at a time' using errcode = '23514';
  end if;
  if new.storage_path <> old.storage_path
     and new.storage_path not like old.tenant_id::text || '/library/%' then
    raise exception 'a document''s file must stay in its business''s library' using errcode = '23514';
  end if;
  if not app.has_permission(old.tenant_id, 'files.manage') then
    if old.deleted_at is not null
       or new.name is distinct from old.name or new.folder is distinct from old.folder
       or new.deleted_at is distinct from old.deleted_at then
      raise exception 'only files.manage may rename, move or remove a document' using errcode = '42501';
    end if;
    if new.updated_by is distinct from (select auth.uid()) then
      raise exception 'a save is credited to the person who made it' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger library_documents_guard before update on "library_documents"
  for each row execute function app.library_documents_guard();

-- Once a statement that changed a document's version or file has finished, the document must
-- point at a stored version with that number and that file. Deferred to the end of the
-- transaction, because a save writes the document and its version row one after the other.
create function app.library_documents_version_check()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.library_documents d
    join public.library_document_versions v
      on v.tenant_id = d.tenant_id and v.document_id = d.id
     and v.version = d.version and v.storage_path = d.storage_path
    where d.id = new.id
  ) and exists (select 1 from public.library_documents d where d.id = new.id) then
    raise exception 'a document must point at one of its stored versions' using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger library_documents_version_check
  after update of version, storage_path on "library_documents"
  deferrable initially deferred
  for each row execute function app.library_documents_version_check();

-- Versions are added by whoever may save one, and only as the document's current version.
drop policy library_document_versions_insert on "library_document_versions";
create policy library_document_versions_insert on "library_document_versions" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'files.manage'))
      or (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
    )
    and created_by = (select auth.uid())
    and exists (
      select 1 from public.library_documents d
      where d.tenant_id = library_document_versions.tenant_id
        and d.id = library_document_versions.document_id
        and d.version = library_document_versions.version
        and d.storage_path = library_document_versions.storage_path
        and d.deleted_at is null
    )
  );

-- While one editing session keeps saving, it replaces the file of the version it created
-- rather than adding a version per autosave. Only the person who saved it, only while it is
-- still the current version, and only on the same day.
grant update (storage_path, size_bytes) on "library_document_versions" to authenticated;
create policy library_document_versions_update on "library_document_versions" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'files.manage'))
      or (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
    )
    and created_by = (select auth.uid())
    and edit_session is not null
    and created_at > now() - interval '12 hours'
    and exists (
      select 1 from public.library_documents d
      where d.tenant_id = library_document_versions.tenant_id
        and d.id = library_document_versions.document_id
        and d.version = library_document_versions.version
        and d.deleted_at is null
    )
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and created_by = (select auth.uid())
  );

create function app.library_document_versions_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.storage_path not like old.tenant_id::text || '/library/%' then
    raise exception 'a version''s file must stay in its business''s library' using errcode = '23514';
  end if;
  -- A signature request reads the very file it pinned when it was sent (ADR-094).
  if new.storage_path <> old.storage_path and exists (
    select 1 from public.sign_requests r
    where r.tenant_id = old.tenant_id and r.original_storage_path = old.storage_path
  ) then
    raise exception 'this version is being signed and cannot be replaced' using errcode = '55006';
  end if;
  return new;
end;
$$;
create trigger library_document_versions_guard before update on "library_document_versions"
  for each row execute function app.library_document_versions_guard();

-- Who is editing. Everyone who can see the library sees who has a document open; each person
-- writes only their own row, and only with files.edit.
alter table "library_document_editors" enable row level security;

create policy library_document_editors_read on "library_document_editors" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'files.view'))
  );
create policy library_document_editors_insert on "library_document_editors" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
    and (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
  );
create policy library_document_editors_update on "library_document_editors" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
    and (select app.has_permission((select app.active_tenant_id()), 'files.edit'))
  );
create policy library_document_editors_delete on "library_document_editors" for delete to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and user_id = (select auth.uid())
  );
create policy feature_switch on "library_document_editors" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'files')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'files')));

grant select, insert, update, delete on "library_document_editors" to authenticated;
