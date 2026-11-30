ALTER TABLE "employees" ADD COLUMN "address_line1" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "address_line2" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "address_suburb" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "address_state" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "address_postcode" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "address_country" char(2) DEFAULT 'AU' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "employment_basis" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "income_type" text DEFAULT 'SAW' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "income_country" char(2);--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "tax_treatment_code" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "cessation_type" text;--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "tax_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "salary_sacrifice_super" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "salary_sacrifice_other" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "payslips" ADD COLUMN "post_tax_deductions" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
-- Payroll for Single Touch Payroll Phase 2 (ADR-097): what each payslip takes off before and
-- after tax, the employee's STP details, the books posting that follows, and W1 and W2 for the
-- BAS straight from payslips. See docs/database.md.
alter table "payslips" drop constraint payslips_amounts_sane;
alter table "payslips" add constraint payslips_amounts_sane
  check (minutes >= 0 and gross >= 0 and tax_withheld >= 0 and super_rate between 0 and 100
    and salary_sacrifice_super >= 0 and salary_sacrifice_other >= 0 and post_tax_deductions >= 0
    and salary_sacrifice_super + salary_sacrifice_other <= gross
    and tax_withheld <= gross - salary_sacrifice_super - salary_sacrifice_other
    and net = gross - salary_sacrifice_super - salary_sacrifice_other - tax_withheld
              - post_tax_deductions
    and net >= 0);

alter table "employees" add constraint employees_address_state_known
  check (address_state is null
         or address_state in ('NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT', 'OTH'));
alter table "employees" add constraint employees_address_postcode_format
  check (address_postcode is null or address_postcode ~ '^[0-9A-Za-z -]{3,10}$');
alter table "employees" add constraint employees_address_country_format
  check (address_country ~ '^[A-Z]{2}$');
alter table "employees" add constraint employees_address_lengths
  check (char_length(coalesce(address_line1, '')) <= 200
         and char_length(coalesce(address_line2, '')) <= 200
         and char_length(coalesce(address_suburb, '')) <= 100);
alter table "employees" add constraint employees_employment_basis_known
  check (employment_basis is null or employment_basis in ('F', 'P', 'C', 'L', 'V', 'D', 'N'));
alter table "employees" add constraint employees_income_type_known
  check (income_type in ('SAW', 'CHP', 'IAA', 'WHM', 'SWP', 'FEI', 'JPD', 'VOL', 'LAB', 'OSP'));
alter table "employees" add constraint employees_income_country_format
  check (income_country is null or income_country ~ '^[A-Z]{2}$');
alter table "employees" add constraint employees_tax_treatment_format
  check (tax_treatment_code is null or tax_treatment_code ~ '^[RAHSWFNDV][A-Z][SX][A-Z0-9]{3}$');
alter table "employees" add constraint employees_cessation_type_known
  check (cessation_type is null or cessation_type in ('V', 'I', 'D', 'R', 'F', 'C', 'T'));

--> statement-breakpoint

