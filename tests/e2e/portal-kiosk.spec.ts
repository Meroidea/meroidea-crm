import { expect, test, type Page } from '@playwright/test';

import { onboardBusiness, switchOnFeature } from './support/flows';

async function expectNoSidewaysScroll(page: Page, what: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow, `${what} scrolls sideways`).toBe(false);
}

// Quotes and the client portal (ADR-116): staff write a quote and share a private link; the
// customer, with no account, accepts it on their phone; staff then turn it into an invoice.
test('a customer accepts a quote in the client portal and it becomes an invoice', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp, 'consultancy');
  await switchOnFeature(browser, company, /^Client portal/);

  await page.goto('/contacts/new');
  await page.waitForLoadState('networkidle');
  await page
    .getByRole('combobox', { name: 'Selling to', exact: true })
    .selectOption({ label: 'Individual (B2C)' });
  await page.getByRole('textbox', { name: 'First name', exact: true }).fill('Quinn');
  await page.getByRole('textbox', { name: 'Last name', exact: true }).fill('Harper');
  await page
    .getByRole('combobox', { name: 'Source', exact: true })
    .selectOption({ label: 'Walk-in' });
  await page
    .getByRole('combobox', { name: 'Sub-source', exact: true })
    .selectOption({ label: 'Walk-in' });
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const contactUrl = page.url();

  // A draft quote, from the contact's own Quotes card.
  await page.getByRole('link', { name: /New quote/ }).click();
  await expect(page).toHaveURL(/\/quotes\/new\?contactId=/);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('What it is for').fill('Garden redesign');
  await page.getByLabel('Line 1 description').fill('Design consultation');
  await page.getByLabel('Line 1 quantity').fill('2');
  await page.getByLabel('Line 1 price').fill('150');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/quotes\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const quoteUrl = page.url();
  // No email provider in tests: the quote is marked as sent by hand.
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Waiting for the customer').first()).toBeVisible();
  // Nobody signed in can accept it for the customer.
  await expect(page.getByRole('button', { name: /Accept/ })).toHaveCount(0);

  // A portal link, copied to send another way (no address on file).
  await page.goto(contactUrl);
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Share' }).click();
  await page.getByRole('button', { name: 'Create link' }).click();
  const link = await page.getByLabel('Client portal link').inputValue();
  expect(link).toMatch(/\/portal\/[\w-]{40,50}$/);

  // The customer, on their phone, with no account.
  const customer = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const phone = await customer.newPage();
  await phone.goto(new URL(link).pathname);
  await expect(phone.getByRole('heading', { level: 1, name: 'Hi Quinn' })).toBeVisible();
  await expect(phone.getByText('Garden redesign')).toBeVisible();
  await expect(phone.getByText('Waiting for your answer')).toBeVisible();
  await expectNoSidewaysScroll(phone, 'the client portal');
  await phone.waitForLoadState('networkidle');
  await phone.getByRole('button', { name: 'Accept quote' }).click();
  await phone.getByLabel('Your full name').fill('Quinn Harper');
  await phone.getByRole('button', { name: 'Accept quote' }).click();
  await expect(phone.getByText('Accepted', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(phone.getByRole('button', { name: 'Accept quote' })).toHaveCount(0);
  await customer.close();

  // Back in the business: the answer is there, and one click makes the invoice.
  await page.goto(quoteUrl);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Accepted').first()).toBeVisible();
  await page.getByRole('button', { name: 'Turn into an invoice' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByText('Design consultation').first()).toBeVisible();
});

// "My shift" (ADR-116): one page on a staff member's phone for their own time, leave and training.
test('the kiosk gathers a person’s own shift, time off and training', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  await onboardBusiness(page, context, `${stamp}-k`, 'restaurant');
  await page.goto('/kiosk');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1, name: 'My shift' })).toBeVisible();
  await expect(page.getByText('Next shifts')).toBeVisible();
  await expect(page.getByText('Time off', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Training', { exact: true }).first()).toBeVisible();
  await expectNoSidewaysScroll(page, 'the kiosk');
});
