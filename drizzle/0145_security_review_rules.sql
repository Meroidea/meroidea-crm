-- Security review, second pass (ADR-143).

-- Profiles are read and edited inside a business the person has open, like every other row.
drop policy users_read_colleagues on public.users;--> statement-breakpoint
create policy users_read_colleagues on public.users for select to authenticated
  using (
    id = (select app.user_id())
    or exists (
      select 1 from public.tenant_memberships m
      where m.user_id = users.id
        and m.status = 'active'
        and m.tenant_id = (select app.active_tenant_id())
        and m.tenant_id in (select app.tenant_ids())
    )
  );--> statement-breakpoint
drop policy users_update_self on public.users;--> statement-breakpoint
create policy users_update_self on public.users for update to authenticated
  using (
    id = (select app.user_id())
    and (select app.active_tenant_id()) in (select app.tenant_ids())
  )
  with check (
    id = (select app.user_id())
    and (select app.active_tenant_id()) in (select app.tenant_ids())
  );--> statement-breakpoint

-- The email a login was made with is who it belongs to: the platform console and joining a person
-- to a second business both go by it. Nothing in the app changes it, so the sign-in service may
-- not either, even when a person asks it directly. A database administrator still can.
create function app.keep_login_email() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'supabase_auth_admin' and (
    new.email is distinct from old.email
    or (coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change)
  ) then
    raise exception 'The email a login was made with cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;--> statement-breakpoint
revoke all on function app.keep_login_email() from public;--> statement-breakpoint
create trigger keep_login_email
  before update on auth.users
  for each row execute function app.keep_login_email();
