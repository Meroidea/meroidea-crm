-- The business's front door and seats (ADR-113).

-- Seats are set only by the platform owner, through the privileged connection: no grant here.
alter table "tenants" add constraint tenants_seat_limit_range
  check (seat_limit is null or seat_limit between 1 and 10000);
--> statement-breakpoint

-- A business's own admin brands its workspace: logo, colour and its setup checklist. The logo is
-- only ever a file this business uploaded through the server, in its own folder of the
-- `branding` bucket, so a crafted path can never point the public logo route at another
-- business's file or at any other bucket.
alter table "tenants" add constraint tenants_primary_color_hex
  check (primary_color is null or primary_color ~ '^#[0-9a-f]{6}$');
--> statement-breakpoint
alter table "tenants" add constraint tenants_logo_path_own
  check (logo_path is null or logo_path ~ ('^' || id::text || '/logo-[0-9a-f]{32}\.(png|jpg|webp)$'));
--> statement-breakpoint
alter table "tenants" add constraint tenants_onboarding_object
  check (jsonb_typeof(onboarding) = 'object' and octet_length(onboarding::text) <= 4096);
--> statement-breakpoint
grant update (logo_path, primary_color, onboarding) on "tenants" to authenticated;
--> statement-breakpoint

-- Logos: private like every other bucket; read only through /api/brand/<slug>/logo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
--> statement-breakpoint

-- Seats. A login counts while it is active or invited; a platform owner's support seat never
-- does. Lowering the limit below what is in use keeps everyone in, and only stops new logins.
-- The advisory lock makes two people adding staff at the same moment take turns, so the count
-- cannot be read by both before either writes.
create or replace function app.tenant_memberships_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  seat_cap integer;
  in_use integer;
begin
  if new.is_support or new.status not in ('active', 'invited') then
    return new;
  end if;
  if tg_op = 'UPDATE' and not old.is_support and old.status in ('active', 'invited') then
    return new;
  end if;
  select t.seat_limit into seat_cap from public.tenants t where t.id = new.tenant_id;
  if seat_cap is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('seats:' || new.tenant_id::text, 0));
  select count(*) into in_use
    from public.tenant_memberships m
   where m.tenant_id = new.tenant_id
     and m.id <> new.id
     and not m.is_support
     and m.status in ('active', 'invited');
  if in_use >= seat_cap then
    raise exception 'seat_limit_reached' using errcode = '23514';
  end if;
  return new;
end;
$$;
--> statement-breakpoint
revoke all on function app.tenant_memberships_seats() from public;
--> statement-breakpoint
create trigger tenant_memberships_seats
  before insert or update of status, is_support on "tenant_memberships"
  for each row execute function app.tenant_memberships_seats();
