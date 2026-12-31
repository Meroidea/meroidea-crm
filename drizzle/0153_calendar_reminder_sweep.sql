-- Reminders on the calendar (ADR-150). Every five minutes: tell people about reminders that have
-- come due. One with no time is due at 8:00 am where the business is. Repeats follow the same rules
-- as src/modules/calendar/repeat.ts. Each comes once (dedupe key), and one more than an hour late
-- is dropped rather than arriving when it no longer helps. A private reminder reaches its owner only.
create function app.calendar_reminder_sweep() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  with candidate as (
    select e.*, t.timezone, d.day,
      coalesce((e.starts_at at time zone t.timezone)::time, time '08:00') as at_time,
      ((extract(year from d.day) - extract(year from e.starts_on)) * 12
        + extract(month from d.day) - extract(month from e.starts_on))::int as months
    from public.calendar_entries e
    join public.tenants t on t.id = e.tenant_id
    -- Yesterday too, for one due just before midnight.
    cross join lateral (values ((now() at time zone t.timezone)::date),
                               ((now() at time zone t.timezone)::date - 1)) as d(day)
    where e.kind = 'reminder' and e.deleted_at is null
      and e.starts_on <= d.day
      and (e.repeats <> 'none' or e.starts_on = d.day)
      and (e.repeats_until is null or d.day <= e.repeats_until)
      and t.status in ('trialing', 'active', 'past_due')
      and 'calendar' = any (t.features)
  ), due as (
    select c.*, (c.day + c.at_time) at time zone c.timezone as due_at
    from candidate c
    where case c.repeats
      when 'none' then true
      when 'weekly' then (c.day - c.starts_on) % 7 = 0
      when 'fortnightly' then (c.day - c.starts_on) % 14 = 0
      when 'monthly' then (c.starts_on + make_interval(months => c.months))::date = c.day
      else c.months % 12 = 0 and (c.starts_on + make_interval(months => c.months))::date = c.day
    end
  )
  insert into public.notifications (tenant_id, user_id, type, title, body, url, dedupe_key)
  select d.tenant_id, m.user_id, 'calendar_reminder', 'Reminder: ' || d.title,
    case when d.all_day then 'Today' else 'At ' || to_char(d.day + d.at_time, 'FMHH12:MI am') end,
    '/calendar?day=' || to_char(d.day, 'YYYY-MM-DD'),
    'calendar_reminder:' || d.id || ':' || to_char(d.day + d.at_time, 'YYYY-MM-DD"T"HH24:MI')
  from due d
  join public.tenant_memberships m
    on m.tenant_id = d.tenant_id and m.status = 'active' and not m.is_support
  where d.due_at <= now() and d.due_at > now() - interval '1 hour' and d.due_at >= d.created_at
    and (m.user_id = d.owner_user_id
      or d.audience = 'everyone'
      or (d.audience = 'people' and m.user_id = any (d.audience_user_ids))
      or (d.audience = 'roles' and m.role_id = any (d.audience_role_ids)))
    and exists (select 1 from public.role_permissions rp
                where rp.role_id = m.role_id and rp.permission = 'calendar.view')
  on conflict (tenant_id, user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
--> statement-breakpoint
revoke execute on function app.calendar_reminder_sweep() from public;
--> statement-breakpoint
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('calendar_reminder_sweep', '*/5 * * * *',
      'select app.calendar_reminder_sweep()');
  end if;
end $$;
