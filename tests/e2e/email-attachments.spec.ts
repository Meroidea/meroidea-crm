import { expect, test } from '@playwright/test';

import { PLATFORM_OWNER_STATE } from './support/accounts';
import { onboardBusiness } from './support/flows';

const CLEAN_PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n', 'latin1');

/** A PDF that asks the reader to start a program when it opens (ADR-109 blocks it). */
const LAUNCH_PDF = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj <</Type /Catalog /Pages 2 0 R /OpenAction 3 0 R>> endobj',
    '2 0 obj <</Type /Pages /Kids [] /Count 0>> endobj',
    '3 0 obj <</S /Launch /F (calc.exe)>> endobj',
    'trailer <</Root 1 0 R>>',
    '%%EOF',
    '',
  ].join('\n'),
  'latin1',
);

test('a file attached to an email is scanned at once, and a blocked one says why', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'retail');

  // The email inbox is a feature the platform owner switches on (ADR-070).
  const consoleContext = await browser.newContext({ storageState: PLATFORM_OWNER_STATE });
  const consolePage = await consoleContext.newPage();
  await consolePage.goto('/platform');
  await expect(consolePage).toHaveURL(/\/platform$/, { timeout: 30_000 });
  await consolePage.getByRole('link', { name: company }).click();
  await consolePage.waitForLoadState('networkidle');
  await consolePage.getByRole('checkbox', { name: /^Email inbox/ }).check();
  const saved = consolePage.waitForResponse(
    (response) => response.request().method() === 'POST' && response.ok(),
    { timeout: 30_000 },
  );
  await consolePage.getByRole('button', { name: 'Save features' }).click();
  await saved;
  await consoleContext.close();

  await page.goto('/social/accounts?area=email');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Create email inbox' }).click();
  await expect(page.getByText(/^Created /)).toBeVisible({ timeout: 30_000 });

  await page.goto('/email/compose');
  await page.waitForLoadState('networkidle');
  const attach = async (name: string, buffer: Buffer) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Attach' }).click();
    await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer });
  };
  const files = page.getByRole('list', { name: 'Attached files' });

  await attach('Menu.pdf', CLEAN_PDF);
  const card = page.getByRole('status').filter({ hasText: 'Menu.pdf' });
  await expect(card).toContainText('Scanning for threats');
  await expect(card).toContainText('Scanned: no threats found');
  await expect(files).toContainText('Menu.pdf');

  await attach('Invoice.pdf', LAUNCH_PDF);
  const dialog = page.getByRole('dialog', { name: 'File blocked for your safety' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toContainText('Invoice.pdf');
  await expect(dialog).toContainText('It can open programs, other files or send data when opened.');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  // The blocked file is not left on the email; the clean one still is.
  await expect(files).not.toContainText('Invoice.pdf');
  await expect(files).toContainText('Menu.pdf');
});
