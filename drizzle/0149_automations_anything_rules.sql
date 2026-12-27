-- Automations for the whole business (ADR-148). As before (0116), events are written only by these
-- security definer functions, never by a session, and hold ids, never a name.

-- A new person, added by hand or through a form. Not from an import: a file of old contacts is
-- not a thousand new enquiries.
create or replace function app.contacts_automation_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and new.import_batch_id is null then
    perform app.automation_emit(new.tenant_id, 'contact.created', 'contact', new.id,
      jsonb_build_object('sourceId', new.source_id), 'contact:' || new.id);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger contacts_automation_created after insert on "contacts"
  for each row execute function app.contacts_automation_created();
--> statement-breakpoint

create or replace function app.invoices_automation_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'paid' and old.status is distinct from new.status then
    perform app.automation_emit(new.tenant_id, 'invoice.paid', 'invoice', new.id,
      '{}'::jsonb, 'paid:' || new.id);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger invoices_automation_paid after update of status on "invoices"
  for each row execute function app.invoices_automation_paid();
--> statement-breakpoint

create or replace function app.quotes_automation_accepted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and new.status = 'accepted' and old.status is distinct from new.status then
    perform app.automation_emit(new.tenant_id, 'quote.accepted', 'quote', new.id,
      '{}'::jsonb, 'accepted:' || new.id);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger quotes_automation_accepted after update of status on "quotes"
  for each row execute function app.quotes_automation_accepted();
--> statement-breakpoint

create or replace function app.tickets_automation_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.automation_emit(new.tenant_id, 'ticket.created', 'ticket', new.id,
    jsonb_build_object('priority', new.priority), 'ticket:' || new.id);
  return null;
end;
$$;
--> statement-breakpoint
create trigger tickets_automation_created after insert on "tickets"
  for each row execute function app.tickets_automation_created();
--> statement-breakpoint

create or replace function app.reviews_automation_received() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.automation_emit(new.tenant_id, 'review.received', 'review', new.id,
    jsonb_build_object('rating', new.rating), 'review:' || new.id);
  return null;
end;
$$;
--> statement-breakpoint
create trigger reviews_automation_received after insert on "customer_reviews"
  for each row execute function app.reviews_automation_received();
--> statement-breakpoint

create or replace function app.leave_automation_requested() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then
    perform app.automation_emit(new.tenant_id, 'leave.requested', 'leave_request', new.id,
      '{}'::jsonb, 'leave:' || new.id);
  end if;
  return null;
end;
$$;
--> statement-breakpoint
create trigger leave_automation_requested after insert on "leave_requests"
  for each row execute function app.leave_automation_requested();
--> statement-breakpoint

