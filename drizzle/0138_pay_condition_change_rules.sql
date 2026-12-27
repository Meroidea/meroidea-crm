-- Changing pay conditions (ADR-135). A change is a new row in employment_contracts that takes over
-- from an earlier one on its start date, and only once both sides have signed.

-- The first day a change could start: never in the past, and never inside a period already paid.
create function app.contract_change_floor(p_tenant uuid, p_employee uuid) returns date
language sql stable security definer set search_path = '' as $$
  select greatest(
    (now() at time zone t.timezone)::date,
    (select max(p.period_end) + 1 from public.payslips p
     where p.tenant_id = p_tenant and p.employee_id = p_employee)
  )
  from public.tenants t where t.id = p_tenant;
$$;
revoke all on function app.contract_change_floor(uuid, uuid) from public;

-- The same for whoever manages staff, who may not be allowed to read payslips themselves.
create function app.earliest_pay_change(p_employee uuid) returns date
language sql stable security definer set search_path = '' as $$
  select app.contract_change_floor(app.active_tenant_id(), p_employee)
  where app.active_tenant_id() in (select app.tenant_ids())
    and app.has_permission(app.active_tenant_id(), 'employees.manage');
$$;
revoke all on function app.earliest_pay_change(uuid) from public;
grant execute on function app.earliest_pay_change(uuid) to authenticated;

--> statement-breakpoint

create function app.keep_contract_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- What may still move once an agreement has been sent: its link, its answer and its signatures.
  moves constant text[] := array['status', 'token_hash', 'token_expires_at', 'sent_at', 'sent_by',
    'viewed_at', 'accepted_at', 'accepted_name', 'accepted_ip', 'accepted_user_agent',
    'declined_at', 'updated_at', 'updated_by', 'deleted_at', 'rate_schedule',
    'employer_signed_at', 'employer_signed_by', 'employer_signed_name', 'employer_signed_ip'];
  -- Once accepted, only the follow-up link and the latest reading of the award's published rates.
  still_moves constant text[] := array['token_hash', 'token_expires_at', 'viewed_at', 'updated_at',
    'updated_by', 'rate_schedule'];
begin
  if tg_op = 'UPDATE' then
    if old.status = 'accepted' and to_jsonb(new) - still_moves <> to_jsonb(old) - still_moves then
      raise exception 'An accepted agreement cannot be changed.' using errcode = 'check_violation';
    end if;
    if old.status <> 'draft' and to_jsonb(new) - moves <> to_jsonb(old) - moves then
      raise exception 'The terms of an agreement cannot be changed once it has been sent.'
        using errcode = 'check_violation';
    end if;
  end if;

  if new.supersedes_id is not null and new.status = 'accepted'
    and (tg_op = 'INSERT' or old.status <> 'accepted')
  then
    if new.employer_signed_at is null or new.accepted_at is null then
      raise exception 'A change to pay conditions needs both signatures.'
        using errcode = 'check_violation';
    end if;
    if new.start_date < app.contract_change_floor(new.tenant_id, new.employee_id) then
      raise exception 'Pay conditions cannot be changed for days that have passed or been paid.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.keep_contract_terms() from public;

create trigger keep_contract_terms before insert or update on "employment_contracts"
  for each row execute function app.keep_contract_terms();
