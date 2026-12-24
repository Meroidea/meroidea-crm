-- Who may read and write the tables from 0141 (ADR-140). Applied in the same migrate run.

alter table "award_data" enable row level security;
alter table "employee_award_rates" enable row level security;

-- award_data is public reference data that only the server touches: no policy and no grant, so
-- nobody signed in can put a wrong rate in it.
revoke all on "award_data" from authenticated, anon;

alter table "employee_award_rates" add constraint employee_award_rates_reason
  check (reason in ('first_read', 'award_change', 'birthday', 'confirmed'));

-- Whoever manages staff sees everyone's; each person sees their own.
create policy employee_award_rates_read on "employee_award_rates" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (
      (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
      or employee_id in (select app.my_employee_ids())
    )
  );
-- Added by an admin in their own name, or by the daily check, which has none. Never changed.
create policy employee_award_rates_add on "employee_award_rates" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
    and created_by = (select app.user_id())
  );
create policy feature_switch on "employee_award_rates" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'staff')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'staff')));

revoke all on "employee_award_rates" from authenticated, anon;
grant select, insert on "employee_award_rates" to authenticated;

--> statement-breakpoint

-- What someone agreed to be paid, for them to read. The contracts table itself is only open to
-- whoever manages staff, because it also holds notes such as why a lower rate was allowed.
create function app.my_pay_conditions()
returns table (contract_id uuid, employee_id uuid, employment_type text, position_title text,
  start_date date, accepted_at timestamptz, hours_per_week numeric, pay_basis text,
  pay_rate numeric, currency text, award_code text, award_name text, classification text,
  below_minimum boolean, rate_schedule jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.employee_id, c.employment_type::text, c.position_title, c.start_date,
    c.accepted_at, c.hours_per_week, c.pay_basis::text, c.pay_rate, c.currency::text,
    c.award_code, c.award_name, c.classification, c.below_minimum_reason is not null,
    c.rate_schedule
  from public.employment_contracts c
  where c.tenant_id = app.active_tenant_id()
    and c.employee_id in (select app.my_employee_ids())
    and c.status = 'accepted' and c.deleted_at is null
    and app.feature_enabled(app.active_tenant_id(), 'staff');
$$;
revoke all on function app.my_pay_conditions() from public;
grant execute on function app.my_pay_conditions() to authenticated;
