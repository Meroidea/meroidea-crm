-- One colour for each roster team (ADR-130). Teams move from the five chart colours to sixteen of
-- their own. In each business the oldest team keeps the nearest match to its old colour, and a
-- team whose colour is taken gets the first free one.

alter table public.roster_teams drop constraint roster_teams_color_known;

--> statement-breakpoint

do $$
declare
  palette constant text[] := array[
    'roster-blue', 'roster-orange', 'roster-green', 'roster-pink', 'roster-yellow',
    'roster-purple', 'roster-teal', 'roster-red', 'roster-navy', 'roster-lime', 'roster-brown',
    'roster-sky', 'roster-plum', 'roster-coral', 'roster-olive', 'roster-lavender'];
  team record;
  taken text[] := '{}';
  business uuid;
  chosen text;
begin
  for team in
    select id, tenant_id, deleted_at,
      case color
        when 'chart-1' then 'roster-navy'
        when 'chart-2' then 'roster-sky'
        when 'chart-4' then 'roster-teal'
        when 'chart-5' then 'roster-coral'
        else 'roster-blue'
      end as nearest
    from public.roster_teams
    order by tenant_id, created_at, id
  loop
    if business is distinct from team.tenant_id then
      business := team.tenant_id;
      taken := '{}';
    end if;
    chosen := team.nearest;
    if team.deleted_at is null then
      if chosen = any (taken) then
        -- Past sixteen teams nothing is free, and the nearest match is shared.
        select coalesce(
          (select c from unnest(palette) with ordinality as p (c, n)
           where c <> all (taken) order by n limit 1),
          team.nearest) into chosen;
      end if;
      taken := taken || chosen;
    end if;
    update public.roster_teams set color = chosen where id = team.id;
  end loop;
end $$;

--> statement-breakpoint

alter table public.roster_teams add constraint roster_teams_color_known
  check (color in (
    'roster-blue', 'roster-orange', 'roster-green', 'roster-pink', 'roster-yellow',
    'roster-purple', 'roster-teal', 'roster-red', 'roster-navy', 'roster-lime', 'roster-brown',
    'roster-sky', 'roster-plum', 'roster-coral', 'roster-olive', 'roster-lavender'));
