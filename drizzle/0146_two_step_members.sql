-- Two-step sign-in (ADR-144). Which of the business's own people have it on, for whoever manages
-- its people. Only that yes or no leaves the sign-in service's own table, never a key.
create function app.members_with_two_step() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.tenant_memberships m
  where m.tenant_id = (select app.active_tenant_id())
    and m.tenant_id in (select app.tenant_ids())
    and (select app.has_permission(app.active_tenant_id(), 'users.manage'))
    and exists (
      select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified'
    );
$$;--> statement-breakpoint
revoke all on function app.members_with_two_step() from public;--> statement-breakpoint
grant execute on function app.members_with_two_step() to authenticated;
