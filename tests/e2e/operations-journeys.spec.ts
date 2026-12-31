import { expect, test, type Page } from '@playwright/test';

import { onboardBusiness } from './support/flows';

const RECORD = /\/[0-9a-f-]{36}(\?.*)?$/;

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

test('a supplier and a stock item are added, and low stock is flagged', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-s`, 'restaurant');

  await open(page, '/suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).first().click();
  await page.getByRole('textbox', { name: 'Supplier', exact: true }).fill('Fresh Produce Co');
  await page.getByLabel('Order email').fill('orders@example.com');
  await page.getByRole('dialog').getByRole('button', { name: 'Add supplier' }).click();
  await expect(page.getByText('Fresh Produce Co').first()).toBeVisible();

  await open(page, '/inventory');
  await page.getByRole('button', { name: 'Add item' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByRole('textbox', { name: 'Item', exact: true }).fill('Coffee beans');
  await form.getByLabel('On hand now').fill('5');
  await form.getByLabel('Reorder at').fill('8');
  await form.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByText('Coffee beans').first()).toBeVisible();

  // 5 on hand against a reorder point of 8.
  await expect(page.getByText(/low|reorder/i).first()).toBeVisible();
});

test('an expense and time off are asked for and decided', async ({ page, context }, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-e`, 'restaurant');

  await open(page, '/expenses');
  await page.getByRole('button', { name: 'New expense' }).first().click();
  const expense = page.getByRole('dialog');
  await expense.getByLabel(/^Amount/).fill('48.20');
  await expense.getByLabel('Category').fill('Office supplies');
  await expense.getByLabel('What was it for?').fill('Printer paper');
  await expense.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText('Printer paper').first()).toBeVisible();
  await expect(page.getByText('$48.20').first()).toBeVisible();

  await open(page, '/time-off');
  await page.getByRole('button', { name: 'Request time off' }).first().click();
  const leave = page.getByRole('dialog');
  await leave.getByLabel('First day').fill('2031-03-03');
  await leave.getByLabel('Last day').fill('2031-03-04');
  // Worked out from the dates.
  await expect(leave.getByLabel('Working days away')).toHaveValue('2');
  await leave.getByRole('button', { name: 'Send request' }).click();
  await expect(leave).toHaveCount(0);
  await expect(page.getByText(/3 Mar/).first()).toBeVisible();
});

test('a job is advertised, a person applies from the public page, and is moved along', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-j`, 'restaurant');

  await open(page, '/recruitment');
  await page.getByRole('button', { name: 'New job' }).first().click();
  const job = page.getByRole('dialog');
  await job.getByLabel('Job title').fill('Head chef');
  await job
    .getByLabel('About the job')
    .fill('Run the kitchen, plan the menu and lead a team of four.');
  await job.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Head chef').first()).toBeVisible();
  if (!RECORD.test(page.url())) await page.getByRole('link', { name: /Head chef/ }).click();
  await expect(page).toHaveURL(RECORD);
  await page.waitForLoadState('networkidle');
  // A draft has no public page until it is opened.
  await page.getByRole('button', { name: 'Open to applications' }).click();
  const address = await page.getByLabel('Apply page address').inputValue();

  const applicant = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const phone = await applicant.newPage();
  await open(phone, new URL(address).pathname);
  await phone.getByLabel('Full name').fill('Ash Applicant');
  await phone.getByLabel('Email').fill('ash@example.com');
  await phone.getByRole('button', { name: /apply|send/i }).click();
  await expect(phone.getByText(/thank|received/i).first()).toBeVisible({ timeout: 30_000 });
  await applicant.close();

  await page.reload();
  await expect(page.getByText('Ash Applicant').first()).toBeVisible();
});

test('a ticket is raised and answered', async ({ page, context }, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-t`, 'consultancy');
  await open(page, '/helpdesk');
  await page.getByRole('button', { name: 'New ticket' }).first().click();
  const ticket = page.getByRole('dialog');
  await ticket.getByLabel('Customer', { exact: true }).fill('Jo Customer');
  await ticket.getByLabel('Subject').fill('Late delivery');
  await ticket.getByLabel('What do they need?').fill('Where is my order?');
  await ticket.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.getByText('Late delivery').first()).toBeVisible();
  if (!RECORD.test(page.url())) await page.getByRole('link', { name: /Late delivery/ }).click();
  await expect(page).toHaveURL(RECORD);
  await expect(page.getByText('Where is my order?').first()).toBeVisible();
});

