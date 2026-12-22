import { expect, test } from '@playwright/test';

test('the homepage is public and offers sign in and a way to get in touch', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toContainText('run your business');
  await expect(page.getByRole('link', { name: 'Talk to us' }).first()).toBeVisible();
  await expect(page.getByText('per person / month')).toHaveCount(0);

  await page.getByRole('contentinfo').getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
});

test('the homepage shows the workspace preview and four features', async ({ page }) => {
  await page.goto('/');

  const headings = page.locator('#features').getByRole('heading', { level: 3 });
  await expect(headings).toHaveCount(4);
  await headings.last().scrollIntoViewIfNeeded();
  await expect(headings.last()).toBeVisible();
  await expect(headings.last()).toHaveCSS('opacity', '1');
});

test('public pages never scroll sideways', async ({ page }) => {
  for (const path of ['/', '/privacy', '/terms', '/login', '/signup']) {
    await page.goto(path);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} overflows horizontally`).toBeLessThanOrEqual(0);
  }
});

test('every public page and the 404 page sit on the dotted background', async ({ page }) => {
  for (const path of ['/', '/login', '/forgot-password', '/signup']) {
    await page.goto(path);
    await expect(page.locator('[data-slot="dot-background"]'), path).toHaveCount(1);
  }

  const response = await page.goto('/this-page-does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This page could not be found' })).toBeVisible();
  await expect(page.locator('[data-slot="dot-background"]')).toHaveCount(1);
});
