import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { chamberById } from '@tqw/engine';
import { measureAssetBudgets } from '../scripts/asset-budgets.mjs';
import { apartment, enterApartment, expectLeaveVisible } from './apartment-helpers.ts';
import { door, expectSpine, openMenu, site } from './helpers.ts';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILDS = ['dist', 'dist-authored'].map((name) => path.join(WEB_ROOT, name));
const APARTMENT = chamberById('apartment');

async function servedBuild(page: Page): Promise<{ dist: string; manifest: string } | null> {
  const served = await (await page.request.get('/index.html')).text();
  for (const dist of BUILDS) {
    const index = path.join(dist, 'index.html');
    const manifest = path.join(dist, '.vite', 'manifest.json');
    if (existsSync(index) && existsSync(manifest) && readFileSync(index, 'utf8') === served) return { dist, manifest };
  }
  return null;
}

test.describe('Apartment release', () => {
  test.setTimeout(180_000);

  test('the public direct and text routes, door, Notice 000 and generated surfaces name the open room', async ({ page, request }) => {
    const htmlResponse = await request.get('/apartment');
    expect(htmlResponse.ok()).toBe(true);
    const html = await htmlResponse.text();
    const canonical = 'https://unheld.space/apartment';
    expect(html).toContain(`<link rel="canonical" data-route-canonical href="${canonical}" />`);
    expect(html).toContain('<meta name="robots" data-route-robots content="index, follow" />');
    expect(html).toContain(`<h1>${APARTMENT.title}</h1>`);
    expect(html).toContain(APARTMENT.doorDescription);

    const markdownResponse = await request.get('/apartment.md');
    expect(markdownResponse.headers()['content-type']).toContain('text/markdown');
    expect(await markdownResponse.text()).toContain(`# ${APARTMENT.title}`);
    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.ok()).toBe(true);
    expect(await sitemap.text()).toContain(canonical);

    for (const route of ['/llms.txt', '/skill.md']) {
      const text = await (await request.get(route)).text();
      const openRooms = text.match(/## Open rooms\s*\n([\s\S]*?)(?=\n## |$)/)?.[1] ?? '';
      const entry = openRooms.split(/\r?\n/).find((line) => line.startsWith(`- [${APARTMENT.title}](`)) ?? '';
      expect(entry).toContain(APARTMENT.title);
      expect(entry).toContain(APARTMENT.doorDescription);
      expect(entry).not.toMatch(/not yet open/i);
    }
    const fullText = await (await request.get('/llms-full.txt')).text();
    expect(fullText).toContain(`# ${APARTMENT.title}`);
    expect(fullText).toContain(`${APARTMENT.title}, open the door`);
    expect(fullText).not.toMatch(/The Apartment, not yet open/i);

    await page.goto('/?mode=text');
    const textDoor = door(page, APARTMENT.title, 'open');
    await expect(textDoor).toBeVisible();
    await textDoor.click();
    await expect(apartment(page)).toHaveAttribute('data-mode', 'text');
    await expect(page).toHaveURL(/\/apartment\?mode=text$/);
    await expectLeaveVisible(page);

    await page.goto('/');
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Notice board', exact: true }).click();
    const board = page.getByRole('dialog', { name: 'Notice board' });
    const clipping = board.locator('.tqw-clipping').filter({ hasText: APARTMENT.clipping.headline });
    await expect(clipping.locator('.tqw-clipping__headline')).toHaveText(APARTMENT.clipping.headline);
    await expect(clipping.locator('.tqw-clipping__dek')).toHaveText(APARTMENT.clipping.dek);
    await expect(clipping.locator('.tqw-clipping__dateline')).toHaveText(APARTMENT.clipping.dateline);
    await clipping.getByRole('button', { name: `Go in: ${APARTMENT.title}` }).click();
    await expect(apartment(page)).toBeVisible();
    await expect(page).toHaveURL(/\/apartment$/);
    await expectLeaveVisible(page);
  });

  test('@production loads the lazy Apartment graph under CSP without fetching a standalone model or exposing probes', async ({ page, baseURL }, testInfo) => {
    const build = await servedBuild(page);
    test.skip(!build, 'the production artifact and manifest are required for the release graph check');
    const budget = measureAssetBudgets(build!.dist);
    const apartmentBudget = budget.apartmentColdVisit;
    expect(apartmentBudget.gzipBytes).toBeLessThanOrEqual(3_000_000);
    const graphPaths = new Set([...apartmentBudget.files].map((file) => `/${file}`));
    const manifest = JSON.parse(readFileSync(build!.manifest, 'utf8')) as Record<string, { file: string }>;
    const entry = manifest['src/chambers/apartment/index.ts'];
    expect(entry?.file).toBeTruthy();

    await page.addInitScript(() => {
      const target = window as Window & { __releaseCspViolations?: string[] };
      target.__releaseCspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        target.__releaseCspViolations?.push(`${event.violatedDirective}:${event.blockedURI}`);
      });
    });
    const requests: string[] = [];
    const refused: string[] = [];
    const consoleErrors: string[] = [];
    const origin = new URL(baseURL!).origin;
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('request', (request) => {
      const url = new URL(request.url());
      // Blob URLs inherit the page origin but are not server requests or files in the build graph.
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin) requests.push(url.pathname);
    });
    page.on('requestfailed', (request) => refused.push(new URL(request.url()).pathname));
    await enterApartment(page);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as Window & { __releaseCspViolations?: string[] }).__releaseCspViolations ?? [])).toEqual([]);
    expect(refused).toEqual([]);
    expect(requests).toContain(`/${entry!.file}`);
    expect(consoleErrors.filter((message) => message.includes('Stale bake:'))).toEqual([]);
    const lightmapRequested = requests.some((request) => /(?:^|\/)apartment-[0-9]+-[\w-]+\.webp$/.test(request));
    expect(lightmapRequested).toBe(true);
    await expect(page.getByTestId('ap-canvas').locator('canvas')).toHaveAttribute('data-baked', 'apartment');
    expect(requests.some((request) => /apartment-runtime\.glb(?:\.gz)?$/.test(request))).toBe(false);
    expect(requests.some((request) => /(?:^|\/)(?:draco_(?:decoder|wasm_wrapper)|basis_(?:transcoder|encoder)|ktx2(?:_transcoder)?)(?:-[^/]+)?\.(?:js|wasm)$/i.test(request))).toBe(false);
    for (const atlas of ['room-base', 'room-orm', 'fittings-base', 'fittings-orm']) {
      expect(requests.some((request) => new RegExp(`(?:^|/)atlas-apartment-${atlas}-[\\w-]+\\.webp$`).test(request))).toBe(true);
    }
    const outsideGraph = requests.filter((request) => !graphPaths.has(request) && request !== '/apartment' && request !== '/favicon.svg');
    expect(outsideGraph).toEqual([]);

    const probes = await page.evaluate(() => Object.keys(window).filter((key) => /^__(?:tqw)?apartment/i.test(key)));
    expect(probes).toEqual([]);
    await expect(page.getByTestId('ap-test-measurements')).toHaveCount(0);
    await testInfo.attach('apartment-production-graph', {
      body: JSON.stringify({ gzipBytes: apartmentBudget.gzipBytes, files: [...apartmentBudget.files], requests, outsideGraph, refused }, null, 2),
      contentType: 'application/json',
    });
  });

  test('Menu return and room Leave each restore the public corridor', async ({ page }) => {
    await enterApartment(page, { text: true });
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Return to the corridor', exact: true }).click();
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');

    await enterApartment(page, { text: true });
    await expectLeaveVisible(page);
    await page.getByTestId('ap-room-control-leave').click();
    await expect(apartment(page)).toHaveCount(0);
    await expect(page.locator('.tqw-site')).toHaveAttribute('data-spine', 'corridor');
  });

  test('keeps the public door on its threshold until the high-tier bake atlas is ready', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=high');
    await expectSpine(page, 'entrance');
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 2.6));
    await expectSpine(page, 'corridor');
    await page.getByRole('link', { name: 'Enter The Quiet Works' }).click();
    await expect(site(page)).toHaveAttribute('data-engaged', 'true');

    let lightmapRequested = false;
    let releaseLightmap: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { releaseLightmap = resolve; });
    let releaseHandled: (() => void) | undefined;
    const firstLightmapHandled = new Promise<void>((resolve) => { releaseHandled = resolve; });
    const lightmapPath = /\/apartment-[0-9]+-[\w-]+\.webp$/;
    await page.route(lightmapPath, async (route) => {
      if (lightmapRequested) {
        await route.continue();
        return;
      }
      lightmapRequested = true;
      await held;
      try {
        await route.continue();
      } finally {
        releaseHandled?.();
      }
    });
    try {
      await door(page, APARTMENT.title, 'open').focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => lightmapRequested, { timeout: 30_000 }).toBe(true);
      await expect(site(page)).toHaveAttribute('data-spine', 'threshold');
      await expect(site(page)).toHaveAttribute('data-chamber', 'apartment');
      await expect(apartment(page)).toHaveAttribute('data-room-ready', 'false');
      const staging = page.locator('.tqw-chamber-preload');
      await expect(staging).toHaveAttribute('data-seam', 'false');
      await expect(staging).toHaveAttribute('data-ready', 'false');
      await expect(staging).toHaveAttribute('aria-hidden', 'true');
      await expect(staging).toHaveAttribute('inert');
      await expect(page.locator('.tqw-chamber-host')).toHaveCount(0);
      await expect(page.locator('.tqw-seam-veil')).toHaveCount(0);
      await page.waitForTimeout(500);
      await expect(site(page)).toHaveAttribute('data-spine', 'threshold');
      releaseLightmap?.();
      await expectSpine(page, 'chamber');
      await expect(page.locator('.tqw-chamber-host')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
      expect(errors).toEqual([]);
    } finally {
      releaseLightmap?.();
      if (lightmapRequested) await firstLightmapHandled;
      await page.unroute(lightmapPath);
    }
  });
});
