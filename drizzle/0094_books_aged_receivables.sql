-- Aged receivables for the books (ADR-096). Invoices are readable only with invoices.manage, but
-- whoever keeps or reviews the books (books.view) needs what customers owe on a day. This returns
-- only what ageing needs, worked out as at that day: invoices issued by then, less payments and
-- credit notes dated by then that are still live. Draft and void invoices are left out.
create function app.books_aged_receivables(p_as_at date) returns table (
  invoice_id uuid, number integer, customer_name text, issue_date date, due_date date,
  total numeric, settled numeric, balance numeric
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid;
  v_actor uuid;
begin
  select c.tenant, c.actor into v_tenant, v_actor from app.ledger_caller() c;
  if not app.feature_enabled(v_tenant, 'books') or not app.has_permission(v_tenant, 'books.view') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not app.feature_enabled(v_tenant, 'invoices') then
    return;
  end if;
  return query
  with settled as (
    select i.id,
           coalesce((select sum(a.amount)
                     from public.invoice_payment_allocations a
                     join public.invoice_payments p
                       on p.tenant_id = a.tenant_id and p.id = a.payment_id
                     where a.tenant_id = v_tenant and a.invoice_id = i.id
                       and p.voided_at is null and p.date <= p_as_at), 0)
           + coalesce((select sum(c.total)
                       from public.invoice_credit_notes c
                       where c.tenant_id = v_tenant and c.invoice_id = i.id
                         and c.voided_at is null and c.date <= p_as_at), 0) as amount
    from public.invoices i
    where i.tenant_id = v_tenant and i.status in ('sent', 'paid') and i.issue_date <= p_as_at
  )
  select i.id, i.number, i.customer_name, i.issue_date, i.due_date, i.total, s.amount,
         i.total - s.amount
  from public.invoices i
  join settled s on s.id = i.id
  where i.tenant_id = v_tenant and i.total - s.amount <> 0
  order by i.due_date, i.number;
end;
$$;
revoke all on function app.books_aged_receivables(date) from public;
grant execute on function app.books_aged_receivables(date) to authenticated;
