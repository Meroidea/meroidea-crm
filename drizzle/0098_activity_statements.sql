ALTER TABLE "bas_returns" ADD COLUMN "form" text DEFAULT 'bas' NOT NULL;--> statement-breakpoint
ALTER TABLE "bas_returns" ADD COLUMN "withholding_from" date;--> statement-breakpoint
ALTER TABLE "bas_returns" ADD COLUMN "includes_instalments" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "bas_returns" ADD COLUMN "includes_fbt" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "bas_settings" ADD COLUMN "payg_withholding_frequency" text;--> statement-breakpoint
ALTER TABLE "bas_settings" ADD COLUMN "payg_instalment_frequency" text DEFAULT 'quarterly' NOT NULL;--> statement-breakpoint
-- Instalment activity statements and PAYG withholding on its own cycle (ADR-101). See
-- docs/database.md.
alter table "bas_settings" add constraint bas_settings_withholding_frequency_known
  check (payg_withholding_frequency is null
         or payg_withholding_frequency in ('monthly', 'quarterly'));
alter table "bas_settings" add constraint bas_settings_instalment_frequency_known
  check (payg_instalment_frequency in ('monthly', 'quarterly'));
alter table "bas_returns" add constraint bas_returns_form_known check (form in ('bas', 'ias'));
-- An IAS reports no GST; it carries withholding, instalments or both.
alter table "bas_returns" add constraint bas_returns_withholding_inside
  check (withholding_from is null
         or (withholding_from >= period_start and withholding_from <= period_end));

-- Statements made before this change reported withholding for their whole period. Lodged rows are
-- otherwise unchangeable, so the guard steps aside for this one backfill.
alter table "bas_returns" disable trigger bas_returns_guard;
update "bas_returns" set withholding_from = period_start;
alter table "bas_returns" enable trigger bas_returns_guard;

grant insert (form, withholding_from, includes_instalments, includes_fbt) on "bas_returns"
  to authenticated;
grant update (form, withholding_from, includes_instalments, includes_fbt) on "bas_returns"
  to authenticated;

--> statement-breakpoint

create or replace function app.bas_lodge(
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
  -- Each obligation is reported once (ADR-101): GST periods of lodged BASs never overlap, nor do
  -- the withholding months of any two statements. An IAS beside a quarterly BAS is not an overlap.
  if v_return.form = 'bas' and exists (
       select 1 from public.bas_returns r
       where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
         and r.form = 'bas'
         and r.period_start <= v_return.period_end and r.period_end >= v_return.period_start) then
    raise exception 'A statement covering part of this period is already lodged' using errcode = 'MB002';
  end if;
  if v_return.withholding_from is not null and exists (
       select 1 from public.bas_returns r
       where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
         and r.withholding_from is not null
         and r.withholding_from <= v_return.period_end
         and r.period_end >= v_return.withholding_from) then
    raise exception 'Withholding for part of this period is already on a lodged statement'
      using errcode = 'MB002';
  end if;
  if v_return.form = 'ias' and v_return.withholding_from is null and exists (
       select 1 from public.bas_returns r
       where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
         and r.period_start = v_return.period_start and r.period_end = v_return.period_end) then
    raise exception 'This statement is already lodged' using errcode = 'MB002';
  end if;
  -- GST statements go in order, so late entries always land on the next one.
  if v_return.form = 'bas' and exists (
       select 1 from public.bas_returns r
       where r.tenant_id = v_tenant and r.status = 'lodged' and r.voided_at is null
         and r.form = 'bas' and r.period_start > v_return.period_end) then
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
  v_label := upper(v_return.form) || ' ' || to_char(v_return.period_start, 'DD Mon YYYY') || ' – '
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

  -- A BAS locks its GST period. An IAS reports no GST, so it leaves the books open for the BAS
  -- that will report that period's GST.
  if v_return.form = 'bas' then
    update public.ledger_settings
    set lock_date = greatest(coalesce(lock_date, v_return.period_end), v_return.period_end),
        updated_by = v_actor
    where tenant_id = v_tenant;
  end if;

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
