import { expect, test } from '@playwright/test';

import { onboardBusiness } from './support/flows';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

test('a staff profile keeps documents, flags one about to expire, and holds notes and availability', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}-profile`;
  await onboardBusiness(page, context, stamp);

  await page.goto('/hiring/new');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('First name').fill('Jo');
  await page.getByLabel('Last name').fill('Sample');
  await page.getByLabel('Email').fill(`jo-${stamp}@example.com`);
  await page.getByText('Casual', { exact: true }).click();
  await page.getByLabel('Position').fill('Barista');
  await page.getByLabel('Start date').fill('2031-03-03');
  await page.getByLabel(/Hourly rate/).fill('35.50');
  await page.getByRole('button', { name: 'Save and review contract' }).click();
  await expect(page).toHaveURL(/section=contract$/, { timeout: 30_000 });
  const profile = page.url().split('?')[0]!;
  const sections = page.getByRole('navigation', { name: 'Profile sections' });

  // Every section opens for someone who has no login, time or pay yet.
  for (const [link, shown] of [
    ['Pay conditions', 'Employment details'],
    ['Time & attendance', 'does not have one yet'],
    ['Leave & availability', 'Usual availability'],
    ['Payroll', 'Payroll details'],
    ['Personal details', 'Access and permissions'],
  ] as const) {
    await sections.getByRole('link', { name: link }).click();
    await expect(page.getByText(shown).first()).toBeVisible();
  }

  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByLabel('Address').fill('1 Example Street');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Details saved.')).toBeVisible();
  await expect(page.getByText('1 Example Street')).toBeVisible();

  // A visa with a file and an expiry date a fortnight away.
  await page.goto(`${profile}?section=documents&tab=files`);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Add document' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Choose what it is')).toBeVisible();
  await page.getByLabel('What is it?').selectOption({ label: 'Visa' });
  const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('Expiry date').fill(soon);
  await page
    .getByLabel('File', { exact: true })
    .setInputFiles({ name: 'visa.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('One document needs attention')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Expires in 1[345] days/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download Visa' })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Documents and contracts' })
    .getByRole('link', { name: 'Notes' })
    .click();
  await page.getByLabel('New note').fill('Prefers mornings.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Prefers mornings.' })).toBeVisible();

  await page.goto(`${profile}?section=leave`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Monday availability').selectOption({ label: 'Between times' });
  await page.getByLabel('Monday to').fill('13:00');
  const saved = page.waitForResponse((response) => response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save availability' }).click();
  // Reloading while the save is still on its way would cancel it.
  await saved;
  await expect(page.getByLabel('Monday to')).toHaveValue('13:00');
  await page.reload();
  await expect(page.getByLabel('Monday to')).toHaveValue('13:00');

  // The staff list says so too, without opening anyone.
  await page.goto('/staff');
  await expect(page.getByRole('link', { name: 'Documents: 1 expiring' })).toBeVisible();
});
