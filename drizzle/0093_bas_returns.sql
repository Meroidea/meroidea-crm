CREATE TABLE "bas_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"frequency" text NOT NULL,
	"basis" text NOT NULL,
	"reporting_method" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"manual" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"labels" jsonb,
	"gst_on_sales" numeric(14, 2),
	"gst_on_purchases" numeric(14, 2),
	"payg_withheld" numeric(14, 2),
	"net_payable" numeric(14, 2),
	"currency" char(3),
	"due_date" date,
	"lodged_on" date,
	"lodged_at" timestamp with time zone,
	"lodged_by" uuid,
	"ato_reference" text,
	"ato_document_id" text,
	"settlement_entry_id" uuid,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "bas_returns_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "bas_settings" (
	"tenant_id" uuid NOT NULL,
	"gst_registered" boolean DEFAULT true NOT NULL,
	"gst_frequency" text DEFAULT 'quarterly' NOT NULL,
	"gst_basis" text DEFAULT 'accrual' NOT NULL,
	"reporting_method" text DEFAULT 'simpler' NOT NULL,
	"payg_withholding" boolean DEFAULT false NOT NULL,
	"payg_instalments" text DEFAULT 'none' NOT NULL,
	"instalment_amount" numeric(14, 2),
	"instalment_rate" numeric(5, 2),
	"fuel_tax_credits" boolean DEFAULT false NOT NULL,
	"wine_equalisation_tax" boolean DEFAULT false NOT NULL,
	"luxury_car_tax" boolean DEFAULT false NOT NULL,
	"fbt_instalments" boolean DEFAULT false NOT NULL,
	"lodges_through_agent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "bas_settings_pkey" PRIMARY KEY("tenant_id")
);
--> statement-breakpoint
ALTER TABLE "bas_returns" ADD CONSTRAINT "bas_returns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bas_returns" ADD CONSTRAINT "bas_returns_settlement_fk" FOREIGN KEY ("tenant_id","settlement_entry_id") REFERENCES "public"."ledger_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bas_settings" ADD CONSTRAINT "bas_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bas_returns_period_idx" ON "bas_returns" USING btree ("tenant_id","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "bas_returns_live_period_key" ON "bas_returns" USING btree ("tenant_id","period_start","period_end") WHERE voided_at is null;
--> statement-breakpoint
-- GST and the Business Activity Statement (ADR-095): the rules, who may read and write what, the
-- lodgement and cash-basis functions, the feature switch, and the new permission for existing
-- businesses. See docs/database.md §7p.
alter table "bas_settings" add constraint bas_settings_frequency_known
  check (gst_frequency in ('monthly', 'quarterly', 'annual'));
alter table "bas_settings" add constraint bas_settings_basis_known
  check (gst_basis in ('accrual', 'cash'));
alter table "bas_settings" add constraint bas_settings_method_known
  check (reporting_method in ('simpler', 'full'));
alter table "bas_settings" add constraint bas_settings_instalments_known
  check (payg_instalments in ('none', 'amount', 'rate'));
alter table "bas_settings" add constraint bas_settings_instalment_amount_range
  check (instalment_amount is null or instalment_amount >= 0);
alter table "bas_settings" add constraint bas_settings_instalment_rate_range
  check (instalment_rate is null or (instalment_rate >= 0 and instalment_rate <= 100));

alter table "bas_returns" add constraint bas_returns_status_known
  check (status in ('draft', 'lodged'));
alter table "bas_returns" add constraint bas_returns_frequency_known
  check (frequency in ('monthly', 'quarterly', 'annual'));
alter table "bas_returns" add constraint bas_returns_basis_known
  check (basis in ('accrual', 'cash'));
alter table "bas_returns" add constraint bas_returns_method_known
  check (reporting_method in ('simpler', 'full'));
alter table "bas_returns" add constraint bas_returns_period_order
  check (period_start <= period_end);
alter table "bas_returns" add constraint bas_returns_lodged_complete
  check ((status = 'lodged') = (lodged_at is not null and lodged_on is not null and labels is not null
                                and net_payable is not null));
alter table "bas_returns" add constraint bas_returns_voided_lodged
  check (voided_at is null or status = 'lodged');
alter table "bas_returns" add constraint bas_returns_notes_length
  check (notes is null or char_length(notes) <= 2000);
alter table "bas_returns" add constraint bas_returns_reference_length
  check (ato_reference is null or char_length(ato_reference) <= 60);
alter table "bas_returns" add constraint bas_returns_document_id_length
  check (ato_document_id is null or char_length(ato_document_id) <= 40);
alter table "bas_returns" add constraint bas_returns_void_reason_length
  check (void_reason is null or char_length(void_reason) <= 300);
alter table "bas_returns" add constraint bas_returns_manual_object
  check (jsonb_typeof(manual) = 'object' and pg_column_size(manual) <= 8192);

create trigger set_updated_at before update on "bas_settings"
  for each row execute function app.set_updated_at();
create trigger set_updated_at before update on "bas_returns"
  for each row execute function app.set_updated_at();

-- A lodged statement is a record of what was sent to the ATO: it never changes, except to be
-- voided once (recorded by mistake). Only app.bas_lodge turns a draft into a lodged statement.
create function app.bas_returns_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.voided_at is not null then
    raise exception 'A voided statement cannot be changed' using errcode = 'MB002';
  end if;
  if old.status = 'lodged'
     and (to_jsonb(new) - array['voided_at', 'voided_by', 'void_reason', 'updated_at', 'updated_by'])
         <> (to_jsonb(old) - array['voided_at', 'voided_by', 'void_reason', 'updated_at', 'updated_by']) then
    raise exception 'A lodged statement cannot be changed; void it instead' using errcode = 'MB002';
  end if;
  if new.period_start <> old.period_start or new.period_end <> old.period_end then
    raise exception 'A statement keeps its period' using errcode = 'MB002';
  end if;
  return new;
end;
$$;
create trigger bas_returns_guard before update on "bas_returns"
  for each row execute function app.bas_returns_guard();

--> statement-breakpoint

alter table "ledger_entries" drop constraint ledger_entries_kind_known;
alter table "ledger_entries" add constraint ledger_entries_kind_known
  check (kind in ('money_in', 'money_out', 'transfer', 'journal', 'opening_balance', 'invoice',
                  'invoice_payment', 'credit_note', 'payslip', 'payslip_payment', 'bill',
                  'bill_payment', 'bill_credit', 'bas_settlement', 'reversal'));
alter table "ledger_entries" drop constraint ledger_entries_source_complete;
alter table "ledger_entries" add constraint ledger_entries_source_complete
  check (
    (source_type is null and source_id is null and source_event is null)
    or (source_type in ('invoice', 'invoice_payment', 'credit_note', 'payslip', 'bill',
                        'bill_payment', 'bill_credit', 'bas_return')
        and source_id is not null and source_event is not null)
  );

--> statement-breakpoint

-- An account the books need for something newer than the business's chart (the ATO account,
-- PAYG instalments, BAS rounding). Found by its role, or added with the first free code from the
-- list. Internal: the callers check who is asking.
create function app.ledger_ensure_account(
  p_tenant uuid, p_key text, p_name text, p_type text, p_subtype text, p_codes text[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_code text;
  v_tax uuid := app.ledger_system_tax_code(p_tenant, 'bas_excluded');
begin
  select a.id into v_id from public.ledger_accounts a
  where a.tenant_id = p_tenant and a.system_key = p_key;
  if v_id is not null then return v_id; end if;
  select c into v_code from unnest(p_codes) with ordinality as t(c, n)
  where not exists (select 1 from public.ledger_accounts a
                    where a.tenant_id = p_tenant and a.code = t.c)
  order by n limit 1;
  if v_code is null then
    raise exception 'The chart of accounts has no free code for the % account', p_name
      using errcode = 'MB003';
  end if;
  insert into public.ledger_accounts
    (tenant_id, code, name, type, subtype, system_key, default_tax_code_id, description)
  values
    (p_tenant, v_code, p_name, p_type, p_subtype, p_key, v_tax,
     'Added by the books for the Business Activity Statement.')
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function app.ledger_ensure_account(uuid, text, text, text, text, text[]) from public;

-- Cash basis: each customer or supplier payment (and the reversal of a voided one) in the
-- window, with the document it paid and that document's lines less live credit notes, so the
-- statement can count GST as the money moves (ADR-095). Reads invoices and bills on behalf of
-- someone who may see the books, whether or not they may open invoices themselves.
-- Lines are credit-positive: invoice lines positive, bill lines negative.
create function app.bas_cash_settlements(
  p_from date, p_to date, p_late_until date, p_since timestamptz, p_as_of timestamptz
) returns table (
  entry_id uuid, entry_number integer, entry_date date, description text, late boolean,
  sign integer, document_kind text, document_id uuid, allocated numeric, lines jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_income uuid;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.feature_enabled(v_tenant, 'books') or not app.has_permission(v_tenant, 'books.view') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select s.invoice_income_account_id into v_income
  from public.ledger_settings s where s.tenant_id = v_tenant;
  return query
  with moved as (
    select e.id, e.number, e.date, e.description, e.source_type, e.source_id,
           (e.date < p_from) as is_late,
           case when e.kind = 'reversal' then -1 else 1 end as direction
    from public.ledger_entries e
    where e.tenant_id = v_tenant
      and e.source_type in ('invoice_payment', 'bill_payment')
      and e.created_at <= p_as_of
      and (e.date between p_from and p_to
           or (p_since is not null and p_late_until is not null and e.date < p_from
               and e.date <= p_late_until and e.created_at > p_since))
  )
  select m.id, m.number, m.date, m.description, m.is_late, m.direction, 'invoice'::text,
         a.invoice_id, a.amount,
         jsonb_build_array(jsonb_build_object(
           'account_id', v_income,
           'tax_code_id', app.ledger_system_tax_code(
             v_tenant, case when i.tax_rate > 0 then 'gst_on_income' else 'gst_free_income' end),
           'net', i.subtotal, 'tax', i.tax_total))
         || coalesce((
           select jsonb_agg(jsonb_build_object(
             'account_id', v_income,
             'tax_code_id', app.ledger_system_tax_code(
               v_tenant, case when i.tax_rate > 0 then 'gst_on_income' else 'gst_free_income' end),
             'net', -c.subtotal, 'tax', -c.tax_total) order by c.date, c.number)
           from public.invoice_credit_notes c
           where c.tenant_id = v_tenant and c.invoice_id = i.id and c.voided_at is null), '[]'::jsonb)
  from moved m
  join public.invoice_payment_allocations a on a.tenant_id = v_tenant and a.payment_id = m.source_id
  join public.invoices i on i.tenant_id = v_tenant and i.id = a.invoice_id
  where m.source_type = 'invoice_payment'
  union all
  select m.id, m.number, m.date, m.description, m.is_late, m.direction, 'bill'::text,
         a.bill_id, a.amount,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'account_id', l.account_id, 'tax_code_id', l.tax_code_id,
             'net', -l.amount, 'tax', -l.tax_amount) order by l.position)
           from public.ledger_bill_lines l
           where l.tenant_id = v_tenant and l.bill_id = a.bill_id), '[]'::jsonb)
         || coalesce((
           select jsonb_agg(jsonb_build_object(
             'account_id', c.account_id, 'tax_code_id', c.tax_code_id,
             'net', c.subtotal, 'tax', c.tax_total) order by c.date, c.created_at)
           from public.ledger_bill_credits c
           where c.tenant_id = v_tenant and c.bill_id = a.bill_id and c.voided_at is null), '[]'::jsonb)
  from moved m
  join public.ledger_bill_payment_allocations a on a.tenant_id = v_tenant and a.payment_id = m.source_id
  where m.source_type = 'bill_payment';
