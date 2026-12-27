import { expect, test, type Page } from '@playwright/test';

import { onboardBusiness, switchOnFeature } from './support/flows';

async function expectNoSidewaysScroll(page: Page, what: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow, `${what} scrolls sideways`).toBe(false);
}

// Daily sales and webhooks (ADR-117): a restaurant types in a day's takings and makes a key for
// its point of sale, which is shown once.
test('a business records a day of sales and makes a point-of-sale key', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'restaurant');
  await switchOnFeature(browser, company, /^Webhooks/);

  await page.goto('/sales');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: 'Daily sales' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'Daily sales');
  await page.getByRole('button', { name: 'Add a day' }).click();
  await page.getByLabel('Gross takings').fill('1234.50');
  await page.getByLabel('Tax included').fill('112.23');
  await page.getByLabel('Card').fill('1000');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('1,234.50').first()).toBeVisible({ timeout: 30_000 });

  await page.goto('/settings/webhooks');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'Settings › Webhooks');
  await page.getByRole('button', { name: 'New key' }).click();
  await page.getByLabel('Name').fill('Front counter till');
  await page.getByRole('button', { name: 'Make the key' }).click();
  await expect(page.getByRole('heading', { name: 'Your new key' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByLabel('Secret')).toHaveValue(/^mwk_[A-Za-z0-9_-]{43}$/);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Front counter till')).toBeVisible();
  // Shown once: after closing, only its prefix is on the page.
  await expect(page.getByLabel('Secret')).toHaveCount(0);
});

// The calendar link, the duplicates tool and the mailbox form (ADR-117).
test('a person gets a calendar link and finds the duplicates and mailbox screens', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'consultancy');
  await switchOnFeature(browser, company, /^Email/);

  await page.goto('/my-day');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Show in my calendar app' }).click();
  await page.getByRole('button', { name: 'Make my calendar address' }).click();
  const address = page.getByLabel('Calendar address');
  await expect(address).toHaveValue(/\/api\/calendar\/[\w-]{43}\.ics$/, { timeout: 30_000 });
  const feed = await page.request.get(new URL(await address.inputValue()).pathname);
  expect(feed.status()).toBe(200);
  expect(feed.headers()['content-type']).toContain('text/calendar');
  expect(await feed.text()).toContain('BEGIN:VCALENDAR');
  await page.keyboard.press('Escape');

  await page.goto('/contacts/duplicates');
  await page.waitForLoadState('networkidle');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Find and merge duplicates' }),
  ).toBeVisible();
  await expectNoSidewaysScroll(page, 'Find and merge duplicates');

  await page.goto('/settings/channels?area=email');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Your own mailbox')).toBeVisible();
  await expect(page.getByLabel('Incoming server (IMAP)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect mailbox' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'Connected accounts › Email inbox');
  // A server on a private network is refused before anything is tried.
  await page.getByLabel('Email address').fill(`desk-${stamp}@example.com`);
  await page.getByLabel('Incoming server (IMAP)').fill('10.0.0.5');
  await page.getByLabel('Outgoing server (SMTP)').fill('smtp.example.com');
  await page.getByLabel('App password').fill('not-a-real-password');
  await page.getByRole('button', { name: 'Connect mailbox' }).click();
  await expect(page.getByText('Enter the server name, such as imap.example.com')).toBeVisible();
});
