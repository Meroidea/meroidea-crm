import { expect, test } from '@playwright/test';

import { onboardBusiness } from './support/flows';

test('an admin sets up an automation, switches it off and on, and removes it', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp, 'consultancy');

  // Reached from Settings, which links to its own page (managers can use it too).
  await page.goto('/settings');
  await page.getByRole('link', { name: 'Automations' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/settings\/automations$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('No automations yet.')).toBeVisible();
  await expect(page.getByText('Nothing has run yet.')).toBeVisible();

  await page.getByRole('button', { name: 'Add automation' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'New automation' })).toBeVisible();
  await sheet.getByLabel('Name').fill('Kick off delivery');
  await sheet.getByLabel('This happens').selectOption('opportunity.stage_changed');
  await sheet.getByLabel('Or any stage that is').selectOption('won');

  // Saving with no steps is refused.
  await sheet.getByRole('button', { name: 'Save automation' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Add at least one step');

  await sheet.getByLabel('Add a step').selectOption('create_project');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await sheet.getByLabel('More tasks').fill('Send the welcome pack\nBook the kick-off');
  await sheet.getByLabel('Add a step').selectOption('notify');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByText('see the record’s name')).toBeVisible();
  await sheet.getByRole('button', { name: 'Save automation' }).click();
  await expect(sheet).toBeHidden();

  const row = page.getByRole('listitem').filter({ hasText: 'Kick off delivery' });
  await expect(row).toContainText('start a project, notify people');
  await expect(row).toContainText('Runs as Robin Admin');
  await expect(row).toContainText('Not run yet');

  await row.getByRole('button', { name: 'Turn off' }).click();
  await expect(row.getByText('Off', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Turn on' }).click();
  await expect(row.getByText('Off', { exact: true })).toBeHidden();

  // Editing keeps the steps as saved.
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(sheet.getByLabel('More tasks')).toHaveValue(
    'Send the welcome pack\nBook the kick-off',
  );
  await sheet.getByRole('button', { name: 'Cancel' }).click();

  // Every screen works at 375px (rules/architecture.md).
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow, '/settings/automations scrolls sideways').toBe(false);

  await row.getByRole('button', { name: 'Delete Kick off delivery' }).click();
  await row.getByRole('button', { name: 'Delete?' }).click();
  await expect(page.getByText('No automations yet.')).toBeVisible();

  // Every change is on record: created, switched off, on, and deleted.
  await page.goto('/audit');
  await page.waitForLoadState('networkidle');
  await page.getByRole('combobox', { name: 'Record type' }).selectOption('automation');
  await expect(page).toHaveURL(/type=automation/);
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(4);
});
