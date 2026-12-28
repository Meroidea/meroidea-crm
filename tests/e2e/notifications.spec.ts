import { expect, test } from '@playwright/test';
import postgres from 'postgres';

import { onboardBusiness } from './support/flows';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

test('the bell opens notifications over the page, to open or dismiss', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const { company } = await onboardBusiness(
    page,
    context,
    `bell-${Date.now()}-${testInfo.project.name}`,
  );
  const sql = postgres(DATABASE_URL, { max: 1 });
  try {
    await sql`
      insert into notifications (tenant_id, user_id, type, title, body, url, created_at)
      select m.tenant_id, m.user_id, n.type, n.title, n.body, n.url, now() - n.age::interval
      from tenant_memberships m
      join tenants t on t.id = m.tenant_id and t.name = ${company}
      cross join (values
        ('calendar_reminder', 'Reminder: Order stock', 'At 2:30 pm', '/calendar?day=2031-05-22', '2 minutes'),
        ('task_overdue', 'Overdue: Call the plumber', null, '/my-day', '3 hours'),
        ('document_uploaded', 'A document was uploaded', null, '/documents', '1 day'),
        ('sla_at_risk', 'Ticket #12 is close to its target', null, '/helpdesk', '2 days')
      ) as n(type, title, body, url, age)
      where not m.is_support`;

    await page.goto('/documents');
    await page.waitForLoadState('networkidle');
    const bell = page.getByRole('button', { name: /^Notifications/ });
    await bell.click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    const fresh = panel.getByRole('list', { name: 'New notifications' });
    await expect(fresh.getByRole('link', { name: 'Reminder: Order stock' })).toBeVisible();
    // Over the page, not instead of it, and it fits the screen.
    await expect(page).toHaveURL(/\/documents$/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);

    // Dismissed: gone from the list, and still behind "Show earlier".
    const before = await fresh.getByRole('listitem').count();
    await panel.getByRole('button', { name: 'Dismiss: Overdue: Call the plumber' }).click();
    await expect(fresh.getByRole('listitem')).toHaveCount(before - 1);
    await expect(page).toHaveURL(/\/documents$/);
    await panel.getByRole('button', { name: 'Show earlier' }).click();
    await expect(
      panel.getByRole('list', { name: 'Earlier notifications' }).getByText('Call the plumber'),
    ).toBeVisible();

    // A swipe with a finger dismisses; a short one springs back.
    const card = fresh.getByRole('listitem').filter({ hasText: 'Ticket #12' });
    const swipe = (distance: number) =>
      card.locator('> div').evaluate((element, by) => {
        const send = (type: string, x: number) =>
          element.dispatchEvent(
            new PointerEvent(type, { bubbles: true, pointerType: 'touch', clientX: x }),
          );
        send('pointerdown', 200);
        send('pointermove', 200 - by / 2);
        send('pointermove', 200 - by);
        return new Promise<void>((done) =>
          requestAnimationFrame(() => {
            send('pointerup', 200 - by);
            done();
          }),
        );
      }, distance);
    await swipe(40);
    await page.waitForTimeout(400);
    await expect(card).toBeVisible();
    await swipe(150);
    await expect(card).toHaveCount(0);

    // Opening one goes to what it is about, and marks it read.
    await fresh.getByRole('link', { name: 'Reminder: Order stock' }).click();
    await expect(page).toHaveURL(/\/calendar\?day=2031-05-22$/, { timeout: 30_000 });
    await expect(panel).toHaveCount(0);
    const [row] = await sql`
      select count(*)::int as n from notifications n join tenants t on t.id = n.tenant_id
      where t.name = ${company} and n.read_at is null
        and n.title in ('Reminder: Order stock', 'Overdue: Call the plumber',
          'Ticket #12 is close to its target')`;
    expect(row!.n).toBe(0);

    // A new one pops up below the bell by itself, goes after three seconds, and waits there.
    const popup = page.getByRole('status', { name: 'New notifications' });
    const arrives = (title: string, url: string) => sql`
      insert into notifications (tenant_id, user_id, type, title, url)
      select m.tenant_id, m.user_id, 'conversation_message', ${title}, ${url}
      from tenant_memberships m join tenants t on t.id = m.tenant_id
      where t.name = ${company} and not m.is_support`;
    const check = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForLoadState('networkidle');
    await arrives('New email from Alex Example', '/documents');
    await page.mouse.move(5, 500);
    await check();
    await expect(popup.getByText('New email from Alex Example')).toBeVisible();
    await expect(popup.getByText('A document was uploaded')).toHaveCount(0);
    await page.waitForTimeout(1_500);
    await expect(popup.getByText('New email from Alex Example')).toBeVisible();
    await expect(popup.getByRole('link')).toHaveCount(0, { timeout: 4_000 });
    await check();
    await bell.click();
    await expect(fresh.getByRole('link', { name: 'New email from Alex Example' })).toBeVisible();
    await expect(popup.getByRole('link')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Clicked while it shows, it goes straight there.
    await arrives('New email from Sam Example', '/documents');
    await check();
    await popup.getByRole('link', { name: 'New email from Sam Example' }).click();
    await expect(page).toHaveURL(/\/documents$/, { timeout: 30_000 });

    // The address in emails opens the same panel; closing it tidies the address and gives focus back.
    await page.goto('/notifications');
    await expect(panel).toBeVisible();
    await expect(fresh.getByText('A document was uploaded')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/\/my-day$/);
  } finally {
    await sql.end();
  }
});
