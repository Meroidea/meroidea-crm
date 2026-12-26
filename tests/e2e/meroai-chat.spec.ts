import { expect, test } from '@playwright/test';

import { PLATFORM_OWNER_STATE } from './support/accounts';
import { onboardBusiness } from './support/flows';

test('MeroAI opens in a window above its button, beside a page that still works', async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.slow();
  const { company } = await onboardBusiness(
    page,
    context,
    `${Date.now()}-${testInfo.project.name}`,
  );

  // The platform owner switches MeroAI on.
  const consoleContext = await browser.newContext({ storageState: PLATFORM_OWNER_STATE });
  const consolePage = await consoleContext.newPage();
  await consolePage.goto('/platform');
  await consolePage.getByRole('link', { name: company }).click();
  await consolePage.waitForLoadState('networkidle');
  await consolePage.getByRole('checkbox', { name: /^MeroAI/ }).check();
  const saved = consolePage.waitForResponse(
    (response) => response.request().method() === 'POST' && response.ok(),
    { timeout: 30_000 },
  );
  await consolePage.getByRole('button', { name: 'Save features' }).click();
  await saved;
  await consoleContext.close();

  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  const chat = page.getByRole('dialog', { name: 'MeroAI' });
  const box = page.getByRole('textbox', { name: 'Ask MeroAI' });
  await page.getByRole('button', { name: 'Ask MeroAI' }).click();
  await expect(chat).toBeVisible();
  await expect(box).toBeInViewport();

  // The button stays where it was and closes the window, which sits above it, on the screen.
  const close = page.getByRole('button', { name: 'Close MeroAI' });
  await expect(close).toHaveAttribute('aria-expanded', 'true');
  const screen = page.viewportSize()!;
  await expect(async () => {
    const send = (await chat.getByRole('button', { name: 'Send' }).boundingBox())!;
    const button = (await close.boundingBox())!;
    const window = (await chat.boundingBox())!;
    expect(send.y + send.height).toBeLessThan(button.y);
    expect(window.x).toBeGreaterThanOrEqual(0);
    expect(window.y).toBeGreaterThanOrEqual(0);
    expect(window.x + window.width).toBeLessThanOrEqual(screen.width);
  }).toPass();

  // What is typed survives closing, and closing hands focus back to the button.
  await box.fill('Build next week’s roster');
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask MeroAI' })).toBeFocused();
  await page.keyboard.press('Control+.');
  await expect(box).toHaveValue('Build next week’s roster');

  // The suggestion in the empty box can be looked through, and Tab types it.
  const offer = chat.getByRole('button', { name: /^Use the suggestion/ });
  await box.fill('');
  const first = await offer.textContent();
  await box.press('ArrowDown');
  await expect(offer).not.toHaveText(first!);
  const second = (await offer.textContent())!.replace('Use the suggestion: ', '');
  await box.press('Tab');
  await expect(box).toHaveValue(new RegExp(`^${second.replace('?', '\\?')} ?$`));
  await expect(box).toBeFocused();
  // Part of a sentence is finished the same way; with nothing left to offer, Tab moves on.
  await box.fill('build ne');
  await box.press('Tab');
  await expect(box).toHaveValue('Build next week’s roster');
  await box.press('Tab');
  await expect(box).not.toBeFocused();

  // A finger sliding along the suggestion types it too; a tap or a short slide does not.
  await box.fill('build ne');
  const slide = async (by: number) =>
    box.evaluate((element, distance) => {
      const at = element.getBoundingClientRect();
      const send = (type: string, x: number) =>
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 7,
            pointerType: 'touch',
            isPrimary: true,
            clientX: at.left + 10 + x,
            clientY: at.top + 10,
          }),
        );
      send('pointerdown', 0);
      send('pointermove', distance / 2);
      send('pointermove', distance);
      send('pointerup', distance);
    }, by);
  await slide(20);
  await expect(box).toHaveValue('build ne');
  await slide(100);
  await expect(box).toHaveValue('Build next week’s roster');

  // The page behind is not blocked: its own controls work and leave the window open.
  await page.getByRole('button', { name: 'Account menu for Robin Admin' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(chat).toBeVisible();

  await close.click();
  await expect(chat).toHaveCount(0);
});