end;
$$;
revoke all on function app.bas_cash_settlements(date, date, date, timestamptz, timestamptz) from public;
grant execute on function app.bas_cash_settlements(date, date, date, timestamptz, timestamptz)
  to authenticated;

--> statement-breakpoint

-- Records a statement as lodged with the ATO (ADR-095). Keeps every label as lodged, locks the
-- books to the period's last day so its figures cannot move, and (when asked) posts the
-- settlement: GST and anything else owed moved to the ATO account, cents dropped from the
-- labels written to BAS rounding. PAYG withheld settles in an entry of its own, hidden like pay.
-- Amounts: *_exact in cents as the ledger holds them; *_whole and p_net in whole dollars as
-- lodged; p_instalment is 5A − 5B and p_other the other taxes and credits, net.
create function app.bas_lodge(
  p_return uuid, p_lodged_on date, p_reference text, p_document_id text, p_due date,
  p_labels jsonb,
  p_gst_sales numeric, p_gst_purchases numeric, p_gst_whole numeric,
  p_payg_exact numeric, p_payg_whole numeric, p_instalment numeric, p_other numeric,
  p_net numeric, p_settle boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_return public.bas_returns;
  v_gst_exact numeric;
  v_lines jsonb;
  v_debits numeric;
  v_credits numeric;
  v_diff numeric;
  v_ato uuid;
  v_rounding uuid;
  v_label text;
  v_entry uuid;
  v_payg_entry uuid;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.feature_enabled(v_tenant, 'books') or not app.has_permission(v_tenant, 'books.tax') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_return from public.bas_returns r
  where r.tenant_id = v_tenant and r.id = p_return for update;
  if not found then
    raise exception 'That statement was not found' using errcode = 'P0002';
  end if;
  if v_return.status <> 'draft' or v_return.voided_at is not null then
    raise exception 'This statement has already been lodged' using errcode = 'MB002';
  end if;
  if exists (select 1 from public.bas_returns r
             where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
               and r.period_start <= v_return.period_end and r.period_end >= v_return.period_start) then
    raise exception 'A statement covering part of this period is already lodged' using errcode = 'MB002';
  end if;
  if exists (select 1 from public.bas_returns r
             where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
               and r.period_start > v_return.period_end) then
    raise exception 'A later statement is already lodged; lodge statements in order' using errcode = 'MB002';
  end if;
  if p_lodged_on is null or p_lodged_on > app.ledger_today(v_tenant)
     or p_lodged_on < v_return.period_start then
    raise exception 'Give the day it was lodged: not before the period began, and not in the future'
      using errcode = 'MB002';
  end if;
  if jsonb_typeof(p_labels) is distinct from 'object' then
    raise exception 'The statement''s labels are missing' using errcode = 'MB002';
  end if;
  if p_gst_sales <> round(p_gst_sales, 2) or p_gst_purchases <> round(p_gst_purchases, 2)
     or p_payg_exact <> round(p_payg_exact, 2) or p_gst_sales < 0 or p_gst_purchases < 0
     or p_payg_exact < 0 then
    raise exception 'Amounts are in whole cents' using errcode = 'MB002';
  end if;
  if p_gst_whole <> trunc(p_gst_whole) or p_payg_whole <> trunc(p_payg_whole)
     or p_instalment <> trunc(p_instalment) or p_other <> trunc(p_other) or p_net <> trunc(p_net) then
    raise exception 'Statement labels are whole dollars' using errcode = 'MB002';
  end if;
  if p_gst_whole + p_payg_whole + p_instalment + p_other <> p_net then
    raise exception 'The statement does not add up to label 9' using errcode = 'MB002';
  end if;
  v_gst_exact := p_gst_sales - p_gst_purchases;
  -- Dropping the cents from each label moves the total by less than a dollar a label.
  if abs(v_gst_exact - p_gst_whole) >= 2 or abs(p_payg_exact - p_payg_whole) >= 4 then
    raise exception 'The statement''s GST or PAYG does not match its labels' using errcode = 'MB002';
  end if;
  v_label := 'BAS ' || to_char(v_return.period_start, 'DD Mon YYYY') || ' – '
             || to_char(v_return.period_end, 'DD Mon YYYY');

  if coalesce(p_settle, false) then
    v_ato := app.ledger_ensure_account(v_tenant, 'ato_clearing', 'ATO integrated client account',
                                       'liability', 'current_liability',
                                       array['840', '841', '842', '843', '844', '845', '8400']);
    v_rounding := app.ledger_ensure_account(v_tenant, 'bas_rounding', 'BAS rounding', 'expense',
                                            'other_expense', array['498', '499', '497', '496', '4980']);
    -- GST, instalments and other taxes.
    v_lines := '[]'::jsonb;
    if v_gst_exact <> 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', app.ledger_system_account(v_tenant, 'gst'),
        'debit', greatest(v_gst_exact, 0), 'credit', greatest(-v_gst_exact, 0),
        'description', 'GST on sales less GST on purchases'));
    end if;
    if p_instalment <> 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', app.ledger_ensure_account(v_tenant, 'payg_instalments', 'PAYG instalments',
                                                'asset', 'current_asset',
                                                array['625', '626', '627', '628', '629', '6250']),
        'debit', greatest(p_instalment, 0), 'credit', greatest(-p_instalment, 0),
        'description', 'PAYG income tax instalment'));
    end if;
    if p_other <> 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', app.ledger_system_account(v_tenant, 'suspense'),
        'debit', greatest(p_other, 0), 'credit', greatest(-p_other, 0),
        'description', 'Other taxes and credits on the statement: move to their accounts'));
    end if;
    if p_gst_whole + p_instalment + p_other <> 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_ato,
        'debit', greatest(-(p_gst_whole + p_instalment + p_other), 0),
        'credit', greatest(p_gst_whole + p_instalment + p_other, 0),
        'description', 'Owed to (or by) the ATO'));
    end if;
    select coalesce(sum((l ->> 'debit')::numeric), 0), coalesce(sum((l ->> 'credit')::numeric), 0)
    into v_debits, v_credits from jsonb_array_elements(v_lines) l;
    v_diff := v_debits - v_credits;
    if v_diff <> 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_rounding, 'debit', greatest(-v_diff, 0), 'credit', greatest(v_diff, 0),
        'description', 'Cents left off the statement'));
    end if;
    v_lines := (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                where (l ->> 'debit')::numeric > 0 or (l ->> 'credit')::numeric > 0);
    if jsonb_array_length(v_lines) >= 2 then
      v_entry := app.ledger_insert_entry(
        v_tenant, v_actor, v_return.period_end, 'bas_settlement', v_label,
        nullif(btrim(coalesce(p_reference, '')), ''), 'Australian Taxation Office', false,
        'bas_return', p_return, 'lodged', false, null, v_lines, true);
    end if;

    -- PAYG withheld, in an entry hidden like the pay it came from.
    if p_payg_exact > 0 or p_payg_whole > 0 then
      v_lines := jsonb_build_array(
        jsonb_build_object('account_id', app.ledger_system_account(v_tenant, 'payg_withholding'),
                           'debit', p_payg_exact, 'description', 'PAYG withheld (W5)'),
        jsonb_build_object('account_id', v_ato, 'credit', p_payg_whole,
                           'description', 'PAYG withheld owed to the ATO'));
      if p_payg_exact <> p_payg_whole then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'account_id', v_rounding,
          'debit', greatest(p_payg_whole - p_payg_exact, 0),
          'credit', greatest(p_payg_exact - p_payg_whole, 0),
          'description', 'Cents left off the statement'));
      end if;
      v_lines := (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                  where coalesce((l ->> 'debit')::numeric, 0) > 0
                     or coalesce((l ->> 'credit')::numeric, 0) > 0);
      if jsonb_array_length(v_lines) >= 2 then
        v_payg_entry := app.ledger_insert_entry(
          v_tenant, v_actor, v_return.period_end, 'bas_settlement', v_label || ': PAYG withheld',
          nullif(btrim(coalesce(p_reference, '')), ''), 'Australian Taxation Office', false,
          'bas_return', p_return, 'lodged_payg', true, null, v_lines, true);
      end if;
    end if;
  end if;

  update public.ledger_settings
  set lock_date = greatest(coalesce(lock_date, v_return.period_end), v_return.period_end),
      updated_by = v_actor
  where tenant_id = v_tenant;

  update public.bas_returns
  set status = 'lodged', labels = p_labels, gst_on_sales = p_gst_sales,
      gst_on_purchases = p_gst_purchases, payg_withheld = p_payg_exact, net_payable = p_net,
      currency = (select t.default_currency from public.tenants t where t.id = v_tenant),
      due_date = p_due, lodged_on = p_lodged_on, lodged_at = now(), lodged_by = v_actor,
      ato_reference = nullif(btrim(coalesce(p_reference, '')), ''),
      ato_document_id = nullif(btrim(coalesce(p_document_id, '')), ''),
      settlement_entry_id = v_entry, updated_by = v_actor
  where tenant_id = v_tenant and id = p_return;
  return coalesce(v_entry, v_payg_entry);