test('a project holds a task, and time is logged on it', async ({ page, context }, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-p`, 'consultancy');
  await open(page, '/projects');
  await page.getByRole('button', { name: 'New project' }).first().click();
  const project = page.getByRole('dialog');
  await project.getByLabel('Name', { exact: true }).fill('Shop refit');
  await project.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Shop refit').first()).toBeVisible();
  if (!RECORD.test(page.url())) await page.getByRole('link', { name: /Shop refit/ }).click();
  await expect(page).toHaveURL(RECORD);
  await page.waitForLoadState('networkidle');
  await page
    .getByRole('button', { name: /Add (a )?task/ })
    .first()
    .click();
  const task = page.getByRole('dialog');
  await task.getByLabel('Task', { exact: true }).fill('Order shelving');
  await task.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Order shelving').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page
    .getByRole('button', { name: /Log time/ })
    .first()
    .click();
  await page.getByLabel('Hours worked').first().fill('1.5');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByText(/1\.5\s*h|1 h 30/).first()).toBeVisible();
});

test('an opportunity is opened for an organization and moves a stage', async ({
  page,
  context,
}, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-o`, 'consultancy');
  await open(page, '/organizations/new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Bayside Traders');
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page).toHaveURL(RECORD, { timeout: 30_000 });

  await open(page, '/contacts/new');
  await page.getByRole('checkbox', { name: /Add as a lead/ }).uncheck();
  await page.getByRole('textbox', { name: 'First name' }).fill('Lee');
  await page.getByRole('textbox', { name: 'Last name' }).fill('Buyer');
  await page
    .getByRole('button', { name: /^(Add|Create|Save)/ })
    .last()
    .click();
  await expect(page).toHaveURL(RECORD, { timeout: 30_000 });

  await open(page, '/opportunities/new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Bayside fit-out');
  await page.getByLabel(/^Value/).fill('12500');
  const contact = page.getByRole('combobox', { name: 'Contact' });
  await contact.click();
  await contact.pressSequentially('Lee');
  await page.getByRole('option', { name: /Lee Buyer/ }).click();
  const organization = page.getByRole('combobox', { name: 'Organization' });
  await organization.click();
  await organization.pressSequentially('Bayside');
  await page.getByRole('option', { name: /Bayside Traders/ }).click();
  await page.getByRole('button', { name: 'Create opportunity' }).click();
  await expect(page).toHaveURL(RECORD, { timeout: 30_000 });
  await expect(page.getByText(/12,500/).first()).toBeVisible();

  await page.waitForLoadState('networkidle');
  await page
    .getByRole('button', { name: /Contacted/ })
    .first()
    .click();
  await expect(page.locator('[aria-current="step"]')).toHaveText(/Contacted/);
  await open(page, '/opportunities');
  await expect(page.getByText('Bayside fit-out').filter({ visible: true }).first()).toBeVisible();
});

test('a person clocks in and out', async ({ page, context }, testInfo) => {
  test.slow();
  await onboardBusiness(page, context, `${Date.now()}-${testInfo.project.name}-h`, 'restaurant');
  await open(page, '/timesheets');
  await page.getByRole('button', { name: 'Clock in' }).click();
  await expect(page.getByRole('button', { name: 'Clock out' })).toBeVisible();
  await page.getByRole('button', { name: 'Clock out' }).click();
  await expect(page.getByRole('button', { name: 'Clock in' })).toBeVisible();
  // The week's table scrolls inside its card; the page itself never scrolls sideways.
  await expect(page.getByRole('table').first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
