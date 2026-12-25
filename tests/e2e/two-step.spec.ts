import { expect, test } from '@playwright/test';

import { totp } from '../support/totp';
import { addPerson, onboardBusiness, setUpTwoStep, signIn, signInAs } from './support/flows';

test('someone turns on two-step sign-in, needs their phone from then on, and an admin can reset it', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(150_000);
  const stamp = `twostep-${Date.now()}`;
  await onboardBusiness(page, context, stamp);
  const email = `staff-${stamp}@example.com`;
  const link = await addPerson(page, 'Sam Second', email, 'Staff');
  const password = 'kettle-moss-tram-9';
  const staff = await signInAs(browser, link, password);

  await staff.page.goto('/settings/profile');
  const secret = await setUpTwoStep(staff.page);
  await expect(staff.page.getByText('Device 1')).toBeVisible({ timeout: 15_000 });
  const width = await staff.page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(staff.page.viewportSize()!.width);

  // Somewhere new, the password alone opens nothing.
  const fresh = await browser.newContext();
  const door = await fresh.newPage();
  await signIn(door, email, password);
  await expect(door).toHaveURL(/\/two-step$/, { timeout: 30_000 });
  for (const path of ['/dashboard', '/settings/profile', '/set-password']) {
    await door.goto(path);
    await expect(door).toHaveURL(/\/two-step/);
  }
  await door.goto('/two-step');
  await door.waitForLoadState('networkidle');
  await door.getByLabel('6-digit code').fill('000000');
  await expect(door.getByRole('alert').first()).toContainText('not right');
  // The next code along: an app's code works once.
  await door.getByLabel('6-digit code').fill(totp(secret, Date.now() + 30_000));
  await expect(door).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
  // Asked once: the session keeps it.
  await door.goto('/settings/profile');
  await expect(door.getByText('Device 1')).toBeVisible();

  // The phone is lost: the admin resets it, and the password is enough again.
  await page.goto('/settings/team');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Reset two-step sign-in for Sam Second' }).click();
  await expect(
    page.getByRole('button', { name: 'Reset two-step sign-in for Sam Second' }),
  ).toHaveCount(0, { timeout: 15_000 });
  await door.context().clearCookies();
  await signIn(door, email, password);
  await expect(door).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
  await fresh.close();
  await staff.context.close();
});

test('a script slipped into a page is refused by the browser', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  const ran = await page.evaluate(() => {
    const holder = document.createElement('div');
    holder.innerHTML = '<img src="x" onerror="window.slippedIn = true">';
    document.body.append(holder);
    return new Promise((done) => setTimeout(() => done('slippedIn' in window), 500));
  });
  expect(ran).toBe(false);
});

test('an address that does not exist still shows a working page', async ({ page }) => {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) refused.push(message.text());
  });
  const response = await page.goto('/staff/no/such/page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This page could not be found' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(refused).toEqual([]);
});

test('going from the home page to sign-in picks up the stricter script rule', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page
    .getByRole('link', { name: /sign in/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/login/);
  // Only a page loaded for this visit has numbered scripts.
  await expect(page.locator('script[nonce]').first()).toBeAttached({ timeout: 15_000 });
  await expect(page.getByLabel('Email')).toBeVisible();
});
