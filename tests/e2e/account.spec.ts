import { expect, test } from '@playwright/test';

import { onboardBusiness } from './support/flows';

test('sign-in page shows the typed password on request and leads back home', async ({ page }) => {
  await page.goto('/');
  await page.goto('/login');
  await page.waitForLoadState('networkidle');

  const password = page.getByLabel('Password', { exact: true });
  await password.fill('my-secret-words');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');

  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('the account menu holds my details, password and sign out to the business’s own door', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company, adminEmail } = await onboardBusiness(page, context, stamp);

  await page.getByRole('button', { name: /^Account menu for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Change password' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'My details' }).click();
  await expect(page).toHaveURL(/\/settings\/profile$/);
  await page.waitForLoadState('networkidle');

  await page.getByLabel('Phone').fill('+61 400 123 456');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toContainText('Saved');
  await page.reload();
  await expect(page.getByLabel('Phone')).toHaveValue('+61 400 123 456');

  await page.getByRole('button', { name: /^Account menu for/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  // Signing out lands on the business's own sign-in page (ADR-113), which signs straight back in.
  await expect(page).toHaveURL(/\/w\/[a-z0-9-]+$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: `Sign in to ${company}` })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Work email').fill(adminEmail);
  await page.getByLabel('Password', { exact: true }).fill('harbour-cafe-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
  await expect(page.getByText(`Set up ${company}`)).toBeVisible();
});
