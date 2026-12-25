import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { chamberById } from '@tqw/engine';
import { COPY } from '../src/chambers/great-atrium/copy.ts';
import { measureAssetBudgets } from '../scripts/asset-budgets.mjs';
import { action, atrium, enterAtrium, readAction, selectObject, solveCircuit } from './great-atrium-helpers.ts';
import { activateDoor, door, openMenu, expectSpine } from './helpers.ts';
import { sceneTimeout } from './timeouts.ts';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
// The production config serves dist; the released-authored config serves dist-authored, a separate
// build with its own file hashes. The manifest checks must read the build that is actually served.
const BUILDS = ['dist', 'dist-authored'].map((name) => path.join(WEB_ROOT, name));

async function servedBuild(page: Page): Promise<{ dist: string; manifest: string } | null> {
  const served = await (await page.request.get('/index.html')).text();
  for (const dist of BUILDS) {
    const index = path.join(dist, 'index.html');
    const manifest = path.join(dist, '.vite', 'manifest.json');
    if (existsSync(index) && existsSync(manifest) && readFileSync(index, 'utf8') === served) return { dist, manifest };
  }
  return null;
}
const ATRIUM = chamberById('great-atrium');

test('the open corridor door, Notice 003 and direct address all enter the Atrium', async ({ page }) => {
  await page.goto('/?mode=text');
  // Text mode has no walk from the hero: the corridor is the prose under its own heading.
  await expect(page.getByRole('heading', { level: 1, name: 'The corridor' })).toBeVisible();
  await expect(door(page, ATRIUM.title, 'open')).toBeVisible();
  await door(page, ATRIUM.title, 'open').click();
  await expect(atrium(page)).toBeVisible();
  await expect(page).toHaveURL(/\/great-atrium\?mode=text$/);

  await page.goto('/');
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Notice board', exact: true }).click();
  const board = page.getByRole('dialog', { name: 'Notice board' });
  await expect(board).toContainText(COPY['notice-003.dek']);
  await board.getByRole('button', { name: `Go in: ${ATRIUM.title}` }).click();
  await expect(atrium(page)).toBeVisible();
  await expect(page).toHaveURL(/\/great-atrium$/);

  await page.goto('/great-atrium?mode=text');
  await expect(atrium(page)).toHaveAttribute('data-phase', 'parked');
});

test('Back and Menu return to the corridor, and the room exit restores door focus', async ({ page }) => {
  await page.goto('/?mode=text');
  await door(page, ATRIUM.title, 'open').click();
  await expect(atrium(page)).toBeVisible();
  await page.goBack();
  await expectSpine(page, 'corridor');

  await activateDoor(page, ATRIUM.title, 'open');
  await expect(atrium(page)).toBeVisible();
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Return to the corridor', exact: true }).click();
  await expectSpine(page, 'corridor');

  const target = door(page, ATRIUM.title, 'open');
  await target.focus();
  await page.keyboard.press('Enter');
  await expect(atrium(page)).toBeVisible();
  await atrium(page).getByTestId('ga-exit').getByRole('button', { name: 'Leave' }).click();
  await expectSpine(page, 'corridor');
  await expect(target).toBeFocused();
  await expect(page.locator('.tqw-game__strip').getByRole('button', { name: 'Return to the corridor' })).toBeHidden();
});

