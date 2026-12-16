import { expect, test } from '@playwright/test';

import { blankFile } from '../../src/modules/files/blank-files';
import { onboardBusiness } from './support/flows';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('a deleted document waits in the Bin with who deleted it and when, and comes back', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);
  await page.goto('/documents');
  await page
    .locator('#document-upload')
    .setInputFiles({ name: 'Supplier list.docx', mimeType: DOCX, buffer: blankFile('docx') });
  await expect(
    page.getByRole('status').filter({ hasText: 'Scanned: no threats found' }),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Details' }).first().click();
  await page.getByRole('button', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Move “Supplier list” to the Bin?' });
  await expect(confirm).toContainText('restore it for 30 days');
  await confirm.getByRole('button', { name: 'Move to Bin' }).click();
  await expect(page).toHaveURL(/\/documents$/);
  await expect(page.getByRole('link', { name: /Supplier list/ })).toHaveCount(0);

  await page.getByRole('link', { name: /^Bin/ }).click();
  const entry = page.getByRole('listitem').filter({ hasText: 'Supplier list' });
  await expect(entry).toContainText('Deleted by Robin Admin');
  await expect(entry).toContainText('Removed for good in 30 days');
  await entry.getByRole('button', { name: 'Restore Supplier list' }).click();
  await expect(page.getByText('The Bin is empty')).toBeVisible();

  await page.getByRole('link', { name: 'Documents' }).last().click();
  await expect(page.getByRole('link', { name: /Supplier list/ }).first()).toBeVisible();
});
