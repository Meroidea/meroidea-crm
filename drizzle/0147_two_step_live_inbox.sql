-- Two-step sign-in (ADR-144). The live inbox is the one thing a browser reads from Supabase directly,
-- so the database checks the second step there itself.
create function app.second_step_done() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' or not exists (
    select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'
  );
$$;--> statement-breakpoint
revoke all on function app.second_step_done() from public;--> statement-breakpoint
grant execute on function app.second_step_done() to authenticated;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.social_channel_allowed(p_topic text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p_topic ~ '^social:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      app.has_permission(substr(p_topic, 8)::uuid, 'social.view') and (select app.second_step_done())
      and exists (
        select 1 from public.tenants t
        where t.id = substr(p_topic, 8)::uuid and t.status not in ('suspended', 'awaiting_agreement')
      )
    else false
  end;
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.social_presence_allowed(p_topic text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p_topic ~ '^social-presence:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then app.has_permission(substr(p_topic, 17)::uuid, 'social.view') and (select app.second_step_done())
      and exists (
        select 1 from public.tenants t
        where t.id = substr(p_topic, 17)::uuid
          and t.status not in ('suspended', 'awaiting_agreement')
      )
    else false
  end;
$function$;
