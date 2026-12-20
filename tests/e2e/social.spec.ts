import { expect, test } from '@playwright/test';

import { PLATFORM_OWNER_STATE } from './support/accounts';
import { onboardBusiness } from './support/flows';

test('an admin opens the social inbox and sees what can be connected', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'retail');

  // The inbox is a feature the platform owner switches on per business (ADR-029, ADR-064).
  await page.goto('/social');
  await expect(page.getByRole('heading', { level: 1, name: 'Social inbox' })).toHaveCount(0);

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

  await page.goto('/social');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: 'Social inbox' })).toBeVisible();
  // Communication has three areas (ADR-073, ADR-088); campaigns are shown as coming soon. The sidebar is
  // closed behind its menu button on a phone.
  if (testInfo.project.name !== 'mobile-375') {
    await expect(page.getByRole('link', { name: 'Social inbox', exact: true })).toBeVisible();
    // A not-yet-built item is a sidebar sub-button marked aria-disabled, never a dead link.
    const campaigns = page.locator('[data-sidebar="menu-sub-button"]', {
      hasText: 'Marketing campaigns',
    });
    await expect(campaigns).toHaveAttribute('aria-disabled', 'true');
    await expect(campaigns).not.toHaveAttribute('href', /.+/);
  }
  // The inbox's own settings sit in a menu on its header.
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('menuitem', { name: 'Connected accounts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('No accounts connected yet')).toBeVisible();
  // Search, and the views for one's own and snoozed conversations (ADR-067).
  await expect(page.getByRole('searchbox', { name: 'Search conversations' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mine', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Snoozed', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Connect an account' }).click();
  await expect(page).toHaveURL(/\/settings\/channels\?area=social$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Connected accounts' })).toBeVisible();
  // Without the platform's Meta and TikTok apps set up, the business is told so plainly, and
  // Meta's WhatsApp sign-up is not loaded at all (ADR-066).
  await expect(page.getByText('Not available yet', { exact: false })).toHaveCount(3);
  await expect(page.getByText('WhatsApp', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      [...document.scripts].some((script) => script.src.includes('connect.facebook.net')),
    ),
  ).toBe(false);

  // WhatsApp templates live in Settings, under Messaging (ADR-119).
  await page.goto('/settings/whatsapp-templates');
  await expect(page.getByRole('heading', { level: 1, name: 'WhatsApp templates' })).toBeVisible();
  await expect(page.getByText('Connect a WhatsApp number first')).toBeVisible();

  // Old links to the accounts page still arrive there, with no secrets on it.
  await page.goto('/settings?tab=channels');
  await expect(page).toHaveURL(/\/settings\/channels$/);
  await page.goto('/social/accounts');
  await expect(page).toHaveURL(/\/settings\/channels$/);
  await expect(page.getByText(/verify token/i)).toHaveCount(0);

  // A login callback that did not start here is refused, and nothing is connected.
  await page.goto('/api/social/oauth/meta?code=forged&state=forged');
  await expect(page).toHaveURL(/\/settings\/channels\?error=expired/);
  // A production build also renders Next.js's empty route announcer with role "alert": find ours.
  await expect(
    page.getByRole('alert').filter({ hasText: 'took too long or came from another window' }),
  ).toBeVisible();

  for (const path of ['/social', '/settings/channels', '/settings/whatsapp-templates']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow, `${path} scrolls sideways`).toBe(false);
  }
});
