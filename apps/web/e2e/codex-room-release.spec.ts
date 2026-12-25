import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { chamberById } from '@tqw/engine';
import { CODEX_ROOM_COLD_TARGET_BYTES, measureAssetBudgets } from '../scripts/asset-budgets.mjs';
import { codexViewport, canvas, canvasHost, control, enterCodexRoom, expectLeaveVisible, room } from './codex-room-helpers.ts';
import { activateDoor, door, expectSpine, openMenu, site } from './helpers.ts';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILDS = ['dist', 'dist-authored'].map((name) => path.join(WEB_ROOT, name));
const CODEX = chamberById('codex-room');

async function servedBuild(page: Page): Promise<{ dist: string; manifest: string }> {
  const served = await (await page.request.get('/index.html')).text();
  for (const dist of BUILDS) {
    const index = path.join(dist, 'index.html');
    const manifest = path.join(dist, '.vite', 'manifest.json');
    if (existsSync(index) && existsSync(manifest) && readFileSync(index, 'utf8') === served) return { dist, manifest };
  }
  throw new Error('The Codex Room production assertion requires the exact served build and Vite manifest.');
}

test.use(codexViewport);

test.describe('Codex Room public release', () => {
  test.setTimeout(180_000);

  test('open direct and text routes, notice and corridor door use the public catalogue', async ({ page }) => {
    expect(CODEX.status).toBe('open');
    expect(CODEX.slug).toBe('codex-room');
    expect(CODEX.findings).toEqual({ papers: 3, secrets: 0 });

    await page.goto('/?mode=text');
    const codexDoor = door(page, CODEX.title, 'open');
    await expect(codexDoor).toBeVisible();
    await codexDoor.click();
    await expect(room(page)).toHaveAttribute('data-mode', 'text');
    await expect(page).toHaveURL(/\/codex-room\?mode=text$/);
    await expect(room(page).getByTestId('cr-diagram')).toBeVisible();
    await expectLeaveVisible(page);

    await page.goto('/');
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('.tqw-game__window')).toHaveAttribute('data-engaged', 'false');
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Notice board', exact: true }).click();
    const board = page.getByRole('dialog', { name: 'Notice board' });
    const clipping = board.locator('.tqw-clipping').filter({ hasText: CODEX.clipping.headline });
    await expect(clipping.locator('.tqw-clipping__headline')).toHaveText(CODEX.clipping.headline);
    await expect(clipping.locator('.tqw-clipping__dek')).toHaveText(CODEX.clipping.dek);
    await expect(clipping.locator('.tqw-clipping__dateline')).toHaveText(CODEX.clipping.dateline);
    await clipping.getByRole('button', { name: `Go in: ${CODEX.title}` }).click();
    await expect(room(page)).toBeVisible();
    await expect(page.locator('.tqw-game__window')).toHaveAttribute('data-engaged', 'true');
    await expect(page).toHaveURL(/\/codex-room$/);
    await expectLeaveVisible(page);

    await control(page, 'leave').click();
    await expectSpine(page, 'corridor');
    await expect(door(page, CODEX.title, 'open')).toBeFocused();
  });

  test('production HTML, Markdown and generated discovery surfaces publish an indexable route', { tag: '@production' }, async ({ request, browser, page, baseURL }) => {
    const htmlResponse = await request.get('/codex-room');
    expect(htmlResponse.ok()).toBe(true);
    const html = await htmlResponse.text();
    const canonical = 'https://unheld.space/codex-room';
    expect(html).toContain(`<link rel="canonical" data-route-canonical href="${canonical}" />`);
    expect(html).toContain('<meta name="robots" data-route-robots content="index, follow" />');
    expect(html).toContain(`<h1>${CODEX.title}</h1>`);
    expect(html).toContain(CODEX.doorDescription);
    expect(html).toContain('application/ld+json');

    const markdownResponse = await request.get('/codex-room.md');
    expect(markdownResponse.headers()['content-type']).toContain('text/markdown');
    const markdown = await markdownResponse.text();
    expect(markdown).toContain(`# ${CODEX.title}`);
    expect(markdown).toContain(CODEX.doorDescription);

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.ok()).toBe(true);
    expect(await sitemap.text()).toContain(canonical);
    for (const route of ['/llms.txt', '/llms-full.txt', '/skill.md']) {
      const text = await (await request.get(route)).text();
      expect(text).toContain(CODEX.title);
      expect(text).toContain('/codex-room');
      expect(text).not.toMatch(/The Codex Room, not yet open/i);
    }

    const reading = await browser.newPage({ javaScriptEnabled: false, viewport: page.viewportSize() });
    try {
      await reading.goto(new URL('/codex-room', baseURL).href);
      const fallback = reading.locator('#static-content');
      await expect(fallback.getByRole('heading', { level: 1, name: CODEX.title })).toBeVisible();
      await expect(fallback.getByText(CODEX.doorDescription, { exact: true }).first()).toBeVisible();
      await expect(fallback.locator('script[type="module"]')).toHaveCount(0);
      await expect(fallback.getByRole('navigation', { name: 'Doors' }).getByRole('link', { name: `${CODEX.title}, open the door` })).toBeVisible();
    } finally {
      await reading.close();
    }
  });

  test('production CSP, baked model, route graph, cleanup and reload all remain intact', { tag: '@production' }, async ({ page, baseURL }, testInfo) => {
    const build = await servedBuild(page);
    const budget = measureAssetBudgets(build.dist);
    expect(budget.codexRoomColdVisit.gzipBytes).toBeLessThanOrEqual(3_000_000);
    const routePaths = new Set([...budget.codexRoomColdVisit.files].map((file) => `/${file}`));
    const manifest = JSON.parse(readFileSync(build.manifest, 'utf8')) as Record<string, { file: string }>;
    const entry = manifest['src/chambers/codex-room/index.ts'];
    expect(entry?.file).toBeTruthy();

    await page.addInitScript(() => {
      const target = window as Window & { __tqwPolicyViolations?: string[] };
      target.__tqwPolicyViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        target.__tqwPolicyViolations?.push(`${event.violatedDirective}:${event.blockedURI}`);
      });
    });
    const requests: string[] = [];
    const decoderFallbackRequests: string[] = [];
    const refused: string[] = [];
    const origin = new URL(baseURL!).origin;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/(?:^|\/)(?:draco_(?:decoder|wasm_wrapper)(?:_gltf)?|basis_transcoder|ktx2_transcoder)\.(?:js|wasm)$/i.test(url.pathname)) {
        decoderFallbackRequests.push(url.pathname);
      }
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin) requests.push(url.pathname);
    });
    page.on('requestfailed', (request) => refused.push(new URL(request.url()).pathname));
    await enterCodexRoom(page);
    await expect(room(page)).toHaveAttribute('data-mode', 'visual');
    await expect(canvas(page)).toHaveCount(1);
    await expect(canvas(page)).toHaveAttribute('data-baked', 'codex-room');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as Window & { __tqwPolicyViolations?: string[] }).__tqwPolicyViolations ?? [])).toEqual([]);
    expect(refused).toEqual([]);
    expect(requests).toContain(`/${entry!.file}`);
    expect(requests.some((path) => /(?:codex-room|rig).*\.(?:glb(?:\.gz)?|json)$/i.test(path))).toBe(false);
    expect(decoderFallbackRequests).toEqual([]);
    expect(requests.some((path) => /^\/assets\/codex-room-\d+-[\w-]+\.webp$/i.test(path))).toBe(true);
    const outsideGraph = requests.filter((path) => !routePaths.has(path) && path !== '/codex-room' && path !== '/favicon.svg');
    expect(outsideGraph).toEqual([]);
    const probes = await page.evaluate(() => Object.keys(window).filter((key) => /^__(?:codexRoomVisual|tqwCodexRoom)/i.test(key)));
    expect(probes).toEqual([]);

    const resources = await page.evaluate(() => performance.getEntriesByType('resource').map((entry) => ({
      name: new URL(entry.name).pathname,
      duration: entry.duration,
      transferSize: 'transferSize' in entry ? entry.transferSize : 0,
    })));
    await testInfo.attach('codex-room-production-route-graph', {
      body: JSON.stringify({
        coldRouteGzipBytes: budget.codexRoomColdVisit.gzipBytes,
        targetBytes: CODEX_ROOM_COLD_TARGET_BYTES,
        limitBytes: 3_000_000,
        files: [...budget.codexRoomColdVisit.files],
        requests,
        outsideGraph,
        refused,
        resources,
      }, null, 2),
      contentType: 'application/json',
    });

    await control(page, 'leave').click();
    await expect(room(page)).toHaveCount(0);
    await expect(site(page)).toHaveAttribute('data-spine', 'corridor');
    await page.goto('/codex-room');
    await expect(room(page)).toHaveAttribute('data-room-ready', 'true');
    await expect(canvasHost(page)).toHaveAttribute('data-frame-ready', 'true');
    await expect(canvas(page)).toHaveAttribute('data-baked', 'codex-room');
    await expectLeaveVisible(page);
  });

  test('Back, Menu and Leave return from the public chamber to the corridor', async ({ page }) => {
    await page.goto('/?mode=text');
    await door(page, CODEX.title, 'open').click();
    await expect(room(page)).toBeVisible();
    await page.goBack();
    await expectSpine(page, 'corridor');

    await activateDoor(page, CODEX.title, 'open');
    await expect(room(page)).toBeVisible();
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Return to the corridor', exact: true }).click();
    await expectSpine(page, 'corridor');

    await activateDoor(page, CODEX.title, 'open');
    await expect(room(page)).toBeVisible();
    await expectLeaveVisible(page);
    await control(page, 'leave').click();
    await expectSpine(page, 'corridor');
    await expect(door(page, CODEX.title, 'open')).toBeFocused();
  });
});