-- What the clock finds, for one business: schedules that have come round, and records that have
-- reached a rule's number of days. Each rule gets its own events (its days may differ), once per
-- record. Days are the business's own. Records are looked at from 8am, so nobody is written to at
-- night, up to six days back (a quiet week never loses one), and never from before the rule was
-- switched on.
create or replace function app.automation_emit_due(p_tenant uuid, p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  tz text;
  local_now timestamp;
  today date;
  since date;
  back date;
  n integer;
  total integer := 0;
begin
  select t.timezone into tz from public.tenants t where t.id = p_tenant;
  if tz is null then return 0; end if;
  local_now := p_now at time zone tz;
  today := local_now::date;

  for r in
    select a.id, a.trigger, a.conditions, a.active_since,
           coalesce((a.conditions ->> 'days')::integer, 1) as days
    from public.automations a
    where a.tenant_id = p_tenant and a.is_active and a.deleted_at is null
      and a.trigger in ('schedule', 'invoice.overdue', 'quote.unanswered', 'task.overdue', 'contact.birthday')
  loop
    n := 0;
    since := (r.active_since at time zone tz)::date;
    back := greatest(since, today - 6);

    if r.trigger = 'schedule' then
      if local_now >= today + make_interval(hours => (r.conditions ->> 'hour')::integer)
         -- Switched on after today's time: it starts with the next one.
         and (today + make_interval(hours => (r.conditions ->> 'hour')::integer)) at time zone tz >= r.active_since
         and (case r.conditions ->> 'frequency'
               when 'daily' then true
               when 'weekdays' then extract(isodow from today) < 6
               when 'weekly' then extract(isodow from today) = (r.conditions ->> 'weekday')::integer
               when 'monthly' then extract(day from today) = (r.conditions ->> 'dayOfMonth')::integer
               else false
             end) then
        insert into public.automation_events (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
        values (p_tenant, 'schedule', 'automation', r.id, jsonb_build_object('automationId', r.id),
                'schedule:' || r.id || ':' || today)
        on conflict (tenant_id, dedupe_key) do nothing;
        get diagnostics n = row_count;
      end if;

    elsif extract(hour from local_now) < 8 then
      null;

    elsif r.trigger = 'invoice.overdue' then
      insert into public.automation_events (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
      select p_tenant, r.trigger, 'invoice', i.id, jsonb_build_object('automationId', r.id),
             'overdue:' || r.id || ':' || i.id || ':' || i.due_date
      from public.invoices i
      where i.tenant_id = p_tenant and i.status = 'sent'
        and i.due_date + r.days between back and today
        and app.invoice_balance(i.tenant_id, i.id) > 0
      on conflict (tenant_id, dedupe_key) do nothing;
      get diagnostics n = row_count;

    elsif r.trigger = 'quote.unanswered' then
      insert into public.automation_events (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
      select p_tenant, r.trigger, 'quote', q.id, jsonb_build_object('automationId', r.id),
             'unanswered:' || r.id || ':' || q.id
      from public.quotes q
      where q.tenant_id = p_tenant and q.deleted_at is null and q.status = 'sent'
        and q.valid_until >= today and q.sent_at is not null
        and (q.sent_at at time zone tz)::date + r.days between back and today
      on conflict (tenant_id, dedupe_key) do nothing;
      get diagnostics n = row_count;

    elsif r.trigger = 'task.overdue' then
      insert into public.automation_events (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
      select p_tenant, r.trigger, 'task', t.id, jsonb_build_object('automationId', r.id),
             'late:' || r.id || ':' || t.id || ':' || (t.due_at at time zone tz)::date
      from public.tasks t
      where t.tenant_id = p_tenant and t.deleted_at is null and t.status = 'open' and t.due_at is not null
        and (t.due_at at time zone tz)::date + r.days between back and today
      on conflict (tenant_id, dedupe_key) do nothing;
      get diagnostics n = row_count;

    elsif r.trigger = 'contact.birthday' then
      insert into public.automation_events (tenant_id, type, subject_type, subject_id, payload, dedupe_key)
      select p_tenant, r.trigger, 'contact', c.id, jsonb_build_object('automationId', r.id),
             'birthday:' || r.id || ':' || c.id || ':' || extract(year from today)
      from public.contacts c
      where c.tenant_id = p_tenant and c.deleted_at is null and c.anonymized_at is null
        and c.status <> 'do_not_contact' and c.date_of_birth is not null
        and (to_char(c.date_of_birth, 'MMDD') = to_char(today, 'MMDD')
          -- Born on 29 February: the 28th in a year without one.
          or (to_char(c.date_of_birth, 'MMDD') = '0229' and to_char(today, 'MMDD') = '0228'
              and to_char(today + 1, 'MMDD') = '0301'))
      on conflict (tenant_id, dedupe_key) do nothing;
      get diagnostics n = row_count;
    end if;
    total := total + n;
  end loop;
  return total;
end;
$$;
--> statement-breakpoint
revoke all on function app.automation_emit_due(uuid, timestamptz) from public;
--> statement-breakpoint

-- A person's answer about an email an automation prepared. The run is taken in one statement, so
-- two people approving at once can never send it twice, and only the person who took it can say
-- how it went. Sessions still cannot write runs any other way.
--   claim   waiting for an answer -> being sent by this person
--   release it could not be sent   -> waiting for an answer again
--   sent    it went                -> the run goes on with its next steps
--   decline                        -> the run ends here
create or replace function app.automation_answer(p_run uuid, p_answer text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  tenant uuid := app.active_tenant_id();
  n integer;
begin
  if me is null or tenant is null or tenant not in (select app.tenant_ids())
     or not app.has_permission(tenant, 'automations.manage') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_answer = 'claim' then
    update public.automation_runs set status = 'running', claimed_by = me, resume_at = now()
    where id = p_run and tenant_id = tenant and status = 'needs_approval';
  elsif p_answer = 'release' then
    update public.automation_runs set status = 'needs_approval', claimed_by = null, resume_at = now()
    where id = p_run and tenant_id = tenant and status = 'running' and claimed_by = me;
  elsif p_answer = 'sent' then
    update public.automation_runs
    set status = 'waiting', claimed_by = null, resume_at = now(),
        steps = steps || jsonb_build_array(jsonb_build_object(
          'actionId', pending -> 0 ->> 'id', 'type', pending -> 0 ->> 'type',
          'status', 'done', 'message', 'Email approved and sent.')),
        pending = pending - 0
    where id = p_run and tenant_id = tenant and status = 'running' and claimed_by = me;
  elsif p_answer = 'decline' then
    update public.automation_runs
    set status = case when exists (
          select 1 from jsonb_array_elements(steps) s
          where s ->> 'status' = 'done' and s ->> 'type' <> 'wait') then 'succeeded' else 'skipped' end,
        finished_at = now(), pending = '[]'::jsonb,
        steps = steps || jsonb_build_array(jsonb_build_object(
          'actionId', pending -> 0 ->> 'id', 'type', pending -> 0 ->> 'type',
          'status', 'skipped', 'message', 'Someone chose not to send it, so it stopped here.'))
    where id = p_run and tenant_id = tenant and status = 'needs_approval';
  else
    raise exception 'unknown_answer' using errcode = '22023';
  end if;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
--> statement-breakpoint
revoke all on function app.automation_answer(uuid, text) from public;
--> statement-breakpoint
grant execute on function app.automation_answer(uuid, text) to authenticated;
