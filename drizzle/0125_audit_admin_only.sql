-- The audit log is for the business's Admin only (ADR-119). `audit.view` stays a permission, so
-- the log's policy (`audit_read`, ADR-063) and its helpers keep working unchanged, but only the
-- Admin role (`owner`) may hold it. Production checked before this release: only Admin roles held it.

delete from public.role_permissions rp
using public.roles r
where r.id = rp.role_id
  and rp.permission = 'audit.view'
  and r.key <> 'owner';

-- No other role can be given it, whoever writes the grant.
create or replace function app.role_permissions_admin_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.permission = 'audit.view' and not exists (
    select 1 from public.roles r where r.id = new.role_id and r.key = 'owner'
  ) then
    raise exception 'only the Admin role can read the audit log' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app.role_permissions_admin_only() from public;

create trigger role_permissions_admin_only
before insert or update of permission, role_id on public.role_permissions
for each row execute function app.role_permissions_admin_only();

-- A role's key says whether it is the Admin, so it never changes to or from `owner`.
create or replace function app.roles_owner_key_fixed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.key is distinct from old.key and (old.key = 'owner' or new.key = 'owner') then
    raise exception 'the Admin role keeps its key' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app.roles_owner_key_fixed() from public;

create trigger roles_owner_key_fixed
before update of key on public.roles
for each row execute function app.roles_owner_key_fixed();
