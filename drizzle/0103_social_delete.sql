-- Custom SQL migration file, put your code below! --
-- Deleting a social conversation, or everything from a disconnected account, for good (ADR-108).
-- It makes the privacy policy's and the data deletion page's promises real: a customer can ask a
-- business to erase their messages, and a business can erase what a platform account brought in
-- (Meta Platform Terms 3.d, TikTok Developer Terms). Email threads keep their own Bin (ADR-093).

-- One conversation's rows, and the stored files it named, for the application to remove from
-- storage after the commit. Not callable by sessions: the two functions below call it.
create or replace function app.social_delete_conversation_rows(p_tenant uuid, p_conversation uuid)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  paths text[];
begin
  if not exists (
    select 1 from public.social_conversations c
    join public.social_accounts a on a.tenant_id = c.tenant_id and a.id = c.account_id
    where c.tenant_id = p_tenant and c.id = p_conversation and a.platform <> 'email'
  ) then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(distinct path), '{}') into paths from (
    select f ->> 'storagePath' as path
    from public.social_messages m
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) f
    where m.tenant_id = p_tenant and m.conversation_id = p_conversation
    union all
    select c.participant_avatar_path from public.social_conversations c
    where c.tenant_id = p_tenant and c.id = p_conversation
  ) found
  where path is not null;
  -- A ticket or a tracked help link made from the conversation stays, without it.
  update public.tickets set conversation_id = null
  where tenant_id = p_tenant and conversation_id = p_conversation;
  update public.kb_article_links set conversation_id = null
  where tenant_id = p_tenant and conversation_id = p_conversation;
  -- A website visitor's name and address go with their chat.
  delete from public.livechat_visitors
  where tenant_id = p_tenant and conversation_id = p_conversation;
  delete from public.social_messages where tenant_id = p_tenant and conversation_id = p_conversation;
  delete from public.social_conversations where tenant_id = p_tenant and id = p_conversation;
  return query select unnest(paths);
end;
$$;
--> statement-breakpoint
revoke execute on function app.social_delete_conversation_rows(uuid, uuid) from public, authenticated;
--> statement-breakpoint
-- "Delete conversation" by a person: their own business and `social.manage`.
create or replace function app.social_purge_conversation(p_conversation uuid)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t uuid := app.active_tenant_id();
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'social.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query select app.social_delete_conversation_rows(t, p_conversation);
end;
$$;
--> statement-breakpoint
revoke execute on function app.social_purge_conversation(uuid) from public;
--> statement-breakpoint
grant execute on function app.social_purge_conversation(uuid) to authenticated;
--> statement-breakpoint
-- Everything a disconnected account brought in: its conversations and their files, its WhatsApp
-- templates, its live chat visitors, any token left, and the account itself. Only once it is
-- disconnected, so no new message can arrive halfway through. Returns the files to remove.
create or replace function app.social_purge_account(p_account uuid)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t uuid := app.active_tenant_id();
  account record;
  conversation uuid;
begin
  if t is null or t not in (select app.tenant_ids())
     or not app.has_permission(t, 'social.manage') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select a.id, a.platform, a.disconnected_at into account
  from public.social_accounts a
  where a.tenant_id = t and a.id = p_account
  for update;
  if not found or account.platform = 'email' then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  if account.disconnected_at is null then
    raise exception 'disconnect the account first' using errcode = '55000';
  end if;
  for conversation in
    select c.id from public.social_conversations c
    where c.tenant_id = t and c.account_id = p_account
  loop
    return query select app.social_delete_conversation_rows(t, conversation);
  end loop;
  delete from public.social_message_templates where tenant_id = t and account_id = p_account;
  delete from public.livechat_visitors where tenant_id = t and account_id = p_account;
  delete from public.social_account_credentials where tenant_id = t and account_id = p_account;
  delete from public.social_accounts where tenant_id = t and id = p_account;
end;
$$;
--> statement-breakpoint
revoke execute on function app.social_purge_account(uuid) from public;
--> statement-breakpoint
grant execute on function app.social_purge_account(uuid) to authenticated;
