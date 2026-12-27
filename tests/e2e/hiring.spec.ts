import { expect, test } from '@playwright/test';

import { choosePassword, onboardBusiness } from './support/flows';

test('a hire accepts their offer and gets the Staff login the admin chose for them', async ({
  page,
  context,
  browser,
}, testInfo) => {
  // Onboards a business first, then hires: two sign-ins and several first-time route builds.
  test.slow();
  const stamp = `${Date.now()}-${testInfo.project.name}`;
  const { company } = await onboardBusiness(page, context, stamp);
  const hireEmail = `sky-${stamp}@example.com`;

  // The admin hires someone and chooses the login they get on accepting (ADR-048).
  await page.goto('/staff/new');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('First name').fill('Sky');
  await page.getByLabel('Last name').fill('Newstart');
  await page.getByLabel('Email').fill(hireEmail);
  const loginRole = page.getByLabel('Login when they accept');
  await expect(loginRole.locator('option:checked')).toHaveText('Staff');
  await expect(loginRole.locator('option')).toHaveText(['Staff', 'Manager', 'No login']);
  await page.getByText('Casual', { exact: true }).click();
  await page.getByLabel('Position').fill('Barista');
  await page.getByLabel('Start date').fill('2031-03-03');
  await page.getByLabel(/Hourly rate/).fill('35.50');
  await page.getByRole('button', { name: 'Save and review contract' }).click();

  await expect(page).toHaveURL(/\/staff\/[0-9a-f-]{36}\?section=contract$/, { timeout: 30_000 });
  const staffUrl = page.url();
  await page.waitForLoadState('networkidle');
  // The contract can't go out until its blanks are filled in (ADR-138).
  await page.getByRole('button', { name: 'Send for acceptance' }).click();
  await expect(page.getByLabel(/^Main duties/)).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel(/^Work location/).fill('1 Example Street, Sydney');
  await page.getByLabel(/^Main duties/).fill('Make coffee\nServe customers');
  await page.getByLabel(/^Paid every/).selectOption({ index: 1 });
  const preview = page.getByRole('region', { name: 'Contract preview' });
  await expect(preview.getByText('Serve customers')).toBeVisible();
  await page.getByRole('button', { name: 'Send for acceptance' }).click();
  const offerLink = await page.getByLabel('One-time link').inputValue();
  expect(offerLink).toMatch(/\/offer\/[\w-]{40,50}$/);

  // The new hire opens their offer in their own browser and accepts it.
  const hireContext = await browser.newContext();
  const hirePage = await hireContext.newPage();
  await hirePage.goto(new URL(offerLink).pathname);
  await hirePage.waitForLoadState('networkidle');
  for (const box of await hirePage.getByRole('checkbox').all()) await box.check();
  await hirePage.getByLabel('Type your full name to accept').fill('Sky Newstart');
  await hirePage.getByRole('button', { name: 'Accept offer' }).click();
  await expect(hirePage.getByText(`You have a login for ${company}`)).toBeVisible({
    timeout: 30_000,
  });
  await expect(hirePage.getByText(hireEmail).first()).toBeVisible();

  // Their login is in the admin's team list as Staff, linked to their staff record.
  await page.goto('/settings/team');
  const row = page.getByRole('listitem').filter({ hasText: hireEmail });
  await expect(row.getByRole('combobox').locator('option:checked')).toHaveText('Staff');

  // No email in tests, so the admin passes on a password link; the hire chooses their password
  // and lands in the workspace as Staff, without the admin's menus.
  await row.getByRole('button', { name: 'Password link' }).click();
  const passwordLink = await page.getByLabel('Password link').inputValue();
  await hirePage.goto(new URL(passwordLink).pathname + new URL(passwordLink).search);
  await choosePassword(hirePage, 'sky-newstart-password-1');
  await expect(hirePage.getByText(company).first()).toBeVisible();
  // Staff open Settings for their own account only (ADR-119); the team page is not there for them.
  await hirePage.goto('/settings');
  await expect(hirePage.getByRole('link', { name: /Profile and password/ })).toBeVisible();
  await expect(hirePage.getByRole('link', { name: /Team members/ })).toHaveCount(0);
  await expect(hirePage.getByRole('link', { name: /Audit log/ })).toHaveCount(0);
  const teamPage = await hirePage.goto('/settings/team');
  expect(teamPage?.status()).toBe(404);

  // The staff record is linked to that login, so there is no login left to give.
  await page.goto(staffUrl.replace('section=contract', 'section=personal'));
  await expect(page.getByRole('heading', { name: 'Employment' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Give them a login' })).toHaveCount(0);

  // Their access level and a password reset are on the profile (ADR-133).
  await page.waitForLoadState('networkidle');
  await expect(page.getByLabel('Access level').locator('option:checked')).toHaveText('Staff');
  await page.getByRole('button', { name: 'Send password reset link' }).click();
  expect(await page.getByLabel('Password link').inputValue()).toMatch(/^http/);

  // Name, email and phone are fixed now; other details still save (ADR-134).
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(page.getByText(/were fixed when they accepted/)).toBeVisible();
  await expect(page.getByLabel('First name')).toHaveCount(0);
  await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0);
  await page.getByLabel('Preferred name').fill('Skye');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Details saved.')).toBeVisible();

  // Payroll takes a tax file number, checked and never shown back.
  await page.goto(staffUrl.replace('section=contract', 'section=payroll'));
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tax file number (TFN)').fill('123 456 789');
  await page.getByRole('button', { name: /TFN$/ }).click();
  await expect(page.getByText('That is not a valid tax file number')).toBeVisible();
  await page.getByLabel('Tax file number (TFN)').fill('123 456 782');
  await page.getByRole('button', { name: /TFN$/ }).click();
  await expect(page.getByText('TFN saved.')).toBeVisible();
  await expect(page.getByText('123456782')).toHaveCount(0);
  await expect(page.getByLabel('Tax treatment code')).toHaveCount(0);

  // A change to pay conditions is signed by the admin, then by the staff member (ADR-135).
  await page.goto(staffUrl.replace('section=contract', 'section=pay'));
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Change pay conditions' }).click();
  await page.getByText('Part-time', { exact: true }).click();
  await page.getByLabel('Start date').fill('2031-03-10');
  await page.getByLabel('Reason for the change').fill('Moving to regular hours');
  await page.getByLabel(/Hours a week|Hours per week/).fill('20');
  await page.getByLabel(/Hourly rate/).fill('40');
  await page.getByRole('button', { name: 'Save and review' }).click();
  await expect(page.getByText('Waiting for your signature').first()).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel(/^Agreed days and times/).fill('Monday to Thursday, 9 am to 2 pm');
  await page.getByLabel('Type your full name to sign for the business').fill('Robin Admin');
  await page.getByRole('button', { name: 'Sign and send' }).click();
  const changeLink = await page.getByLabel('One-time link').inputValue();

  await hirePage.goto(new URL(changeLink).pathname);
  await hirePage.waitForLoadState('networkidle');
  await expect(hirePage.getByText(/Signed for .* by Robin Admin/)).toBeVisible();
  await expect(hirePage.getByText(/\$35\.50 an hour → \$40\.00 an hour/)).toBeVisible();
  for (const box of await hirePage.getByRole('checkbox').all()) await box.check();
  await hirePage.getByLabel('Type your full name to sign').fill('Sky Newstart');
  await hirePage.getByRole('button', { name: 'Sign the change' }).click();
  await expect(hirePage.getByText('You signed', { exact: true })).toBeVisible({ timeout: 30_000 });

  // Signed by both, it waits for its day, and the log names both signatures.
  await page.reload();
  await expect(page.getByText(/New conditions start on/)).toBeVisible();
  await expect(page.getByText('Signed, not started yet')).toBeVisible();
  await page.getByText('Signed, not started yet').click();
  await expect(page.getByText(/^Signed for the business by Robin Admin/)).toBeVisible();
  await expect(page.getByText(/^Signed by Sky Newstart/)).toBeVisible();

  // On their own details page the same things are fixed.
  await hirePage.goto('/settings/profile');
  await expect(hirePage.getByLabel(/Full name/)).not.toBeEditable();

  // The signing record kept with the contract names who accepted it.
  await page.goto(staffUrl);
  await page.waitForLoadState('networkidle');
  const signed = page.getByRole('listitem').filter({ hasText: 'Barista, Casual' });
  await signed.locator('summary').click();
  await expect(signed.getByText(/^Accepted by Sky Newstart/)).toBeVisible();
  await hireContext.close();
});
