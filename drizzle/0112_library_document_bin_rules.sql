-- The document Bin (ADR-110). A deleted document stays in the Bin for 30 days, where a person
-- with files.manage can restore it; then its files are removed for good and the row stays as the
-- record of what was deleted, by whom and when. The database stamps the time and the person, so
-- neither the 30 days nor the record can be bent from a request.

-- The guard from ADR-108, with the Bin's rules added. Server-side work with no signed-in person
-- (the daily sweep, the platform console, migrations) is still not limited here.
create or replace function app.library_documents_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if new.tenant_id <> old.tenant_id or new.extension <> old.extension
     or new.mime_type <> old.mime_type or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'a document''s kind and origin cannot change' using errcode = '23514';
  end if;

  -- Removed for good: nothing about it changes again, and nobody but the sweep removes it.
  if old.purged_at is not null or new.purged_at is distinct from old.purged_at then
    raise exception 'a document removed for good cannot change' using errcode = '42501';
  end if;

  if old.deleted_at is null and new.deleted_at is not null then
    -- Into the Bin: by files.manage, stamped here, and nothing else changes in the same step.
    if not app.has_permission(old.tenant_id, 'files.manage') then
      raise exception 'only files.manage may remove a document' using errcode = '42501';
    end if;
    if new.name is distinct from old.name or new.folder is distinct from old.folder
       or new.version <> old.version or new.storage_path <> old.storage_path then
      raise exception 'a document goes to the Bin as it is' using errcode = '23514';
    end if;
    new.deleted_at := now();
    new.deleted_by := (select auth.uid());
    return new;
  end if;

  if old.deleted_at is not null and new.deleted_at is null then
    -- Out of the Bin: by files.manage, within 30 days of going in, and nothing else changes.
    if not app.has_permission(old.tenant_id, 'files.manage') then
      raise exception 'only files.manage may restore a document' using errcode = '42501';
    end if;
    if old.deleted_at <= now() - interval '30 days' then
      raise exception 'a document can be restored only within 30 days' using errcode = '23514';
    end if;
    if new.name is distinct from old.name or new.folder is distinct from old.folder
       or new.version <> old.version or new.storage_path <> old.storage_path then
      raise exception 'a document comes back from the Bin as it was' using errcode = '23514';
    end if;
    new.deleted_by := null;
    return new;
  end if;

  if old.deleted_at is not null then
    raise exception 'a document in the Bin cannot change; restore it first' using errcode = '23514';
  end if;
  if new.deleted_by is distinct from old.deleted_by then
    raise exception 'who removed a document is recorded by the database' using errcode = '42501';
  end if;

  if new.version <> old.version and new.version <> old.version + 1 then
    raise exception 'a document moves one version at a time' using errcode = '23514';
  end if;
  if new.storage_path <> old.storage_path
     and new.storage_path not like old.tenant_id::text || '/library/%' then
    raise exception 'a document''s file must stay in its business''s library' using errcode = '23514';
  end if;
  if not app.has_permission(old.tenant_id, 'files.manage') then
    if new.name is distinct from old.name or new.folder is distinct from old.folder then
      raise exception 'only files.manage may rename, move or remove a document' using errcode = '42501';
    end if;
    if new.updated_by is distinct from (select auth.uid()) then
      raise exception 'a save is credited to the person who made it' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- What is in the Bin, and who deleted what, is for the people who manage documents. Everyone in
-- the business still reads the live library.
drop policy library_documents_read on "library_documents";
create policy library_documents_read on "library_documents" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      deleted_at is null
      or (select app.has_permission((select app.active_tenant_id()), 'files.manage'))
    )
  );

-- The daily sweep's one step for one document: marks it removed for good and returns the
-- storage paths to delete. Only documents more than 30 days in the Bin, by the database's clock.
-- A version an e-signature request pinned is kept: that request is its own record (ADR-094) and
-- its signers, its stamping and its certificate rely on the original. Not granted to anyone: only
-- the server's privileged connection calls it.
create function app.library_bin_purge(p_tenant uuid, p_document uuid)
returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  update public.library_documents
     set purged_at = now()
   where tenant_id = p_tenant and id = p_document
     and deleted_at is not null and deleted_at <= now() - interval '30 days'
     and purged_at is null;
  if not found then
    return;
  end if;
  delete from public.library_document_editors
   where tenant_id = p_tenant and document_id = p_document;
  return query
    select distinct v.storage_path
      from public.library_document_versions v
     where v.tenant_id = p_tenant and v.document_id = p_document
       and not exists (
         select 1 from public.sign_requests s
          where s.tenant_id = v.tenant_id and s.original_storage_path = v.storage_path
       );
end;
$$;
revoke execute on function app.library_bin_purge(uuid, uuid) from public, authenticated;
