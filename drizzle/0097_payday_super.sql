CREATE TABLE "super_payment_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"payslip_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "super_payment_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "super_payment_items_payment_payslip_key" UNIQUE("tenant_id","payment_id","payslip_id")
);
--> statement-breakpoint
CREATE TABLE "super_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sent_on" date NOT NULL,
	"received_on" date,
	"method" text NOT NULL,
	"reference" text,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"note" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "super_payments_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "super_payment_items" ADD CONSTRAINT "super_payment_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "super_payment_items" ADD CONSTRAINT "super_payment_items_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."super_payments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "super_payment_items" ADD CONSTRAINT "super_payment_items_payslip_fk" FOREIGN KEY ("tenant_id","payslip_id") REFERENCES "public"."payslips"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "super_payments" ADD CONSTRAINT "super_payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "super_payment_items_payslip_idx" ON "super_payment_items" USING btree ("tenant_id","payslip_id");--> statement-breakpoint
CREATE INDEX "super_payments_sent_idx" ON "super_payments" USING btree ("tenant_id","sent_on");--> statement-breakpoint
-- Payday Super tracking (ADR-100): super paid to funds against released payslips, written only
-- through the app.super_* functions, and its entry in the books. See docs/database.md.
alter table "super_payments" add constraint super_payments_method_known
  check (method in ('clearing_house', 'fund', 'other'));
alter table "super_payments" add constraint super_payments_amount_positive check (amount > 0);
alter table "super_payments" add constraint super_payments_received_after_sent
  check (received_on is null or received_on >= sent_on);
alter table "super_payments" add constraint super_payments_reference_length
  check (reference is null or char_length(reference) <= 100);
alter table "super_payments" add constraint super_payments_note_length
  check (note is null or char_length(note) <= 300);
alter table "super_payments" add constraint super_payments_void_complete
  check ((voided_at is null) = (void_reason is null)
         and (void_reason is null or char_length(btrim(void_reason)) between 3 and 300));
alter table "super_payment_items" add constraint super_payment_items_amount_positive
  check (amount > 0);

create trigger set_updated_at before update on "super_payments"
  for each row execute function app.set_updated_at();

alter table "super_payments" enable row level security;
alter table "super_payment_items" enable row level security;

-- Super is pay: only whoever runs payroll reads it.
create policy super_payments_read on "super_payments" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );
create policy super_payment_items_read on "super_payment_items" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'payroll.manage'))
  );
create policy feature_switch on "super_payments" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));
create policy feature_switch on "super_payment_items" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'payroll')));

-- Read only: every change goes through the functions below.
grant select on "super_payments" to authenticated;
grant select on "super_payment_items" to authenticated;

--> statement-breakpoint

