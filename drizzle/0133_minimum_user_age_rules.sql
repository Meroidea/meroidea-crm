-- How old someone must be to use Meroidea (ADR-131). Sixteen is the floor for everyone; the
-- platform owner can ask for more in a business. Sessions are granted no update on this column.
alter table "tenants"
  add constraint tenants_minimum_user_age_range check (minimum_user_age between 16 and 99);

--> statement-breakpoint

alter table "user_birth_dates" enable row level security;

--> statement-breakpoint

-- A person reads their own and nobody else's. No insert, update or delete: a date is given once,
-- through app.declare_date_of_birth, so someone turned away cannot come back with another one.
grant select on "user_birth_dates" to authenticated;

--> statement-breakpoint

create policy user_birth_dates_read_own on "user_birth_dates" for select to authenticated
  using (user_id = (select auth.uid()));

--> statement-breakpoint

-- Whether someone is old enough for a business: 'ok', 'unknown' (no date of birth anywhere) or
-- 'under_age'. It looks at the date they gave and at the one on their staff record there; when
-- the two differ the younger counts. "Today" is the business's own calendar day, so they are let
-- in on their birthday. A platform owner's support seat is not a user of the business.
create or replace function app.user_age_status(p_tenant uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (
      select 1 from public.tenant_memberships m
      where m.tenant_id = p_tenant and m.user_id = p_user and m.is_support
    ) then 'ok'
    when born.latest is null then 'unknown'
    when extract(year from age((now() at time zone t.timezone)::date, born.latest))
      < t.minimum_user_age then 'under_age'
    else 'ok'
  end
  from public.tenants t
  cross join lateral (
    select max(known.date_of_birth) as latest
    from (
      select b.date_of_birth from public.user_birth_dates b where b.user_id = p_user
      union all
      select e.date_of_birth from public.employees e
      where e.tenant_id = p_tenant and e.user_id = p_user and e.deleted_at is null
    ) known
  ) born
  where t.id = p_tenant;
$$;

--> statement-breakpoint

-- It takes any person's id, so only the functions here (and the platform console) may call it.
revoke execute on function app.user_age_status(uuid, uuid) from public;

--> statement-breakpoint

-- The two functions every policy rests on now leave out a business its member is too young for,
-- so the database refuses them whatever the app does. A person whose date is not known yet is
-- held at the date-of-birth page by the app (requireTenantContext, authedAction).
create or replace function app.tenant_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.tenant_id
  from public.tenant_memberships m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and app.user_age_status(m.tenant_id, m.user_id) <> 'under_age';
$$;

--> statement-breakpoint

create or replace function app.has_permission(tenant uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.feature_enabled(tenant, app.permission_feature(perm)) and exists (
    select 1
    from public.tenant_memberships m
    join public.role_permissions rp
      on rp.tenant_id = m.tenant_id and rp.role_id = m.role_id
    where m.user_id = auth.uid()
      and m.status = 'active'
      and m.tenant_id = tenant
      and rp.permission = perm
  ) and app.user_age_status(tenant, auth.uid()) <> 'under_age';
$$;

--> statement-breakpoint

-- Records the signed-in person's date of birth, once, and answers whether they are old enough
-- for the business they are opening. The audit entry says that it was given, never the date.
create or replace function app.declare_date_of_birth(p_tenant uuid, p_date date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not exists (
    select 1 from public.tenant_memberships m
    where m.tenant_id = p_tenant and m.user_id = me and m.status = 'active' and not m.is_support
  ) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if p_date is null or p_date < date '1900-01-01' or p_date > (now() at time zone 'utc')::date + 1 then
    raise exception 'invalid_date_of_birth' using errcode = '22007';
  end if;

  insert into public.user_birth_dates (user_id, date_of_birth) values (me, p_date)
  on conflict (user_id) do nothing;
  if found then
    insert into public.audit_logs
      (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, context)
    values (
      p_tenant, me, 'user', 'create', 'user', me,
      jsonb_build_object('dateOfBirthGiven', true, 'oldEnough',
        app.user_age_status(p_tenant, me) = 'ok')
    );
  end if;
  return app.user_age_status(p_tenant, me);
end;
$$;

--> statement-breakpoint

revoke execute on function app.declare_date_of_birth(uuid, date) from public;

--> statement-breakpoint

grant execute on function app.declare_date_of_birth(uuid, date) to authenticated;

--> statement-breakpoint

-- app.my_context also returns the minimum age and whether this person meets it. The return type
-- changes, so the function is replaced (body otherwise as in 0079).
drop function app.my_context(uuid);

--> statement-breakpoint

create function app.my_context(preferred uuid default null)
returns table (
  tenant_id uuid,
  membership_id uuid,
  role_key text,
  role_name text,
  tenant_name text,
  tenant_slug text,
  tenant_timezone text,
  tenant_currency char(3),
  tenant_country char(2),
  tenant_primary_color text,
  tenant_status text,
  tenant_labels jsonb,
  tenant_settings jsonb,
  grants jsonb,
  tenant_features text[],
  is_support boolean,
  location_latitude numeric,
  location_longitude numeric,
  clock_radius_metres integer,
  team_user_ids uuid[],
  tenant_legal_name text,
  tenant_business_number text,
  minimum_user_age integer,
  age_status text
)
language sql stable security definer set search_path = '' as $$
  select
    t.id,
    m.id,
    r.key,
    r.name,
    t.name,
    t.slug,
    t.timezone,
    t.default_currency,
    t.default_country,
    t.primary_color,
    t.status::text,
    t.labels,
    t.settings,
    coalesce(
      (select jsonb_object_agg(rp.permission, coalesce(rp.scope::text, 'true'))
       from public.role_permissions rp
       where rp.role_id = r.id and rp.tenant_id = t.id
         and app.feature_enabled(t.id, app.permission_feature(rp.permission))),
      '{}'::jsonb
    ),
    t.features,
    m.is_support,
    t.location_latitude,
    t.location_longitude,
    t.clock_radius_metres,
    array(
      select distinct colleague.user_id
      from public.tenant_memberships colleague
      where colleague.tenant_id = t.id
        and colleague.status = 'active'
        and (
          colleague.user_id = m.user_id
          or (m.team_id is not null and colleague.team_id = m.team_id)
          or colleague.team_id in (
            select team.id from public.teams team
            where team.tenant_id = t.id and team.manager_user_id = m.user_id
          )
        )
    ),
    t.legal_name,
    t.business_number,
    t.minimum_user_age,
    app.user_age_status(t.id, m.user_id)
  from public.tenant_memberships m
  join public.tenants t on t.id = m.tenant_id
  join public.roles r on r.id = m.role_id and r.tenant_id = m.tenant_id
  where m.user_id = auth.uid()
    and m.status = 'active'
    and (preferred is null or t.id = preferred)
  order by (t.id is not distinct from preferred) desc, m.created_at
  limit 1;
$$;

--> statement-breakpoint

grant execute on function app.my_context(uuid) to authenticated;
