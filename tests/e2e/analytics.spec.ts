import { randomBytes } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';
import postgres from 'postgres';

import { addOwnerSession, onboardBusiness } from './support/flows';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBeLessThanOrEqual(0);
}

test('a visit is counted without a cookie, and its enquiry says where it came from', async ({
  page,
  context,
}, testInfo) => {
  const source = `news-${Date.now()}-${testInfo.project.name}`;
  const sql = postgres(DATABASE_URL, { max: 1 });
  const counted = async () =>
    (
      await sql`select kind, is_visit, path from website_events where source = ${source} order by id`
    ).map((row) => `${row.kind}${row.is_visit ? ' (visit)' : ''} ${row.path}`);
  try {
    // Its own address: the contact form takes three messages an hour from each sender, and
    // website.spec.ts sends some too.
    const address = `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
    await page.setExtraHTTPHeaders({ 'x-real-ip': address, 'x-forwarded-for': address });
    await page.goto(`/?utm_source=${source}&utm_medium=email`);
    await expect.poll(counted).toEqual(['page_view (visit) /']);

    const form = page.locator('#contact');
    await form.scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    await form.getByLabel('Your name').fill('Jordan Lee');
    await form.getByLabel('Business name').fill('Corner Grocer');
    await form.getByLabel('Work email').fill(`${source}@example.com`);
    await form.getByLabel('Team size').selectOption('2–10');
    await form.getByLabel('How can we help?').fill('We want rosters and stock in one place.');
    await form.getByRole('button', { name: 'Send message' }).click();
    await expect(form.getByRole('status')).toContainText('Thanks, Jordan!', { timeout: 20_000 });
    await expect
      .poll(async () => (await counted()).slice().sort())
      .toEqual(['contact_seen /', 'form_started /', 'page_view (visit) /']);
    const [enquiry] = await sql`
      select channel, source from website_enquiries where email = ${`${source}@example.com`}`;
    expect(enquiry).toEqual({ channel: 'email', source });

    // Loading the page again is not another visit.
    await page.reload();
    await expect.poll(async () => (await counted()).length).toBe(4);
    expect((await counted()).filter((row) => row.includes('(visit)'))).toHaveLength(1);

    expect(await context.cookies()).toEqual([]);
    // The scroll position is the site's own, kept until the tab closes, and says nothing about who.
    const stored = await page.evaluate(() => [
      ...Object.keys(localStorage),
      ...Object.keys(sessionStorage),
    ]);
    expect(stored.filter((key) => key !== 'meroidea:scroll')).toEqual([]);
  } finally {
    await sql.end();
  }
});

test('the platform owner and a business each see their own analytics', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `analytics-${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp);

  const sql = postgres(DATABASE_URL, { max: 1 });
  try {
    await sql`
      insert into daily_sales (tenant_id, business_date, source, gross, currency, created_by)
      select t.id, (now() at time zone t.timezone)::date, 'manual', 1234.5, t.default_currency, m.user_id
      from tenants t join tenant_memberships m on m.tenant_id = t.id where t.name = ${company}`;
  } finally {
    await sql.end();
  }
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
  await expect(page.getByText('$1,234.50').filter({ visible: true }).first()).toBeVisible();
  await expectNoOverflow(page);
  await page.getByRole('link', { name: '12 months' }).click();
  await expect(page).toHaveURL(/range=12m/);
  await expect(page.getByText('$1,234.50').filter({ visible: true }).first()).toBeVisible();

  // The platform's own figures are not for a business.
  await page.goto('/platform/analytics');
  await expect(page.getByRole('heading', { name: 'Website analytics' })).toHaveCount(0);

  await context.clearCookies();
  await addOwnerSession(context);
  await page.goto('/platform/analytics');
  await expect(page.getByRole('heading', { level: 1, name: 'Website analytics' })).toBeVisible();
  await expectNoOverflow(page);
  await page.goto('/platform/analytics/businesses');
  await expect(page.getByText(company).filter({ visible: true }).first()).toBeVisible();
  await expectNoOverflow(page);
});
