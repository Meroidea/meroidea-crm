import { expect, test } from '@playwright/test';
import postgres from 'postgres';

import { PLATFORM_OWNER_STATE } from './support/accounts';
import { onboardBusiness } from './support/flows';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

test('a new customer message appears in the open conversation without reloading', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  // Its own prefix: another file's test can start in the same millisecond.
  const stamp = `live-${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'retail');

  const consoleContext = await browser.newContext({ storageState: PLATFORM_OWNER_STATE });
  const consolePage = await consoleContext.newPage();
  await consolePage.goto('/platform');
  await expect(consolePage).toHaveURL(/\/platform$/, { timeout: 30_000 });
  await consolePage.getByRole('link', { name: company }).click();
  await consolePage.waitForLoadState('networkidle');
  await consolePage.getByRole('checkbox', { name: /^Social inbox/ }).check();
  const saved = consolePage.waitForResponse(
    (response) => response.request().method() === 'POST' && response.ok(),
    { timeout: 30_000 },
  );
  await consolePage.getByRole('button', { name: 'Save features' }).click();
  await saved;
  await consoleContext.close();

  // A connected account and a conversation, as the webhook would have stored them; no Meta app
  // exists in tests, so they are written straight to the database.
  const sql = postgres(DATABASE_URL, { max: 1 });
  try {
    const [tenant] = await sql`select id from tenants where name = ${company}`;
    const tenantId = tenant!.id as string;
    const [account] = await sql`
      insert into social_accounts (tenant_id, platform, external_id, name)
      values (${tenantId}, 'facebook', ${`page-${stamp}`}, 'Corner Store') returning id`;
    const [conversation] = await sql`
      insert into social_conversations (tenant_id, account_id, participant_id, participant_name,
        last_message_at, last_message_preview, last_inbound_at, referral)
      values (${tenantId}, ${account!.id}, ${`psid-${stamp}`}, 'Riley Realtime', now(),
        'Do you sell stamps?', now(),
        '{"kind": "ad", "title": "Winter lunch", "at": "2026-12-01T00:00:00Z"}') returning id`;
    // The notice a verified webhook leaves (ADR-128); opening the conversation answers it.
    await sql`
      insert into notifications (tenant_id, user_id, type, title, url, dedupe_key)
      select tenant_id, user_id, 'conversation_message', 'New message from Riley Realtime on Facebook',
        ${`/social/${conversation!.id}`}, ${`conversation_message:${conversation!.id}`}
      from tenant_memberships where tenant_id = ${tenantId}`;
    await sql`
      insert into social_messages (tenant_id, conversation_id, account_id, external_id, direction,
        body, sent_at)
      values (${tenantId}, ${conversation!.id}, ${account!.id}, ${`m1-${stamp}`}, 'inbound',
        'Do you sell stamps?', now())`;

    await page.goto('/notifications');
    await expect(page.getByText('New message from Riley Realtime on Facebook')).toBeVisible();
    const unread = async () =>
      (
        await sql`select count(*)::int as n from notifications
          where tenant_id = ${tenantId} and type = 'conversation_message' and read_at is null`
      )[0]!.n as number;
    expect(await unread()).toBe(1);
    await page.goto(`/social/${conversation!.id}`);
    await expect.poll(unread, { timeout: 15_000 }).toBe(0);
    await expect(page.getByRole('heading', { name: 'Riley Realtime' })).toBeVisible();
    await expect(page.getByText('Do you sell stamps?').last()).toBeVisible();
    // The reply window counts down live (ADR-067).
    await expect(page.getByRole('timer').first()).toContainText('Reply window');
    // The private Realtime channel is joined (Realtime Authorization with the person's session).
    await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });

    await sql`
      insert into social_messages (tenant_id, conversation_id, account_id, external_id, direction,
        body, sent_at)
      values (${tenantId}, ${conversation!.id}, ${account!.id}, ${`m2-${stamp}`}, 'inbound',
        'And envelopes?', now())`;
    // Well inside the 30-second fallback refresh: this arrives over the WebSocket.
    await expect(
      page.getByRole('list', { name: 'Messages' }).getByText('And envelopes?'),
    ).toBeVisible({
      timeout: 8_000,
    });

    // A reaction, and a message the customer took back (ADR-128), arrive the same way.
    await sql`
      update social_messages set reactions = '[{"by": "customer", "emoji": "👍"}]'
      where external_id = ${`m1-${stamp}`}`;
    await expect(page.getByRole('list', { name: 'Reactions' })).toContainText('👍', {
      timeout: 8_000,
    });
    await sql`
      update social_messages set body = null, unsent_at = now()
      where external_id = ${`m2-${stamp}`}`;
    await expect(page.getByText('The customer unsent this message')).toBeVisible({
      timeout: 8_000,
    });

    // Where the customer came from is in the details panel.
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(page.getByText('an ad: “Winter lunch”').last()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow, 'the conversation scrolls sideways').toBe(false);
  } finally {
    await sql.end();
  }
});
