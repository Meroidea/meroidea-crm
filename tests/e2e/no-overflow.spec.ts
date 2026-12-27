import { expect, type Page, test } from '@playwright/test';

import { addOwnerSession, onboardBusiness } from './support/flows';

// Every width at which a layout changes, from the smallest phone to a laptop.
const WIDTHS = [320, 360, 414, 600, 768, 900, 1024, 1280];

async function expectNoOverflow(page: Page, path: string) {
  await page.goto(path);
  await expect(page).toHaveURL((url) => url.pathname === path);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
  }
}

test('no page is wider than the screen, even with a very long email address', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  await expectNoOverflow(page, '/');
  await addOwnerSession(context);
  await expectNoOverflow(page, '/platform/new');
  await expectNoOverflow(page, '/platform/analytics');

  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp, 'consultancy');
  await page.goto('/contacts/new');
  await page.waitForLoadState('networkidle');
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const choice = (name: string) => page.getByRole('combobox', { name, exact: true });
  await choice('Selling to').selectOption({ label: 'Individual (B2C)' });
  await field('First name').fill('Alexandria');
  await field('Last name').fill('Konstantinopoulou-Featherstonehaugh');
  await field('Email').fill(`alexandria.konstantinopoulou.${stamp}@example.com`);
  await choice('Source').selectOption({ label: 'Walk-in' });
  await choice('Sub-source').selectOption({ label: 'Walk-in' });
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const contact = new URL(page.url()).pathname;

  for (const path of ['/dashboard', '/contacts', contact, '/calendar', '/settings/business']) {
    await expectNoOverflow(page, path);
  }
});
