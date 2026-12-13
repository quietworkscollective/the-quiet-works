import { expect, type Locator, type Page } from '@playwright/test';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import type { Destination } from '../src/chambers/great-atrium/contract.ts';
import { closeMenu, openMenu } from './helpers.ts';
import { sceneTimeout } from './timeouts.ts';

export const atrium = (page: Page): Locator => page.getByTestId('ga-room');
export const action = (page: Page, id: string): Locator => atrium(page).getByTestId(`ga-action-${id}`);

const LEG = [
  { phase: 'office', destination: 'exchange', source: 'memo-onward', next: 'exchange' },
  { phase: 'exchange', destination: 'tomorrow', source: 'ticket-inbound', next: 'tomorrow' },
  { phase: 'tomorrow', destination: 'office-return', source: 'ticket-return', next: 'returned' },
] as const;

const DESTINATION_IDS: readonly Destination[] = ['exchange', 'tomorrow', 'office-return'];
const SOURCE_IDS = ['memo-onward', 'ticket-inbound', 'ticket-return'] as const;

export async function enterAtrium(page: Page, text = true): Promise<void> {
  await page.goto(text ? '/great-atrium?mode=text' : '/great-atrium');
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'chamber');
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'great-atrium');
  await expect(atrium(page)).toBeVisible();
  await expect(page.locator('.tqw-chamber-host')).toHaveAttribute('data-ready', 'true', {
    timeout: sceneTimeout(60_000),
  });
}

export async function mute(page: Page): Promise<void> {
  const menu = await openMenu(page);
  const sound = menu.getByRole('button', { name: 'Sound', exact: true });
  if (await sound.getAttribute('aria-pressed') === 'true') await sound.click();
  await closeMenu(page);
  await expect(atrium(page)).toHaveAttribute('data-muted', 'true');
}

export async function selectObject(page: Page, id: string): Promise<void> {
  await atrium(page).getByTestId('ga-room-control-objects').click();
  await atrium(page).getByTestId(`ga-object-${id}`).click();
  await expect(atrium(page)).toHaveAttribute('data-object', id);
}

export async function closePanel(page: Page): Promise<void> {
  await atrium(page).getByTestId('ga-close').click();
  await expect(atrium(page).getByTestId('ga-reader')).toHaveCount(0);
  await expect(atrium(page).getByTestId('ga-objects')).toHaveCount(0);
  await expect(atrium(page).getByTestId('ga-archive')).toHaveCount(0);
}

export async function readAction(page: Page, id: string): Promise<void> {
  await action(page, id).click();
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-busy', 'false');
  await closePanel(page);
}

export async function correctLeg(page: Page, index: 0 | 1 | 2, key?: 'Enter' | 'Space'): Promise<void> {
  const leg = LEG[index];
  const button = action(page, `dest-${leg.destination}`);
  if (key) {
    await button.focus();
    await page.keyboard.press(key);
  } else {
    await button.click();
  }
  await expect(atrium(page)).toHaveAttribute('data-phase', leg.next);
  await expect(atrium(page).getByTestId('ga-source-used')).toHaveText(COPY.source[SOURCE_IDS[index]]);
}

export async function solveCircuit(page: Page, key?: 'Enter' | 'Space'): Promise<void> {
  if (await atrium(page).getAttribute('data-phase') === 'parked') {
    const start = action(page, 'trace-return');
    if (key) {
      await start.focus();
      await page.keyboard.press(key);
    } else {
      await start.click();
    }
  }
  await expect(atrium(page)).toHaveAttribute('data-phase', 'office');
  await correctLeg(page, 0, key);
  await correctLeg(page, 1, key);
  await correctLeg(page, 2, key);
  await expect(atrium(page).getByTestId('ga-result').locator('p')).toHaveCount(2);
}

export async function wrongStopsAtEveryLeg(page: Page): Promise<void> {
  for (let index = 0; index < LEG.length; index += 1) {
    const leg = LEG[index]!;
    await expect(atrium(page)).toHaveAttribute('data-phase', leg.phase);
    await expect(atrium(page).getByTestId('ga-source-current')).toContainText(COPY.source[leg.source]);
    for (const destination of DESTINATION_IDS.filter((id) => id !== leg.destination)) {
      await action(page, `dest-${destination}`).click();
      await expect(atrium(page)).toHaveAttribute('data-phase', leg.phase);
      await expect(atrium(page).getByTestId('ga-caption')).toHaveText(COPY.caption.wrongStop);
      await expect(atrium(page).getByTestId('ga-printed-destination')).toHaveText(COPY.verb[`dest-${leg.destination}`]);
      await expect(atrium(page).getByTestId('ga-source-current')).toContainText(COPY.source[leg.source]);
    }
    await correctLeg(page, index as 0 | 1 | 2);
  }
}

export async function tapButton(page: Page, button: Locator): Promise<void> {
  // The text page scrolls, and a raw touchscreen tap lands only inside the viewport.
  await button.scrollIntoViewIfNeeded();
  const bounds = await button.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The Atrium touch target has no visible bounds.');
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}
