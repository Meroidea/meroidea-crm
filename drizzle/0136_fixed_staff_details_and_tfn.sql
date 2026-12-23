-- Fixed staff details, and the tax file number in Payroll (ADR-134).

-- Once a person has accepted a contract, the name, email and phone on their staff record are the
-- ones they accepted under. They are fixed for every role, the privileged one included. A phone
-- number that was never recorded can still be added once. SECURITY DEFINER so the check does not
-- depend on whether the person saving may read contracts.
create function app.keep_accepted_staff_details() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.first_name is distinct from old.first_name
      or new.last_name is distinct from old.last_name
      or new.email is distinct from old.email
      or (old.phone is not null and new.phone is distinct from old.phone))
    and exists (
      select 1 from public.employment_contracts c
      where c.tenant_id = old.tenant_id and c.employee_id = old.id and c.accepted_at is not null
    )
  then
    raise exception 'Name, email and phone cannot be changed once a contract has been accepted.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function app.keep_accepted_staff_details() from public;

create trigger keep_accepted_staff_details before update on "employees"
  for each row execute function app.keep_accepted_staff_details();

--> statement-breakpoint

-- The same person's login shows a name and phone too, which they could otherwise change
-- themselves. Fixed while they work anywhere under an accepted contract.
create function app.login_details_fixed(login uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.employees e
    join public.employment_contracts c on c.tenant_id = e.tenant_id and c.employee_id = e.id
    where e.user_id = login and e.status = 'active' and e.deleted_at is null
      and c.accepted_at is not null
  );
$$;
revoke all on function app.login_details_fixed(uuid) from public;

create function app.my_details_fixed() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.login_details_fixed(app.user_id());
$$;
revoke all on function app.my_details_fixed() from public;
grant execute on function app.my_details_fixed() to authenticated;

create function app.keep_accepted_login_details() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.full_name is distinct from old.full_name
      or (old.phone is not null and new.phone is distinct from old.phone))
    and app.login_details_fixed(old.id)
  then
    raise exception 'Name and phone cannot be changed once a contract has been accepted.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function app.keep_accepted_login_details() from public;

create trigger keep_accepted_login_details before update on "users"
  for each row execute function app.keep_accepted_login_details();

--> statement-breakpoint

-- Someone who manages staff and may see tax details can record a tax file number given on paper,
-- or correct one. Nothing else here is theirs to write: bank, super and declaration answers still
-- come only from the person, through their own link.
create policy employee_payroll_details_add_tfn on "employee_payroll_details"
  for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
    and (select app.has_permission((select app.active_tenant_id()), 'employees.view_sensitive'))
    and tax_file_number_ciphertext is not null
    and tax_resident is null and claims_tax_free_threshold is null and has_study_loan is null
    and bank_account_name is null and bank_bsb_ciphertext is null
    and bank_account_ciphertext is null and bank_account_last3 is null
    and super_fund_name is null and super_fund_usi is null and super_member_ciphertext is null
  );
create policy employee_payroll_details_change_tfn on "employee_payroll_details"
  for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'employees.manage'))
    and (select app.has_permission((select app.active_tenant_id()), 'employees.view_sensitive'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and tax_file_number_ciphertext is not null
  );
grant insert, update (tax_file_number_ciphertext)
  on "employee_payroll_details" to authenticated;
