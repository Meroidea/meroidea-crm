import { expect, test } from '@playwright/test';

import { zonedToday } from '@/lib/dates';

import { PLATFORM_OWNER_STATE } from './support/accounts';
import { addPerson, giveDateOfBirth, onboardBusiness } from './support/flows';

/**
 * Someone who turns `age` this year on 1 January, so they are that age whatever today is. The year
 * is the business's: Sydney reaches 1 January eleven hours before UTC does.
 */
const bornFor = (age: number) =>
  `${Number(zonedToday('Australia/Sydney').slice(0, 4)) - age}-01-01`;

test('the platform owner sets a minimum age, and someone younger cannot get in', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}-age`;
  const { company } = await onboardBusiness(page, context, stamp);

  const consoleContext = await browser.newContext({ storageState: PLATFORM_OWNER_STATE });
  const consolePage = await consoleContext.newPage();
  await consolePage.goto('/platform');
  await expect(consolePage).toHaveURL(/\/platform$/, { timeout: 30_000 });
  await consolePage.getByRole('link', { name: company }).click();
  await consolePage.waitForLoadState('networkidle');
  const minimum = consolePage.getByLabel('Minimum age');
  await expect(minimum).toHaveValue('16');
  const form = consolePage.locator('form').filter({ has: minimum });

  // Sixteen is the floor for every business.
  await minimum.fill('15');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(consolePage.getByRole('alert').filter({ hasText: '16' })).toBeVisible();
  await minimum.fill('18');
  await form.getByRole('button', { name: 'Save' }).click();
  const saved = consolePage.getByRole('status').filter({ hasText: 'Minimum age saved' });
  await expect(saved).toBeVisible();
  await saved.getByRole('button', { name: 'Close this notice' }).click();
  await expect(saved).toHaveCount(0);

  // A 17-year-old follows their link, says so, and stops there however they try to get in.
  const link = await addPerson(page, 'Sam Seventeen', `sam-${stamp}@example.com`, 'Staff');
  const samContext = await browser.newContext();
  const sam = await samContext.newPage();
  const url = new URL(link);
  await sam.goto(url.pathname + url.search);
  await expect(sam).toHaveURL(/\/set-password$/, { timeout: 30_000 });
  await sam.waitForLoadState('networkidle');
  await sam.getByLabel('New password').fill('sam-seventeen-password-1');
  await sam.getByLabel('Type it again').fill('sam-seventeen-password-1');
  await sam.getByRole('button', { name: 'Save password' }).click();
  await giveDateOfBirth(sam, bornFor(17));
  const refused = sam.getByRole('heading', { name: 'You can’t use this workspace yet' });
  await expect(refused).toBeVisible({ timeout: 30_000 });
  await sam.goto('/contacts');
  await expect(refused).toBeVisible();
  await expect(sam.getByLabel('Date of birth')).toHaveCount(0);

  // The owner sees who was refused and, after a typing mistake, has them asked again.
  await consolePage.reload();
  const listed = consolePage.getByRole('listitem').filter({ hasText: 'Sam Seventeen' });
  await expect(listed).toBeVisible();
  await listed.getByRole('button', { name: 'Ask for it again' }).click();
  await expect(listed).toHaveCount(0);
  await sam.goto('/dashboard');
  await giveDateOfBirth(sam, bornFor(18));
  await expect(sam).toHaveURL(/\/dashboard$/, { timeout: 30_000 });

  await samContext.close();
  await consoleContext.close();
});
