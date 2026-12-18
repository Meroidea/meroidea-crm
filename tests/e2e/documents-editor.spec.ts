import { expect, test, type Page } from '@playwright/test';

import { onboardBusiness } from './support/flows';

// The editor is a site of its own (ADR-108), about 465 MB once built, so CI does not build it.
// To run this: build editor-host with EDITOR_ALLOWED_PARENTS=http://localhost:3000, serve its
// .vercel/output/static on its own port, and start the tests with DOCUMENT_EDITOR_URL set.
test.skip(
  !process.env.DOCUMENT_EDITOR_URL,
  'needs a served document editor site and DOCUMENT_EDITOR_URL',
);

async function type(page: Page, words: string) {
  // The document sits in a cross-origin frame: click into it, then type as a person would.
  const frame = page.locator('iframe[title$=".docx"]');
  const box = await frame.boundingBox();
  if (!box) throw new Error('the editor frame is not on screen');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(words, { delay: 20 });
  await page.keyboard.press('Enter');
}

test('a new Word document is edited in the browser and saved as one version', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-375', 'editing needs a tablet or computer');
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);

  await page.goto('/documents');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Word document', { exact: true }).click();
  await dialog.getByLabel('Name').fill('Opening hours');
  await dialog.getByRole('button', { name: 'Create and open' }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}\/edit$/, { timeout: 30_000 });
  await expect(page.getByText('Opening the editor')).toHaveCount(0, { timeout: 120_000 });

  // The editor takes keys a moment after the document appears; type until it reports a change.
  await expect(async () => {
    await type(page, 'Open seven days from eight');
    await expect(page.getByText('Unsaved changes')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 60_000 });

  // A second save from the same session replaces that version instead of adding another.
  await type(page, 'Closed on public holidays');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('All changes saved')).toBeVisible({ timeout: 60_000 });

  await page.getByRole('link', { name: 'Back' }).last().click();
  const history = page.getByRole('region', { name: 'Version history' });
  await expect(history.getByText('Version 2')).toBeVisible();
  await expect(history.getByText('Version 3')).toHaveCount(0);
});

test('on a phone the editor is not loaded, and the document can still be downloaded', async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-375', 'checks the phone layout');
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, stamp);
  await page.goto('/documents');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Phone check');
  await page.getByRole('dialog').getByRole('button', { name: 'Create and open' }).click();
  await expect(page.getByText('Open this document on a larger screen')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
});