-- A released payslip in the books. Wages expense is everything earned; super expense is the
-- Super Guarantee. What is owed: the employee's net pay, PAYG withheld to the ATO, the super fund
-- (the Super Guarantee and any salary sacrificed to super), and whoever the other deductions are
-- for (salary sacrificed benefits and after-tax deductions). Debits: gross + SG; credits: the
-- same, since net = gross − sacrifice − tax − deductions.
create or replace function app.ledger_payslip_released(
  p_tenant uuid, p_actor uuid, p_payslip uuid, p_may_pass_lock boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_settings public.ledger_settings;
  v_payslip public.payslips;
  v_existing uuid;
  v_lines jsonb;
  v_period text;
  v_super_owed numeric;
  v_other_owed numeric;
begin
  select * into v_settings from public.ledger_settings s where s.tenant_id = p_tenant;
  if not found then return null; end if;
  select * into v_payslip from public.payslips p
  where p.tenant_id = p_tenant and p.id = p_payslip and p.status = 'released';
  if not found or v_payslip.gross <= 0 or v_payslip.payment_date < v_settings.start_date then
    return null;
  end if;
  select e.id into v_existing from public.ledger_entries e
  where e.tenant_id = p_tenant and e.source_type = 'payslip' and e.source_id = p_payslip
    and e.source_event = 'released';
  if v_existing is not null then return v_existing; end if;

  v_super_owed := v_payslip.super_amount + v_payslip.salary_sacrifice_super;
  v_other_owed := v_payslip.salary_sacrifice_other + v_payslip.post_tax_deductions;
  v_lines := jsonb_build_array(jsonb_build_object(
    'account_id', app.ledger_system_account(p_tenant, 'wages_expense'),
    'debit', v_payslip.gross, 'description', 'Gross wages'));
  if v_payslip.super_amount > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', app.ledger_system_account(p_tenant, 'super_expense'),
      'debit', v_payslip.super_amount, 'description', 'Superannuation guarantee'));
  end if;
  if v_super_owed > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', app.ledger_system_account(p_tenant, 'super_payable'),
      'credit', v_super_owed,
      'description', case when v_payslip.salary_sacrifice_super > 0
                          then 'Super owed to the fund, with salary sacrifice'
                          else 'Super owed to the fund' end));
  end if;
  if v_payslip.tax_withheld > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', app.ledger_system_account(p_tenant, 'payg_withholding'),
      'credit', v_payslip.tax_withheld, 'description', 'PAYG withheld'));
  end if;
  if v_other_owed > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', app.ledger_ensure_account(p_tenant, 'payroll_deductions',
                                              'Payroll deductions payable', 'liability',
                                              'current_liability',
                                              array['827', '828', '829', '8270']),
      'credit', v_other_owed, 'description', 'Deductions owed to others'));
  end if;
  if v_payslip.net > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', app.ledger_system_account(p_tenant, 'wages_payable'),
      'credit', v_payslip.net, 'description', 'Net pay owed'));
  end if;
  v_period := to_char(v_payslip.period_start, 'DD Mon') || ' – '
              || to_char(v_payslip.period_end, 'DD Mon YYYY');
  return app.ledger_insert_entry(
    p_tenant, p_actor, v_payslip.payment_date, 'payslip',
    'Pay for ' || v_payslip.employee_name || ', ' || v_period, null, v_payslip.employee_name,
    false, 'payslip', p_payslip, 'released', true, null, v_lines, p_may_pass_lock);
end;
$$;
revoke all on function app.ledger_payslip_released(uuid, uuid, uuid, boolean) from public;

-- W1 and W2 for the BAS, from released payslips paid in the window (ADR-097): W1 is gross less
-- salary sacrifice, as the ATO's instructions require; W2 is the tax withheld. Payslips released
-- after the last lodgement and paid in that lodged period are the late ones. For whoever may see
-- pay in the books.
create function app.bas_payroll_totals(
  p_from date, p_to date, p_late_until date, p_since timestamptz, p_as_of timestamptz
) returns table (w1 numeric, w2 numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.feature_enabled(v_tenant, 'books')
     or not app.has_permission(v_tenant, 'books.view_payroll') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select coalesce(sum(p.gross - p.salary_sacrifice_super - p.salary_sacrifice_other), 0),
         coalesce(sum(p.tax_withheld), 0)
  from public.payslips p
  where p.tenant_id = v_tenant and p.status = 'released' and p.released_at <= p_as_of
    and (p.payment_date between p_from and p_to
         or (p_since is not null and p_late_until is not null and p.payment_date < p_from
             and p.payment_date <= p_late_until and p.released_at > p_since));
end;
$$;
revoke all on function app.bas_payroll_totals(date, date, date, timestamptz, timestamptz)
  from public;
grant execute on function app.bas_payroll_totals(date, date, date, timestamptz, timestamptz)
  to authenticated;