end;
$$;
revoke all on function app.bas_lodge(uuid, date, text, text, date, jsonb, numeric, numeric,
  numeric, numeric, numeric, numeric, numeric, numeric, boolean) from public;
grant execute on function app.bas_lodge(uuid, date, text, text, date, jsonb, numeric, numeric,
  numeric, numeric, numeric, numeric, numeric, numeric, boolean) to authenticated;

-- A lodgement recorded by mistake: the record is kept, marked void, and its settlement reversed
-- on the first open day. The lock date stays where it is.
create function app.bas_void(p_return uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
  v_return public.bas_returns;
  v_entry record;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.feature_enabled(v_tenant, 'books') or not app.has_permission(v_tenant, 'books.tax') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_return from public.bas_returns r
  where r.tenant_id = v_tenant and r.id = p_return for update;
  if not found then
    raise exception 'That statement was not found' using errcode = 'P0002';
  end if;
  if v_return.status <> 'lodged' or v_return.voided_at is not null then
    raise exception 'Only a lodged statement can be voided' using errcode = 'MB002';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Say why this lodgement is being voided' using errcode = 'MB002';
  end if;
  for v_entry in
    select e.id, e.source_event from public.ledger_entries e
    where e.tenant_id = v_tenant and e.source_type = 'bas_return' and e.source_id = p_return
      and e.kind = 'bas_settlement' and e.reversed_by_entry_id is null
  loop
    perform app.ledger_reverse_internal(
      v_tenant, v_actor, v_entry.id, 'Lodgement voided: ' || left(btrim(p_reason), 200),
      case when v_entry.source_event = 'lodged_payg' then 'voided_payg' else 'voided' end, false);
  end loop;
  update public.bas_returns
  set voided_at = now(), voided_by = v_actor, void_reason = left(btrim(p_reason), 300),
      updated_by = v_actor
  where tenant_id = v_tenant and id = p_return;
end;
$$;
revoke all on function app.bas_void(uuid, text) from public;
grant execute on function app.bas_void(uuid, text) to authenticated;

--> statement-breakpoint

alter table "bas_settings" enable row level security;
alter table "bas_returns" enable row level security;

create policy bas_settings_read on "bas_settings" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.view'))
  );