-- What is still owed to funds for one payslip: its Super Guarantee and salary sacrificed to super,
-- less what payments not voided have covered.
create function app.super_outstanding(p_tenant uuid, p_payslip uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select p.super_amount + p.salary_sacrifice_super
         - coalesce((select sum(i.amount) from public.super_payment_items i
                     join public.super_payments s
                       on s.tenant_id = i.tenant_id and s.id = i.payment_id
                     where i.tenant_id = p_tenant and i.payslip_id = p_payslip
                       and s.voided_at is null), 0)
  from public.payslips p where p.tenant_id = p_tenant and p.id = p_payslip;
$$;
revoke all on function app.super_outstanding(uuid, uuid) from public;

-- Records super sent to funds against released payslips. Each payslip is covered by at most
-- what it still owes, so super is never paid twice.
create function app.super_record_payment(
  p_sent date, p_received date, p_method text, p_reference text, p_note text, p_items jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_today date;
  v_payment uuid;
  v_item jsonb;
  v_payslip public.payslips;
  v_amount numeric;
  v_total numeric := 0;
  v_currency char(3);
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.has_permission(v_tenant, 'payroll.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_today := app.ledger_today(v_tenant);
  if p_sent is null or p_sent > v_today then
    raise exception 'The day it was sent cannot be in the future' using errcode = 'MB002';
  end if;
  if p_received is not null and (p_received < p_sent or p_received > v_today) then
    raise exception 'The day the fund received it is between the day it was sent and today'
      using errcode = 'MB002';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose the payslips this pays' using errcode = 'MB002';
  end if;
  if (select count(distinct x->>'payslip_id') from jsonb_array_elements(p_items) x)
     <> jsonb_array_length(p_items) then
    raise exception 'Each payslip once' using errcode = 'MB002';
  end if;

  insert into public.super_payments (tenant_id, sent_on, received_on, method, reference, amount,
    currency, note, created_by, updated_by)
  values (v_tenant, p_sent, p_received, p_method, nullif(btrim(coalesce(p_reference, '')), ''),
    0.01, 'AUD', nullif(btrim(coalesce(p_note, '')), ''), v_actor, v_actor)
  returning id into v_payment;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_payslip from public.payslips p
    where p.tenant_id = v_tenant and p.id = (v_item->>'payslip_id')::uuid
    for update;
    if not found or v_payslip.status <> 'released' then
      raise exception 'Super is paid on released payslips only' using errcode = 'MB002';
    end if;
    v_amount := (v_item->>'amount')::numeric;
    if v_amount is null or v_amount <= 0 or v_amount <> round(v_amount, 2) then
      raise exception 'Amounts are dollars and cents above zero' using errcode = 'MB002';
    end if;
    if v_amount > app.super_outstanding(v_tenant, v_payslip.id) then
      raise exception 'That is more than % still owes', v_payslip.employee_name
        using errcode = 'MB002';
    end if;
    if v_currency is not null and v_currency <> v_payslip.currency then
      raise exception 'One currency per payment' using errcode = 'MB002';
    end if;
    v_currency := v_payslip.currency;
    insert into public.super_payment_items (tenant_id, payment_id, payslip_id, amount)
    values (v_tenant, v_payment, v_payslip.id, v_amount);
    v_total := v_total + v_amount;
  end loop;

  update public.super_payments set amount = v_total, currency = v_currency
  where tenant_id = v_tenant and id = v_payment;
  return v_payment;
end;
$$;
revoke all on function app.super_record_payment(date, date, text, text, text, jsonb) from public;
grant execute on function app.super_record_payment(date, date, text, text, text, jsonb)
  to authenticated;

-- The day the fund confirmed it received a payment. Set once: a wrong date is corrected by
-- voiding the payment and recording it again, so the record of what was claimed stays.
create function app.super_mark_received(p_payment uuid, p_received date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_payment public.super_payments;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.has_permission(v_tenant, 'payroll.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_payment from public.super_payments s
  where s.tenant_id = v_tenant and s.id = p_payment for update;
  if not found then
    raise exception 'That payment was not found' using errcode = 'P0002';
  end if;
  if v_payment.voided_at is not null or v_payment.received_on is not null then
    raise exception 'This payment can no longer change' using errcode = 'MB002';
  end if;
  if p_received is null or p_received < v_payment.sent_on
     or p_received > app.ledger_today(v_tenant) then
    raise exception 'The day the fund received it is between the day it was sent and today'
      using errcode = 'MB002';
  end if;
  update public.super_payments set received_on = p_received, updated_by = v_actor
  where tenant_id = v_tenant and id = p_payment;
end;
$$;
revoke all on function app.super_mark_received(uuid, date) from public;
grant execute on function app.super_mark_received(uuid, date) to authenticated;

-- Voids a payment recorded by mistake (or one the fund returned). Its entry in the books, if
-- any, is reversed in the same transaction so the books keep agreeing.
create function app.super_void_payment(p_payment uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_entry uuid;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.has_permission(v_tenant, 'payroll.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.super_payments
  set voided_at = now(), void_reason = btrim(p_reason), updated_by = v_actor
  where tenant_id = v_tenant and id = p_payment and voided_at is null;
  if not found then
    raise exception 'That payment was not found' using errcode = 'P0002';
  end if;
  select e.id into v_entry from public.ledger_entries e
  where e.tenant_id = v_tenant and e.source_type = 'super_payment' and e.source_id = p_payment
    and e.source_event = 'paid' and e.reversed_by_entry_id is null;
  if v_entry is not null then
    perform app.ledger_reverse_internal(
      v_tenant, v_actor, v_entry, 'Super payment voided: ' || btrim(p_reason), 'voided',
      app.has_permission(v_tenant, 'books.manage'));
  end if;
end;
$$;
revoke all on function app.super_void_payment(uuid, text) from public;
grant execute on function app.super_void_payment(uuid, text) to authenticated;

--> statement-breakpoint

alter table "ledger_entries" drop constraint ledger_entries_kind_known;
alter table "ledger_entries" add constraint ledger_entries_kind_known
  check (kind in ('money_in', 'money_out', 'transfer', 'journal', 'opening_balance', 'invoice',
                  'invoice_payment', 'credit_note', 'payslip', 'payslip_payment', 'bill',
                  'bill_payment', 'bill_credit', 'bas_settlement', 'super_payment', 'reversal'));
alter table "ledger_entries" drop constraint ledger_entries_source_complete;
alter table "ledger_entries" add constraint ledger_entries_source_complete
  check (
    (source_type is null and source_id is null and source_event is null)
    or (source_type in ('invoice', 'invoice_payment', 'credit_note', 'payslip', 'bill',
                        'bill_payment', 'bill_credit', 'bas_return', 'super_payment')
        and source_id is not null and source_event is not null)
  );

-- Super paid to funds, in the books: it clears super payable (the Super Guarantee and salary
-- sacrificed to super that releasing the payslips owed, ADR-097) from the bank account it left.
-- Dated the day it was sent. Payroll, so hidden without books.view_payroll.
create function app.ledger_pay_super(p_payment uuid, p_account uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_payment public.super_payments;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.has_permission(v_tenant, 'books.record')
     or not app.has_permission(v_tenant, 'books.view_payroll')
     or not app.has_permission(v_tenant, 'payroll.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_payment from public.super_payments s
  where s.tenant_id = v_tenant and s.id = p_payment for update;
  if not found or v_payment.voided_at is not null then
    raise exception 'That payment was not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.ledger_entries e
             where e.tenant_id = v_tenant and e.source_type = 'super_payment'
               and e.source_id = p_payment and e.source_event = 'paid') then
    raise exception 'This payment is already in the books' using errcode = 'MB002';
  end if;
  if not exists (select 1 from public.ledger_accounts a
                 where a.tenant_id = v_tenant and a.id = p_account and a.is_bank
                   and a.archived_at is null) then
    raise exception 'Choose a bank account' using errcode = 'MB002';
  end if;
  return app.ledger_insert_entry(
    v_tenant, v_actor, v_payment.sent_on, 'super_payment', 'Super paid to funds',
    v_payment.reference, null, false, 'super_payment', p_payment, 'paid', true, null,
    jsonb_build_array(
      jsonb_build_object('account_id', app.ledger_system_account(v_tenant, 'super_payable'),
                         'debit', v_payment.amount, 'description', 'Super paid'),
      jsonb_build_object('account_id', p_account, 'credit', v_payment.amount,
                         'description', 'Super paid')),
    app.has_permission(v_tenant, 'books.manage'));
end;
$$;
revoke all on function app.ledger_pay_super(uuid, uuid) from public;
grant execute on function app.ledger_pay_super(uuid, uuid) to authenticated;
