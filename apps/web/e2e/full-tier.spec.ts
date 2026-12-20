import { expect, test } from '@playwright/test';
import { door, expectSpine, site } from './helpers.ts';
import { productionOpenRoomIds } from '../playwright-room-selection.ts';


/**
 * The test browser renders in software, which the site detects and answers with its lite tier: no
 * finishing stack, no atmosphere. Visitors on real GPUs get the full tier, so every suite that only
 * ever saw the lite tier missed what the stack changes. `?quality=high` forces the full tier here.
 *
 * Guards a real failure: the Office waits for two frames the visitor has seen before it opens, and
 * on the full tier the scene is drawn offscreen into the stack's buffer first, so it never opened.
 */
test.describe('the full rendering tier', () => {
  test.setTimeout(120_000);

  for (const path of ['/certification-office', '/', '/the-exchange', '/outline-room', '/great-atrium', '/apartment']) {
    test(`opens ${path} with the finishing stack mounted`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${path}?quality=high`);
      const site = page.locator('.tqw-site');
      if (path === '/') await expect(site).toHaveAttribute('data-spine', /entrance|corridor/, { timeout: 60_000 });
      else await expect(site).toHaveAttribute('data-spine', 'chamber', { timeout: 60_000 });
      if (path === '/the-exchange') {
        const stage = page.locator('.tqw-exchange-canvas');
        await expect(stage).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
        await expect(page.locator('.tqw-exchange-canvas canvas')).toHaveAttribute('data-baked', 'exchange', { timeout: 60_000 });
      }
      if (path === '/apartment') {
        await expect(page.locator('.tqw-apartment')).toHaveAttribute('data-room-ready', 'true', { timeout: 60_000 });
        await expect(page.locator('.tqw-apartment-canvas')).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
      }
      expect(errors).toEqual([]);
    });
  }

  for (const room of [
    { title: 'The Apartment', path: '/apartment', ready: '.tqw-apartment-canvas' },
    { title: 'The Exchange', path: '/the-exchange', ready: '.tqw-exchange-canvas' },
  ]) {
    test(`opens ${room.title} through its corridor door`, { tag: '@extended' }, async ({ page }) => {
      await page.goto('/?quality=high');
      await expectSpine(page, 'entrance');
      await page.evaluate(() => window.scrollTo(0, window.innerHeight * 2.6));
      await expectSpine(page, 'corridor');
      await page.getByRole('link', { name: 'Enter The Quiet Works' }).click();
      await expect(site(page)).toHaveAttribute('data-engaged', 'true');

      await door(page, room.title, 'open').focus();
      await page.keyboard.press('Enter');
      await expectSpine(page, 'chamber');
      await expect(page).toHaveURL(new RegExp(room.path));
      await expect(page.locator('.tqw-chamber-host')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
      await expect(page.locator(room.ready)).toBeVisible();
    });
  }

});

/**
 * A visitor reads the corridor lamps as an access cue (ADR 0001). The production registry now opens
 * every room; the authored fixture still checks that only its released set receives those lights.
 */
test('lights the lamp and the seam on released rooms only', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?quality=high');
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 2.6));
  await expectSpine(page, 'corridor');
  await page.getByRole('link', { name: 'Enter The Quiet Works' }).click();
  await expect(site(page)).toHaveAttribute('data-engaged', 'true');
  await expect.poll(() => page.evaluate(() => {
    const hook = (window as Window & { __tqwA1?: { scene: { getObjectByName(name: string): unknown } } }).__tqwA1;
    return Boolean(hook?.scene.getObjectByName('OutlineDoorLeafLeft'));
  }), { timeout: 60_000 }).toBe(true);
  const lit = await page.evaluate(() => {
    const hook = (window as Window & { __tqwA1?: { scene: { traverse(visit: (object: { name: string }) => void): void } } }).__tqwA1;
    const names: string[] = [];
    hook?.scene.traverse((object) => {
      if (object.name.startsWith('open-door-lamp:') || object.name.startsWith('door-seam:')) names.push(object.name);
    });
    return names.sort();
  });
  expect(lit).toEqual([
    ...productionOpenRoomIds.map((id) => `door-seam:${id}`),
    ...productionOpenRoomIds.map((id) => `open-door-lamp:${id}`),
  ].sort());
});
