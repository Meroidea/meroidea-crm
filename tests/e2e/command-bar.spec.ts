import { expect, test } from '@playwright/test';

import { onboardBusiness } from './support/flows';

// The command bar (ADR-115): opened from anywhere with Ctrl+K (⌘K on a Mac) or the header button,
// it creates a task from typed words, finds records, and goes to pages.
test('the command bar creates a task, finds it again and goes to a page', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp, 'consultancy');
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');

  const bar = page.getByRole('dialog', { name: 'Search and commands' });
  const box = bar.getByRole('combobox', { name: 'Search records, pages and commands' });

  // From the keyboard: words that are not a command become a task's title.
  await page.keyboard.press('Control+K');
  await expect(bar).toBeVisible();
  await box.fill('Call the quokka supplier');
  await bar.getByRole('option', { name: /New task: “Call the quokka supplier”/ }).click();
  await expect(bar.getByLabel('Task', { exact: true })).toHaveValue('Call the quokka supplier');
  await bar.getByLabel('Priority').selectOption('high');
  await bar.getByRole('button', { name: 'Create task' }).click();
  await expect(bar.getByText('Task created: Call the quokka supplier')).toBeVisible();
  await expect(bar).toBeHidden();

  // From the header button: the task is found by its words, and choosing it opens the list.
  await page.getByRole('button', { name: 'Search and commands' }).click();
  await expect(bar).toBeVisible();
  await box.fill('quokka');
  const hit = bar.getByRole('option', { name: /Call the quokka supplier/ }).first();
  await expect(hit).toBeVisible();
  // Choosing "New task" itself starts from an empty title.
  await box.fill('new task');
  await bar.getByRole('option', { name: 'New task', exact: true }).click();
  await expect(bar.getByLabel('Task', { exact: true })).toHaveValue('');
  await bar.getByRole('button', { name: 'Cancel' }).click();

  await box.fill('quokka');
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(bar).toBeHidden();
  await expect(page).toHaveURL(/\/tasks$/);

  // Pages are a few keystrokes away.
  await page.keyboard.press('Control+K');
  await box.fill('settings');
  await bar
    .getByRole('option', { name: /^Settings/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/settings$/);

  // Every screen works at 375px (rules/architecture.md), the open bar included.
  await page.keyboard.press('Control+K');
  await expect(bar).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow, 'the command bar scrolls sideways').toBe(false);
});
