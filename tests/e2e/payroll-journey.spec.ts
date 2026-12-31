import { expect, test } from '@playwright/test';

import { choosePassword, onboardBusiness } from './support/flows';

// The whole path money takes: hire, contract, roster, publish, authorise, tax, release, and the
// staff member's own payslip. The week holds Christmas Day, which the business has not listed.
test('a hire is rostered and paid, and payroll holds until the tax is settled', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}-pay`;
  await onboardBusiness(page, context, stamp);
  const hireEmail = `pat-${stamp}@example.com`;
  page.on('dialog', (dialog) => void dialog.accept());

  await page.goto('/staff/new');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('First name').fill('Pat');
  await page.getByLabel('Last name').fill('Payne');
  await page.getByLabel('Email').fill(hireEmail);
  await page.getByText('Casual', { exact: true }).click();
  await page.getByLabel('Position').fill('Barista');
  await page.getByLabel('Start date').fill('2026-12-14');
  await page.getByLabel(/Hourly rate/).fill('35.50');
  await page.getByRole('button', { name: 'Save and review contract' }).click();
  await expect(page).toHaveURL(/section=contract$/, { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
  await page.getByLabel(/^Work location/).fill('1 Example Street, Sydney');
  await page.getByLabel(/^Main duties/).fill('Make coffee');
  await page.getByLabel(/^Paid every/).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Send for acceptance' }).click();
  const offer = await page.getByLabel('One-time link').inputValue();

  const hireContext = await browser.newContext();
  const hire = await hireContext.newPage();
  await hire.goto(new URL(offer).pathname);
  await hire.waitForLoadState('networkidle');
  for (const box of await hire.getByRole('checkbox').all()) await box.check();
  await hire.getByLabel('Type your full name to accept').fill('Pat Payne');
  await hire.getByRole('button', { name: 'Accept offer' }).click();
  await expect(hire.getByText(/You have a login/)).toBeVisible({ timeout: 30_000 });

  await page.goto('/roster');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('First day').fill('2026-12-21');
  await page.getByRole('button', { name: 'Create weekly roster' }).click();
  await expect(page).toHaveURL(/date=2026-12-21/, { timeout: 30_000 });
  for (const [day, end] of [
    ['Mon 21 Dec', '14:00'],
    ['Fri 25 Dec', '13:00'],
  ] as const) {
    await page.getByRole('button', { name: `Add shift on ${day}` }).click();
    const shift = page.getByRole('dialog', { name: 'Add shift' });
    await shift.getByText('Pat Payne').first().click();
    await shift.getByRole('textbox', { name: 'Start' }).fill('09:00');
    await shift.getByRole('textbox', { name: 'End' }).fill(end);
    await shift.getByRole('button', { name: 'Add shift' }).click();
    await expect(shift).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Review and publish' }).click();
  await page.getByRole('button', { name: /^Publish 2 changes/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/payroll');
  await page.getByRole('link', { name: /21 Dec 2026/ }).click();
  await expect(page).toHaveURL(/\/payroll\/[0-9a-f-]{36}$/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/25 Dec 2026.* would be paid as an ordinary day/)).toBeVisible();
  await page.getByRole('button', { name: 'Authorise and draft payslips' }).click();

  // 9 hours at $35.50 (an unpaid break only comes off a shift longer than five hours), and 12%
  // super on it.
  const row = page.getByRole('row', { name: /Pat Payne/ });
  await expect(row).toContainText('$319.50', { timeout: 30_000 });
  await expect(row).toContainText('$38.34');

  // No tax file number declaration: the reasons stay on the page, and release is refused.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Tax to enter by hand before you can release')).toBeVisible();
  await expect(page.getByText(/national public holiday that is not in your/)).toBeVisible();
  await page.getByRole('button', { name: 'Release payslip to staff' }).click();
  await expect(page.getByText('Enter or confirm the tax first for: Pat Payne.')).toBeVisible();
  await page.getByLabel('Tax withheld for Pat Payne').fill('141.00');
  await page.getByLabel('Tax withheld for Pat Payne').blur();
  await expect(page.getByText('Tax to enter by hand before you can release')).toHaveCount(0);
  await expect(row).toContainText('$178.50');
  await page.getByRole('button', { name: 'Release payslip to staff' }).click();
  await expect(page.getByText('All payslips for this period have been released')).toBeVisible();

  // The staff member sees their own payslip, and not the payroll screen.
  await page.goto('/settings/team');
  await page.waitForLoadState('networkidle');
  const person = page.getByRole('listitem').filter({ hasText: hireEmail });
  await person.getByRole('button', { name: 'Password link' }).click();
  const passwordLink = new URL(await page.getByLabel('Password link').inputValue());
  await hire.goto(passwordLink.pathname + passwordLink.search);
  await choosePassword(hire, 'pat-payne-password-1');
  await hire.goto('/payslips');
  await expect(hire.getByText(/178\.50/).first()).toBeVisible();
  const refused = await hire.goto('/payroll');
  expect(refused?.status()).toBe(404);
  await expect(hire.getByRole('heading', { name: 'This page isn’t available' })).toBeVisible();
  await hireContext.close();
});
