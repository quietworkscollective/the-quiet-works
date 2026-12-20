import { expect, test } from '@playwright/test';
import { apartment, canvas, canvasHost, scene, station } from './apartment-helpers.ts';

test.describe('Apartment bake light binding', () => {
  test.setTimeout(180_000);

  test('binds from the Kitchen frame without a stale bake', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    let releaseAtlases: (() => void) | undefined;
    let markAtlasRequested: (() => void) | undefined;
    let atlasRequests = 0;
    const heldAtlases = new Promise<void>((resolve) => { releaseAtlases = resolve; });
    const firstAtlasRequested = new Promise<void>((resolve) => { markAtlasRequested = resolve; });
    const atlasPath = /\/atlas-apartment-[\w-]+\.webp$/;
    await page.route(atlasPath, async (route) => {
      atlasRequests += 1;
      markAtlasRequested?.();
      await heldAtlases;
      await route.continue();
    });

    try {
      await page.goto('/apartment');
      await expect(apartment(page)).toBeVisible();
      await firstAtlasRequested;
      await station(page, 'kitchen').click();
      await expect(apartment(page)).toHaveAttribute('data-station', 'kitchen');
      await expect(scene(page)).toHaveAttribute('data-frame', 'kitchen');

      releaseAtlases?.();
      await expect(apartment(page)).toHaveAttribute('data-room-ready', 'true', { timeout: 60_000 });
      await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true', { timeout: 60_000 });
      expect(atlasRequests).toBeGreaterThan(0);
      expect(consoleErrors.filter((message) => message.includes('Stale bake:'))).toEqual([]);
      await expect(canvas(page)).toHaveAttribute('data-baked', 'apartment');
    } finally {
      releaseAtlases?.();
      await page.unroute(atlasPath);
    }
  });
});
