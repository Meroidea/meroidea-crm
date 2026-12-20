-- ADR-117: a reply sent through a business's own mailbox (SMTP) gets its Message-ID from that
-- server, not from a webhook. Sessions never write email_message_id (social_messages_email_columns),
-- so the sender records it through this function only: once, on its own outbound message in a
-- mailbox account of the active business, in the Message-ID shape. It never touches email_meta.
create or replace function app.social_record_mailbox_message_id(p_message uuid, p_message_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'social.reply') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_message_id is null or p_message_id !~ '^<[^<>[:space:]]{3,250}>$' then
    raise exception 'invalid message id' using errcode = '22023';
  end if;
  update public.social_messages m
  set email_message_id = p_message_id
  where m.tenant_id = t
    and m.id = p_message
    and m.direction = 'outbound'
    and m.email_message_id is null
    and exists (select 1 from public.email_mailboxes b
                where b.tenant_id = t and b.account_id = m.account_id);
end $$;
revoke all on function app.social_record_mailbox_message_id(uuid, text) from public;
grant execute on function app.social_record_mailbox_message_id(uuid, text) to authenticated;