test('public fallback HTML, Markdown, indexability and generated discovery surfaces list the open room', async ({ request, browser, page, baseURL }) => {
  const sitemap = await request.get('/sitemap.xml');
  test.skip(!sitemap.headers()['content-type']?.includes('xml'), 'the static publisher runs against a production artifact');

  const htmlResponse = await request.get('/great-atrium');
  expect(htmlResponse.ok()).toBe(true);
  const html = await htmlResponse.text();
  const canonical = 'https://unheld.space/great-atrium';
  expect(html).toContain(`<link rel="canonical" data-route-canonical href="${canonical}" />`);
  expect(html).toContain('<meta name="robots" data-route-robots content="index, follow" />');
  expect(html).toContain(`<h1>${ATRIUM.title}</h1>`);
  expect(html).toContain(ATRIUM.doorDescription);

  const markdownResponse = await request.get('/great-atrium.md');
  expect(markdownResponse.headers()['content-type']).toContain('text/markdown');
  const markdown = await markdownResponse.text();
  expect(markdown).toContain(`# ${ATRIUM.title}`);
  expect(markdown).toContain(ATRIUM.doorDescription);
  expect(await sitemap.text()).toContain(canonical);

  const llms = await (await request.get('/llms.txt')).text();
  const llmsFull = await (await request.get('/llms-full.txt')).text();
  const skill = await (await request.get('/skill.md')).text();
  for (const surface of [llms, skill]) {
    const openRooms = surface.match(/## Open rooms\s*\n([\s\S]*?)(?=\n## |$)/)?.[1] ?? '';
    const atriumEntry = openRooms.split(/\r?\n/).find((line) => line.startsWith(`- [${ATRIUM.title}](`)) ?? '';
    expect(openRooms).toContain(atriumEntry);
    expect(atriumEntry).toContain(ATRIUM.title);
    expect(atriumEntry).toContain(ATRIUM.doorDescription);
    expect(atriumEntry).not.toMatch(/not yet open/i);
  }
  const atriumRoute = llmsFull.split('\n\n---\n\n').find((section) => section.startsWith(`# ${ATRIUM.title}`)) ?? '';
  const atriumLines = atriumRoute.split(/\r?\n/);
  const atriumDoorIndex = atriumLines.findIndex((line) => line.startsWith(`- [${ATRIUM.title},`));
  const atriumOwn = atriumRoute.split(/\n- \[[^\]]+, (?:open the door|not yet open)\]\(/)[0] ?? '';
  const atriumDoor = atriumDoorIndex < 0 ? '' : atriumLines.slice(atriumDoorIndex, atriumDoorIndex + 2).join('\n');
  expect(atriumOwn).toContain(`# ${ATRIUM.title}`);
  expect(atriumOwn).not.toMatch(/not yet open/i);
  expect(atriumDoor).toContain(`${ATRIUM.title}, open the door`);
  expect(atriumDoor).toContain(ATRIUM.doorDescription);
  expect(atriumDoor).not.toMatch(/not yet open/i);
  expect(llms).toContain('https://unheld.space/great-atrium.md');

  const reading = await browser.newPage({ javaScriptEnabled: false, viewport: page.viewportSize() });
  try {
    // This case has loaded no page of its own, so the address comes from the project's base.
    await reading.goto(new URL('/great-atrium', baseURL).href);
    const fallback = reading.locator('#static-content');
    await expect(fallback.getByRole('heading', { level: 1, name: ATRIUM.title })).toBeVisible();
    // The description stands in the room's own text and again on its door in the list of doors.
    await expect(fallback.getByText(ATRIUM.doorDescription, { exact: true }).first()).toBeVisible();
    await expect(fallback.locator('script[type="module"]')).toHaveCount(0);
    await expect(fallback.getByRole('navigation', { name: 'Doors' }).getByRole('link', { name: `${ATRIUM.title}, open the door` })).toBeVisible();
  } finally {
    await reading.close();
  }
});

test('global Archive reread opens the direct Atrium record', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('unheld.v1', JSON.stringify({
      version: 1,
      found: { 'great-atrium': [{ id: 'office-inspection', kind: 'memo', title: 'Office inspection' }] },
      recognitions: [],
    }));
  });
  await page.goto('/');
  const reread = page.locator('#archive [data-room="great-atrium"] .tqw-paper__reread');
  await expect(reread).toHaveAccessibleName('Read again: Office inspection');
  await reread.click();
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-busy', 'false');
  await expect(atrium(page).getByTestId('ga-reader')).toHaveAttribute('aria-label', 'Office inspection');
});

test('the ordinary production route loads its registered room chunk and runtime model', async ({ page }) => {
  const build = await servedBuild(page);
  test.skip(!build, 'the served build manifest is required for the preload contract');
  const manifest = JSON.parse(readFileSync(build!.manifest, 'utf8')) as Record<string, { file: string }>;
  const entry = manifest['src/chambers/great-atrium/index.ts'];
  expect(entry?.file).toBeTruthy();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await enterAtrium(page, false);
  expect(requests).toContain(`/${entry!.file}`);
  // The runtime model rides inline in the room's chunk: the site's connect-src 'none' policy refuses
  // a separate fetch, so no model request appears and the scene still opens.
  expect(requests.filter((path) => /great-atrium-runtime/.test(path))).toEqual([]);
  expect(await atrium(page).getAttribute('data-mode')).toBe('visual');
});