create policy bas_settings_insert on "bas_settings" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
  );
create policy bas_settings_update on "bas_settings" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
  );

create policy bas_returns_read on "bas_returns" for select to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.view'))
  );
-- Sessions only ever write drafts; lodging and voiding go through the functions above.
create policy bas_returns_insert on "bas_returns" for insert to authenticated
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
    and status = 'draft' and lodged_at is null and voided_at is null and labels is null
    and settlement_entry_id is null
  );
create policy bas_returns_update on "bas_returns" for update to authenticated
  using (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
    and status = 'draft' and voided_at is null
  )
  with check (
    tenant_id = (select app.active_tenant_id()) and tenant_id in (select app.tenant_ids())
    and (select app.has_permission((select app.active_tenant_id()), 'books.tax'))
    and status = 'draft' and voided_at is null
  );

-- Owned by one feature: hidden entirely while it is switched off (ADR-038).
create policy feature_switch on "bas_settings" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'books')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'books')));
create policy feature_switch on "bas_returns" as restrictive for all to authenticated
  using ((select app.feature_enabled((select app.active_tenant_id()), 'books')))
  with check ((select app.feature_enabled((select app.active_tenant_id()), 'books')));

grant select, insert, update on "bas_settings" to authenticated;
grant select on "bas_returns" to authenticated;
grant insert (tenant_id, period_start, period_end, frequency, basis, reporting_method, manual,
              notes, created_by, updated_by) on "bas_returns" to authenticated;
grant update (manual, notes, basis, reporting_method, frequency, updated_by)
  on "bas_returns" to authenticated;

--> statement-breakpoint

-- Preparing and lodging the BAS is the accountant's or tax agent's job (ADR-095): existing Admin
-- roles get it, and so does any role already trusted with journals and pay in the books.
insert into public.role_permissions (tenant_id, role_id, permission, scope)
select r.tenant_id, r.id, 'books.tax', null
from public.roles r
where r.key = 'owner'
   or (exists (select 1 from public.role_permissions p
               where p.role_id = r.id and p.permission = 'books.journal')
       and exists (select 1 from public.role_permissions p
                   where p.role_id = r.id and p.permission = 'books.view_payroll'))
on conflict (role_id, permission) do nothing;
