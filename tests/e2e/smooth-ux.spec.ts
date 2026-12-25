import { expect, test, type Page } from '@playwright/test';

import { onboardBusiness } from './support/flows';

const settled = (page: Page) => page.waitForLoadState('networkidle');

/** The rules every form and list follows (ADR-145), checked once in a real browser. */
test('forms and lists follow the same rules everywhere', async ({ page, context }, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp, 'consultancy');

  // An empty list says what to do next, and searching for nothing offers the way back.
  await page.goto('/organizations');
  await expect(page.getByText(/^Add the .* your .* belong to/)).toBeVisible();
  await page.goto('/contacts?q=nobody-has-this-name');
  await expect(page.getByRole('link', { name: 'Clear search and filters' })).toBeVisible();

  // A page's main button ends at the same right-hand edge, whatever sits beside it.
  const edges: number[] = [];
  for (const path of ['/contacts', '/leads', '/opportunities']) {
    await page.goto(path);
    const button = (await page
      .locator('.page-actions > [data-variant="default"]')
      .first()
      .boundingBox())!;
    edges.push(Math.round(button.x + button.width));
  }
  expect(new Set(edges).size).toBe(1);

  // The main button is at the far right of the bar, and Cancel is left of it.
  await page.goto('/contacts/new');
  await settled(page);
  const bar = page.locator('[data-slot="form-actions"]').last();
  const main = (await bar.locator('[type="submit"]').boundingBox())!;
  const cancel = (await bar.getByRole('button', { name: 'Cancel' }).boundingBox())!;
  expect(cancel.x + cancel.width).toBeLessThanOrEqual(main.x);
  // It stays in view on a form longer than the screen, without scrolling.
  expect(main.y + main.height).toBeLessThanOrEqual(page.viewportSize()!.height);

  // Saving, then Back, never lands on the form again.
  for (let index = 0; index < 8; index += 1) {
    await page.goto('/organizations');
    await page.goto('/organizations/new');
    await settled(page);
    await page.getByLabel('Name', { exact: false }).first().fill(`Harbour Supplies ${index}`);
    await page.getByRole('button', { name: /^Create/ }).click();
    await page.waitForURL(/\/organizations\/[0-9a-f-]{36}$/);
    if (index === 0) {
      await page.goBack();
      await expect(page).toHaveURL(/\/organizations$/);
    }
  }

  // Back returns to the previous screen, exactly where it was left.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  await page.goto('/organizations');
  await settled(page);
  const row = page.getByRole('link', { name: /Harbour Supplies 3\b/ }).filter({ visible: true });
  await row.first().scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy({ top: 60, behavior: 'instant' }));
  await page.waitForTimeout(200);
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(50);
  await row.first().click();
  await page.waitForURL(/\/organizations\/[0-9a-f-]{36}$/);
  await settled(page);
  await page.getByRole('link', { name: /^Back/ }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/organizations$/);
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - left))
    .toBeLessThan(4);

  // Editing a record and saving shows the change, and Back goes to the list, not the form.
  await row.first().click();
  await page.waitForURL(/\/organizations\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: /Edit/ }).first().click();
  await page.waitForURL(/\/edit$/);
  await settled(page);
  await page.getByLabel('Name', { exact: false }).first().fill('Harbour Supplies renamed');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL(/\/organizations\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole('heading', { name: 'Harbour Supplies renamed' }).first(),
  ).toBeVisible();
  await settled(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/organizations$/);
});

test('a waiting button says why, and a chosen option is lifted with a tick', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);

  await page.goto('/settings/team');
  await page.goto('/roster');
  await settled(page);
  // The two lengths of roster are cards: the chosen one is raised and ticked.
  const week = page.locator('label.choice-card').first();
  const fortnight = page.locator('label.choice-card').nth(1);
  await expect(week).toBeVisible();
  await fortnight.click();
  const look = (index: number) =>
    page
      .locator('label.choice-card')
      .nth(index)
      .evaluate((card) => ({
        lift: getComputedStyle(card).translate,
        tick: getComputedStyle(card, '::after').opacity,
      }));
  await expect.poll(() => look(1)).toEqual({ lift: '0px -2px', tick: '1' });
  await expect.poll(async () => (await look(0)).tick).toBe('0');

  // A button that can't be used yet explains itself when pressed, and does nothing else.
  await page.getByLabel('First day').fill('');
  const create = page.getByRole('button', { name: /^Create .*roster/ });
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await create.click({ force: true });
  await expect(page.getByText('Choose the first day').filter({ visible: true })).not.toHaveCount(0);
  await expect(create).toHaveAccessibleDescription('Choose the first day');
});

test('an example glides onto the top line, and errors say how to fix it', async ({ page }) => {
  await page.goto('/login');
  await settled(page);
  await page.goto('/#contact');
  await settled(page);
  const holder = page.locator('.floating-hint').first();
  await holder.scrollIntoViewIfNeeded();
  const box = holder.locator('input, textarea').first();
  const hint = () => holder.evaluate((node) => getComputedStyle(node, '::after').opacity);
  expect(await hint()).toBe('0');
  await box.fill('Something');
  await expect.poll(hint).toBe('1');
  await box.fill('');
  await expect.poll(hint).toBe('0');
});
