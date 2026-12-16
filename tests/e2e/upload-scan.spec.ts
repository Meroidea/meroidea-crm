import { expect, test } from '@playwright/test';

import { blankFile } from '../../src/modules/files/blank-files';
import { onboardBusiness } from './support/flows';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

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

test('an upload is scanned before it is saved, and a blocked file says why', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);
  await page.goto('/documents');
  const picker = page.locator('#document-upload');

  await picker.setInputFiles({
    name: 'Opening hours.docx',
    mimeType: DOCX,
    buffer: blankFile('docx'),
  });
  const card = page.getByRole('status').filter({ hasText: 'Opening hours.docx' });
  await expect(card).toContainText('Scanning for threats');
  await expect(card).toContainText('Scanned: no threats found');
  await expect(page.getByRole('link', { name: 'Opening hours' }).first()).toBeVisible();

  await picker.setInputFiles({
    name: 'Invoice.pdf',
    mimeType: 'application/pdf',
    buffer: LAUNCH_PDF,
  });
  const dialog = page.getByRole('dialog', { name: 'File blocked for your safety' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Invoice.pdf');
  await expect(dialog).toContainText('It can open programs, other files or send data when opened.');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name: 'Invoice' })).toHaveCount(0);
});
