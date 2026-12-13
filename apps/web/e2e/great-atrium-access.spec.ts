import { expect, test } from '@playwright/test';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import { action, atrium, correctLeg, enterAtrium, solveCircuit, tapButton } from './great-atrium-helpers.ts';
import { disableWebGL } from './helpers.ts';

test('an empty arrival writes no progress until the first deliberate press', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('unheld.v1'));
  await enterAtrium(page);
  expect(await page.evaluate(() => localStorage.getItem('unheld.v1'))).toBeNull();

  await action(page, 'trace-return').click();
  await expect(atrium(page).getByTestId('ga-receipt')).toHaveText(/This trace stays on this device\.|This trace lasts for this visit\./);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('unheld.v1') ?? 'null')) as {
    roomState?: Record<string, { phase?: string }>;
  } | null;
  expect(saved?.roomState?.['great-atrium']?.phase).toBe('office');
});

test('keyboard completion keeps the exit first and exposes every stroke and returned destination to both keys', async ({ page }) => {
  await enterAtrium(page);
  await solveCircuit(page, 'Enter');

  const order = await atrium(page).locator('button:visible').evaluateAll((buttons) => buttons.map((button) => {
    const id = button.getAttribute('data-testid') ?? button.id;
    if (button.closest('.ga-exit')) return 'exit';
    if (button.closest('.ga-actions')) return 'verb';
    if (button.closest('.ga-line-hits')) return 'stroke';
    if (button.closest('.ga-stations')) return 'station';
    if (button.closest('.ga-utilities')) return 'utility';
    return id;
  }));
  const firstIndex = (name: string) => order.indexOf(name);
  expect(firstIndex('exit')).toBe(0);
  expect(firstIndex('verb')).toBeGreaterThan(firstIndex('exit'));
  expect(firstIndex('stroke')).toBeGreaterThan(firstIndex('verb'));
  expect(firstIndex('station')).toBeGreaterThan(firstIndex('stroke'));
  expect(firstIndex('utility')).toBeGreaterThan(firstIndex('station'));

  for (const key of ['Enter', 'Space'] as const) {
    for (const leg of [1, 2, 3] as const) {
      const stroke = atrium(page).getByTestId(`ga-line-${leg}`);
      await stroke.focus();
      await page.keyboard.press(key);
      await expect(atrium(page).getByTestId('ga-source-used')).toHaveText(COPY.source[
        leg === 1 ? 'memo-onward' : leg === 2 ? 'ticket-inbound' : 'ticket-return'
      ]);
    }
    for (const destination of ['exchange', 'tomorrow', 'office-return'] as const) {
      const target = action(page, `dest-${destination}`);
      await target.focus();
      await page.keyboard.press(key);
      await expect(atrium(page).getByTestId('ga-source-used')).toHaveText(COPY.source[
        destination === 'exchange' ? 'memo-onward' : destination === 'tomorrow' ? 'ticket-inbound' : 'ticket-return'
      ]);
    }
  }
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
});

test('touch completes a trace in the phone layout', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the touch project supplies the phone touchscreen');
  await page.setViewportSize({ width: 390, height: 844 });
  await enterAtrium(page);
  for (const id of ['trace-return', 'dest-exchange', 'dest-tomorrow', 'dest-office-return']) {
    await tapButton(page, action(page, id));
  }
  await expect(atrium(page)).toHaveAttribute('data-phase', 'returned');
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
});

test('reduced motion and chosen text mode keep the same route controls', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterAtrium(page);
  await expect(atrium(page)).toHaveAttribute('data-reduced-motion', 'true');
  await expect(atrium(page)).toHaveAttribute('data-mode', 'text');
  await solveCircuit(page);
  await expect(atrium(page).locator('.ga-text-scene')).toBeVisible();
});

test('unsupported WebGL uses the room text scene without changing its exit or actions', async ({ page }) => {
  await disableWebGL(page);
  await page.goto('/great-atrium');
  await expect(atrium(page)).toBeVisible();
  await expect(atrium(page)).toHaveAttribute('data-mode', 'text');
  await expect(atrium(page).locator('.ga-text-scene')).toBeVisible();
  await expect(atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' })).toBeVisible();
  await solveCircuit(page);
});

test('context loss during a leg keeps the phase and Retry 3D returns to the same sheet', async ({ page }) => {
  await enterAtrium(page, false);
  await action(page, 'trace-return').click();
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.ga-canvas canvas');
    canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await expect(atrium(page)).toHaveAttribute('data-mode', 'text');
  await expect(atrium(page).getByTestId('ga-retry-3d')).toBeVisible();
  await atrium(page).getByTestId('ga-retry-3d').click();
  await expect(atrium(page)).toHaveAttribute('data-mode', 'visual');
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await correctLeg(page, 0);
});

test('Tomorrow overflow receives focus and returns it to its opener', async ({ page }) => {
  await enterAtrium(page);
  await action(page, 'trace-return').click();
  await correctLeg(page, 0);
  await correctLeg(page, 1);

  const more = atrium(page).getByTestId('ga-more-actions');
  await more.click();
  await expect(atrium(page).getByRole('region', { name: 'More actions' })).toBeVisible();
  await expect(atrium(page).getByRole('heading', { name: 'More actions' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(atrium(page).getByTestId('ga-more-actions')).toBeFocused();
  for (const leg of [1, 2]) {
    await expect(atrium(page).getByTestId(`ga-line-${leg}`)).toBeAttached();
  }
});

for (const side of ['left', 'right'] as const) {
  test(`${side} side of the in-room exit leaves every overlay`, async ({ page }) => {
    await enterAtrium(page);
    const leave = atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' });
    const bounds = await leave.boundingBox();
    expect(bounds).not.toBeNull();
    if (!bounds) throw new Error('The Atrium exit has no visible bounds.');
    await leave.click({ position: { x: side === 'left' ? 8 : bounds.width - 8, y: bounds.height / 2 } });
    await expect(atrium(page)).toHaveCount(0);
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');
  });
}

test('the text layout reflows at 200 percent without sideways scrolling', async ({ page }) => {
  await enterAtrium(page);
  await page.evaluate(() => { document.documentElement.style.zoom = '200%'; });
  const layout = await atrium(page).evaluate((room) => ({
    viewport: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    outside: [...room.querySelectorAll<HTMLElement>('button:not([disabled])')].some((button) => {
      if (button.getClientRects().length === 0 || getComputedStyle(button).visibility === 'hidden') return false;
      const box = button.getBoundingClientRect();
      return box.left < -0.5 || box.right > document.documentElement.clientWidth + 0.5;
    }),
  }));
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewport);
  expect(layout.outside).toBe(false);
});
