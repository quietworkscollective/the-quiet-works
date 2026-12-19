import { expect, type Locator, type Page } from '@playwright/test';
import { closeMenu, openMenu } from './helpers.ts';
import { sceneTimeout } from './timeouts.ts';

export const apartment = (page: Page): Locator => page.getByTestId('ap-room');
export const scene = (page: Page): Locator => apartment(page).getByTestId('ap-scene');
export const canvasHost = (page: Page): Locator => apartment(page).getByTestId('ap-canvas');
export const canvas = (page: Page): Locator => canvasHost(page).locator('canvas');
export const action = (page: Page, verb: string): Locator => apartment(page).getByTestId(`ap-action-${verb}`);
export const control = (page: Page, id: string): Locator => page.getByTestId(`ap-room-control-${id}`);
export const station = (page: Page, id: string): Locator => apartment(page).getByTestId(`ap-station-${id}`);
export const object = (page: Page, id: string): Locator => apartment(page).getByTestId(`ap-object-${id}`);
export const hit = (page: Page, part: string): Locator => apartment(page).getByTestId(`ap-hit-${part}`);
export const found = (page: Page, record: string): Locator => apartment(page).getByTestId(`ap-found-${record}`);
export const filing = (page: Page, record: string): Locator => apartment(page).getByTestId(`ap-filing-${record}`);

export async function enterApartment(page: Page, options: { text?: boolean; clearProgress?: boolean } = {}): Promise<void> {
  if (options.clearProgress) {
    await page.goto('/?mode=text');
    await page.evaluate(() => localStorage.removeItem('unheld.v1'));
  }
  const query = options.text ? '?mode=text' : '';
  await page.goto(`/apartment${query}`);
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'chamber', { timeout: sceneTimeout(60_000) });
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'apartment');
  await expect(apartment(page)).toBeVisible();
  await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true', { timeout: sceneTimeout(60_000) });
  if (options.text) await expect(apartment(page).getByTestId('ap-diagram')).toBeVisible();
  else await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true', { timeout: sceneTimeout(60_000) });
  await expectLeaveVisible(page);
}

export async function muteApartment(page: Page): Promise<void> {
  const menu = await openMenu(page);
  const sound = menu.getByRole('button', { name: 'Sound', exact: true });
  if (await sound.getAttribute('aria-pressed') === 'true') await sound.click();
  await closeMenu(page);
  await expect(apartment(page)).toHaveAttribute('data-muted', 'true');
}

export async function expectLeaveVisible(page: Page): Promise<void> {
  await expect(control(page, 'leave')).toBeVisible();
}

export async function openArchive(page: Page): Promise<void> {
  await control(page, 'archive').click();
  await expect(apartment(page).getByTestId('ap-archive')).toBeVisible();
  await expectLeaveVisible(page);
}

export async function selectObject(page: Page, id: string): Promise<void> {
  await control(page, 'objects').click();
  await expect(apartment(page).getByTestId('ap-objects')).toBeVisible();
  await object(page, id).click();
  await expect(apartment(page)).toHaveAttribute('data-object', id);
}

export async function closeSheet(page: Page): Promise<void> {
  const close = control(page, 'close');
  await expect(close).toBeVisible();
  await close.click();
  await expect(apartment(page).getByTestId('ap-sheet')).toHaveCount(0);
  await expectLeaveVisible(page);
}

export async function waitForMotion(page: Page): Promise<void> {
  await expect(scene(page)).toHaveAttribute('data-motion', 'false', { timeout: sceneTimeout(15_000) });
}

export async function tapButton(page: Page, button: Locator): Promise<void> {
  await button.scrollIntoViewIfNeeded();
  const bounds = await button.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error('The Apartment touch target has no visible bounds.');
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}