test('cold route files match the direct build manifest and fresh requests through the full reveal', async ({ page }, testInfo) => {
  const build = await servedBuild(page);
  test.skip(!build, 'the served build manifest is required for this production check');
  const budget = measureAssetBudgets(build!.dist);
  expect(budget.greatAtriumColdVisit.gzipBytes).toBeLessThan(4_500_000);
  // The static graph is the visit's upper bound. It holds the poster for each orientation, every
  // face the stylesheet declares and each lazily imported chunk, and one visit fetches only those
  // it uses: the visit must stay inside the graph and must fetch the room's own chunk and atlas.
  const routePaths = new Set([...budget.greatAtriumColdVisit.files].map((file) => `/${file}`));
  const manifest = JSON.parse(readFileSync(build!.manifest, 'utf8')) as Record<string, { file: string }>;
  const roomChunk = `/${manifest['src/chambers/great-atrium/index.ts']!.file}`;

  const transfers = new Map<string, { raw: number; gzip: number }>();
  const refused: string[] = [];
  const pending: Promise<void>[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    // A blob: address is made in the page (the model decoder's worker), not fetched from the site.
    if (url.protocol === 'blob:' || url.origin !== new URL(page.url()).origin) return;
    if (!response.ok()) refused.push(url.pathname);
    pending.push(response.body().then((body) => {
      transfers.set(url.pathname, { raw: body.length, gzip: gzipSync(body).length });
    }));
  });
  await enterAtrium(page, false);
  await solveCircuit(page);
  await selectObject(page, 'bracket');
  await action(page, 'turn-bracket').click();
  await readAction(page, 'read-support-section');
  await Promise.all(pending);
  expect(refused).toEqual([]);

  // The document answers at the route itself, and the browser asks for the tab icon unprompted.
  const outside = [...transfers.keys()].filter((file) => !routePaths.has(file) && file !== '/great-atrium' && file !== '/favicon.svg');
  const unrequested = [...routePaths].filter((file) => !transfers.has(file));
  await testInfo.attach('great-atrium-cold-route-network', {
    body: JSON.stringify({
      budgetGzipBytes: budget.greatAtriumColdVisit.gzipBytes,
      budgetFiles: [...budget.greatAtriumColdVisit.files],
      outsideBudget: outside,
      unrequested,
      transfers: Object.fromEntries(transfers),
    }, null, 2),
    contentType: 'application/json',
  });
  expect(outside).toEqual([]);
  expect([...transfers.keys()]).toContain(roomChunk);
  expect([...transfers.keys()].some((file) => /^\/assets\/great-atrium-\d+(?:-[\w-]+)?\.webp$/.test(file))).toBe(true);
});

test('every station rests on its picture, and a picture that fails leaves the live hall', async ({ page, context }) => {
  const canvas = page.locator('.ga-canvas canvas');
  await enterAtrium(page, false);
  await expect(canvas).toHaveAttribute('data-picture', 'shown', { timeout: sceneTimeout(30_000) });
  for (const station of ['low-arm', 'repair-anchor', 'bench', 'inspection-table']) {
    await atrium(page).getByTestId(`ga-station-${station}`).click();
    await expect(atrium(page)).toHaveAttribute('data-station', station);
    await expect(canvas).toHaveAttribute('data-picture', 'shown', { timeout: sceneTimeout(30_000) });
  }

  const refused = await context.newPage();
  const asked: string[] = [];
  await refused.route(/\/assets\/station-[\w-]+\.webp$/, async (route) => { asked.push(route.request().url()); await route.abort(); });
  await enterAtrium(refused, false);
  await expect.poll(() => asked.length, { timeout: sceneTimeout(30_000) }).toBe(5);
  await expect(refused.locator('.ga-canvas canvas')).toHaveCount(1);
  await expect(refused.locator('.ga-canvas canvas')).not.toHaveAttribute('data-picture', 'shown');
  await expect(atrium(refused)).toHaveAttribute('data-mode', 'visual');
  await refused.close();
});
