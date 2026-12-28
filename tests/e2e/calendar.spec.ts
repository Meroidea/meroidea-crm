import { expect, test, type Page } from '@playwright/test';

import { addPerson, onboardBusiness, signInAs } from './support/flows';

/** Fixed, and well clear of any seeded date, so the month never depends on the day it runs. */
const MONTH = '/calendar?month=2031-05';

async function openForm(page: Page, title: string, day: string) {
  await page.goto(MONTH);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Add a date', exact: true }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('First day').fill(day);
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(page.getByText('Added to the calendar.')).toBeVisible({ timeout: 30_000 });
}

const fits = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0,
  );

test('dates are private, shared with a person, or for everyone, as the role allows', async ({
  page,
  context,
  browser,
}, testInfo) => {
  // Onboards a business, adds a person and signs in twice.
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);
  const staffLink = await addPerson(page, 'Casey Crew', `casey-${stamp}@example.com`, 'Staff');

  await openForm(page, 'Budget review', '2031-05-07');
  await save(page);
  await openForm(page, 'Team lunch', '2031-05-14');
  await page.getByLabel('Who can see it').selectOption({ label: 'Everyone in the business' });
  await save(page);
  await openForm(page, 'Monthly check-in', '2031-05-20');
  await page.getByText('Meeting', { exact: true }).click();
  await page.getByLabel('All day').uncheck();
  await page.getByLabel('Starts at').fill('14:00');
  await page.getByLabel('Finishes at').fill('14:30');
  await page.getByLabel('Repeats', { exact: true }).selectOption({ label: 'Every month' });
  await page.getByLabel('Who can see it').selectOption({ label: 'People I choose' });
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(page.getByText('Choose at least one person')).toBeVisible();
  await page.getByLabel('Casey Crew').check();
  await save(page);

  // Clicking a day opens the form for it; a reminder or a note takes one time at most.
  const phone = testInfo.project.name.startsWith('mobile');
  const openDay = async (date: string, name: RegExp) => {
    await page.goto(MONTH);
    await page.waitForLoadState('networkidle');
    if (phone) {
      await page.getByRole('button', { name }).click();
      await page.getByRole('button', { name: 'Add to this day' }).click();
    } else {
      await page.locator(`[data-day="${date}"]`).click({ position: { x: 60, y: 90 } });
    }
  };
  await openDay('2031-05-22', /22 May/);
  await page.getByText('Reminder', { exact: true }).click();
  await expect(page.locator('input[name="startsOn"]')).toHaveValue('2031-05-22');
  await expect(page.getByLabel('All day')).toHaveCount(0);
  await page.getByLabel('Title').fill('Order stock');
  await page.getByLabel('Time (optional)').fill('14:30');
  expect(await fits(page)).toBe(true);
  await save(page);
  await openDay('2031-05-23', /23 May/);
  await page.getByText('Note', { exact: true }).click();
  await page.getByLabel('Title').fill('Oven is noisy');
  await expect(page.getByLabel('Time (optional)')).toHaveValue('');
  await save(page);
  await page.goto(`${MONTH}&view=list`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: /Order stock/ })).toContainText(
    '2:30 pm, Reminders',
  );
  await expect(page.getByRole('button', { name: /Oven is noisy/ })).toContainText('All day, Notes');

  const staff = await signInAs(browser, staffLink, 'casey-crew-password-1');
  await staff.page.goto(`${MONTH}&view=list`);
  await staff.page.waitForLoadState('networkidle');
  await expect(staff.page.getByRole('button', { name: /Team lunch/ })).toBeVisible();
  await expect(staff.page.getByRole('button', { name: /Monthly check-in/ })).toBeVisible();
  await expect(staff.page.getByText('Budget review')).toHaveCount(0);

  // Read, not change; and nothing wider than chosen people to share with.
  await staff.page.getByRole('button', { name: /Team lunch/ }).click();
  await expect(staff.page.getByRole('dialog')).toContainText('Everyone');
  await expect(staff.page.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await staff.page.keyboard.press('Escape');
  await staff.page.getByRole('button', { name: 'Add a date', exact: true }).click();
  await expect(staff.page.getByLabel('Who can see it').locator('option')).toHaveText([
    'Only me',
    'People I choose',
  ]);
  await staff.page.keyboard.press('Escape');

  // It comes round again next month, and the notification leads to it.
  await staff.page.getByRole('link', { name: 'Next month' }).click();
  await expect(staff.page.getByRole('heading', { name: 'June 2031' })).toBeVisible();
  await expect(staff.page.getByRole('button', { name: /Monthly check-in/ })).toBeVisible();
  await staff.page.goto('/notifications');
  await expect(staff.page.getByText(/added you to Monthly check-in/)).toBeVisible();

  // On a phone the month fits, and picking a day lists what is on it.
  await staff.page.setViewportSize({ width: 375, height: 800 });
  await staff.page.goto(MONTH);
  await staff.page.waitForLoadState('networkidle');
  expect(await fits(staff.page)).toBe(true);
  await staff.page.getByRole('button', { name: /14 May, 1 date/ }).click();
  await expect(staff.page.getByRole('region', { name: 'Chosen day' })).toContainText('Team lunch');

  // The Admin takes it off, and it is gone for everyone.
  await page.goto(`${MONTH}&view=list`);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: /Team lunch/ }).click();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Team lunch was removed from the calendar.')).toBeVisible({
    timeout: 30_000,
  });
  await staff.page.reload();
  await expect(staff.page.getByText('Team lunch')).toHaveCount(0);
  await staff.context.close();
});
