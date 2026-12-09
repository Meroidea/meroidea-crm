CREATE TABLE "document_request_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"requirement_id" uuid NOT NULL,
	CONSTRAINT "document_request_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_request_items_one_key" UNIQUE("tenant_id","request_id","requirement_id")
);
--> statement-breakpoint
CREATE TABLE "document_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"opportunity_id" uuid,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"message" text,
	"emailed" boolean DEFAULT false NOT NULL,
	"last_upload_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_requests_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "document_requests_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "documents" ALTER COLUMN "uploaded_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "document_request_id" uuid;--> statement-breakpoint
ALTER TABLE "document_request_items" ADD CONSTRAINT "document_request_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_request_items" ADD CONSTRAINT "document_request_items_tenant_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "public"."document_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_request_items" ADD CONSTRAINT "document_request_items_tenant_requirement_fk" FOREIGN KEY ("tenant_id","requirement_id") REFERENCES "public"."document_requirements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_tenant_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "public"."contacts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_tenant_opportunity_fk" FOREIGN KEY ("tenant_id","opportunity_id") REFERENCES "public"."opportunities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_tenant_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_tenant_revoked_by_fk" FOREIGN KEY ("tenant_id","revoked_by") REFERENCES "public"."tenant_memberships"("tenant_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_request_items_requirement_idx" ON "document_request_items" USING btree ("tenant_id","requirement_id");--> statement-breakpoint
CREATE INDEX "document_requests_contact_idx" ON "document_requests" USING btree ("tenant_id","contact_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tenant_request_fk" FOREIGN KEY ("tenant_id","document_request_id") REFERENCES "public"."document_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploader" CHECK ("documents"."uploaded_by" is not null or "documents"."document_request_id" is not null);--> statement-breakpoint

-- Requests for documents through a customer link (ADR-106 §16). Staff with documents.view see
-- them; documents.upload sends and withdraws them, always in their own name. The link's hash is
-- never granted to sessions: only src/modules/documents/public.ts, which starts from the link,
-- reads it, through the privileged connection.
alter table "document_requests" enable row level security;
alter table "document_request_items" enable row level security;

create policy document_requests_read on "document_requests" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.view'))
  );
create policy document_requests_insert on "document_requests" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
    and created_by = (select auth.uid())
    and revoked_at is null and last_upload_at is null
  );
create policy document_requests_revoke on "document_requests" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
    and revoked_by = (select auth.uid())
  );
create policy feature_switch on "document_requests" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));

create policy document_request_items_read on "document_request_items" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.view'))
  );
create policy document_request_items_insert on "document_request_items" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'documents.upload'))
  );
create policy feature_switch on "document_request_items" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'crm')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'crm')));

-- A file from a customer link is written only by the link's own code, never by a session.
create policy documents_request_link on "documents" as restrictive for insert to authenticated
  with check (document_request_id is null);

grant select (id, tenant_id, contact_id, opportunity_id, expires_at, message, emailed,
  last_upload_at, revoked_at, revoked_by, created_by, created_at)
  on "document_requests" to authenticated;
grant insert (id, tenant_id, contact_id, opportunity_id, token_hash, expires_at, message, emailed,
  created_by)
  on "document_requests" to authenticated;
grant update (revoked_at, revoked_by) on "document_requests" to authenticated;
grant select, insert on "document_request_items" to authenticated;

--> statement-breakpoint

-- Merging two records of the same person (docs/leads.md §3.4) brings their documents across.
-- Where both have the same contact-level type, the better-placed requirement (verified, then
-- waived, received, rejected, pending) survives and the other's files join it, so nothing is
-- lost and no decision is rewritten. Same checks as app.merge_contact_references. Requests for
-- documents follow: their items move to the surviving requirement and the links keep working.
create or replace function app.merge_contact_documents(p_keep uuid, p_drop uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
  pair record;
  winner uuid;
  loser uuid;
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
      winner := pair.keep_id; loser := pair.drop_id;
    else
      winner := pair.drop_id; loser := pair.keep_id;
    end if;
    update public.documents set requirement_id = winner
    where tenant_id = t and requirement_id = loser;
    -- A request that already asks for the survivor keeps its one item for it.
    delete from public.document_request_items l
    where l.tenant_id = t and l.requirement_id = loser
      and exists (
        select 1 from public.document_request_items w
        where w.tenant_id = t and w.request_id = l.request_id and w.requirement_id = winner
      );
    update public.document_request_items set requirement_id = winner
    where tenant_id = t and requirement_id = loser;
    delete from public.document_requirements where tenant_id = t and id = loser;
  end loop;

  update public.document_requirements set contact_id = p_keep
  where tenant_id = t and contact_id = p_drop;
  update public.documents set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
  update public.document_requests set contact_id = p_keep where tenant_id = t and contact_id = p_drop;
end;
$$;
revoke all on function app.merge_contact_documents(uuid, uuid) from public;
grant execute on function app.merge_contact_documents(uuid, uuid) to authenticated;

--> statement-breakpoint

-- Erasing a person on request (docs/leads.md §6.5) deletes their files' records and returns the
-- storage paths, which the service removes once the erasure has committed. The checklist stays
-- (the fact that a passport was verified is not the passport) without its notes. Their upload
-- links close at once, and the messages written to them go.
create or replace function app.erase_contact_documents(p_contact uuid)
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
  update public.document_requests
  set message = null, revoked_at = coalesce(revoked_at, now())
  where tenant_id = t and contact_id = p_contact;
  return query
    delete from public.documents where tenant_id = t and contact_id = p_contact
    returning storage_path;
end;
$$;
revoke all on function app.erase_contact_documents(uuid) from public;
grant execute on function app.erase_contact_documents(uuid) to authenticated;
