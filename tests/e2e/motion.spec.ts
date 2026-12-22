import { expect, test } from '@playwright/test';

test('a page arrives with its entrance and leaves no transform behind', async ({ page }) => {
  await page.goto('/login');
  const wrapper = page.locator('.page-enter').first();
  await expect(wrapper).toBeVisible();
  // Once played, nothing is left that would re-anchor fixed-position elements on the page.
  await expect
    .poll(() => wrapper.evaluate((element) => getComputedStyle(element).transform))
    .toBe('none');
  // The card keeps its full width inside the centred column.
  const card = page.locator('[data-slot="card"]').first();
  expect((await card.boundingBox())?.width ?? 0).toBeGreaterThan(300);
});

test('following a link shows the progress bar, which completes and rests', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  const bar = page.locator('.nav-progress');
  await expect(bar).toHaveAttribute('data-phase', 'idle');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(bar).toHaveAttribute('data-phase', 'idle', { timeout: 5_000 });
});

test('motion switches off for people who ask for less of it', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/login');
  const animation = await page
    .locator('.page-enter')
    .first()
    .evaluate((element) => getComputedStyle(element).animationName);
  expect(animation).toBe('none');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe(
    'auto',
  );
  await context.close();
});

test('the headline still appears when the scripts cannot load', async ({ page }) => {
  await page.route(/\.js(\?|$)/, (route) => route.abort());
  await page.goto('/');
  const reveal = page.locator('.reveal', { has: page.getByRole('heading', { level: 1 }) });
  await expect(reveal).toHaveCSS('opacity', '1', { timeout: 8_000 });
});

test('text further down still waits to be scrolled to', async ({ page }) => {
  await page.goto('/');
  const title = page.locator('.reveal', {
    has: page.getByRole('heading', { name: /How we get your/ }),
  });
  await expect(title).toHaveAttribute('data-visible', 'false');
  // Longer than the wait for missing scripts, which must not play once the page is running.
  await page.waitForTimeout(4_500);
  await expect(title).toHaveCSS('opacity', '0');
  await title.scrollIntoViewIfNeeded();
  await expect(title).toHaveCSS('opacity', '1');
});

test('the logo folds while a slow page loads, and stays away when it is quick', async ({
  page,
}) => {
  let wait = 0;
  // Only the visit itself is slowed, not the pages Next.js fetches ahead.
  await page.route('**/forgot-password**', async (route) => {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    await route.continue();
  });
  const loader = page.locator('.page-loader');
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await expect(loader).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new Event('meroidea:navigation-start')));
  await page.waitForTimeout(100);
  await expect(loader).toBeHidden();
  await expect(loader).toBeVisible();
  const face = loader.locator('.mi-face').first();
  await expect(face).toHaveCSS('animation-name', 'mi-fold-loop');
  // The last shape is a row of the page; the first ones are the menu, which phones do not show.
  await expect(loader.locator('.page-loader-block').last()).toBeVisible();

  wait = 1_500;
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/, { timeout: 10_000 });
  await expect(loader).toBeHidden();
});

test('a link that downloads a file does not bring up the loader', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/api/example?download=1';
    link.textContent = 'Get the file';
    link.addEventListener('click', (event) => event.preventDefault());
    document.querySelector('form')!.append(link);
  });
  await page.getByText('Get the file').click();
  await page.waitForTimeout(500);
  await expect(page.locator('.page-loader')).toBeHidden();
});
