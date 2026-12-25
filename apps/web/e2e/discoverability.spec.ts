import { expect, test } from '@playwright/test';
import { ABOUT, chamberById } from '@tqw/engine';
import { openMenu } from './helpers.ts';
import { chambersForBuild, REPO_ROOT } from '../scripts/chamber-release.mjs';

const PAGE_ROUTES = [
  '/',
  '/about/',
  '/credits/',
  '/privacy/',
  '/agents/',
  '/licences/',
] as const;
const CHAMBERS = chambersForBuild(REPO_ROOT, false);
const PUBLIC_ROUTES = [...PAGE_ROUTES, ...CHAMBERS.map((room) => `/${room.slug}/`)];
const SITEMAP_ROUTES = [
  ...PAGE_ROUTES,
  ...CHAMBERS.filter((room) => room.status === 'open').map((room) => `/${room.slug}/`),
];
const SEALED_CHAMBERS = CHAMBERS.filter((room) => room.status === 'sealed');

test('every public route has server HTML, canonical metadata and structured data', { tag: '@fast' }, async ({ request }) => {
  for (const route of PUBLIC_ROUTES) {
    const response = await request.get(route);
    expect(response.ok(), route).toBe(true);
    const html = await response.text();
    expect(html, route).toContain('id="static-content"');
    const canonical = html.match(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/)?.[1];
    expect(canonical, route).toBe(`https://unheld.space${route === '/' ? '/' : route.replace(/\/$/, '')}`);
    expect(html, route).toContain('property="og:image"');
    expect(html, route).toContain('name="twitter:card"');
    expect(html, route).toContain('application/ld+json');
    expect(html, route).toContain('https://unheld.space/share-unheld-1200x630.jpg');
    expect(html.match(/<meta[^>]*property="og:url"[^>]*content="([^"]+)"/)?.[1], route).toBe(canonical);

    const jsonLd = html.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s)?.[1];
    expect(jsonLd, route).toBeTruthy();
    expect(JSON.parse(jsonLd as string)['@graph'].map((item: { '@type': string }) => item['@type']))
      .toEqual(expect.arrayContaining(['WebSite', 'VisualArtwork', 'Person', 'WebPage']));
    const graph = JSON.parse(jsonLd as string)['@graph'] as Array<Record<string, unknown>>;
    expect(graph.find((item) => item['@type'] === 'Person')).toMatchObject({ name: 'Siri (Asiri) Dalugoda', url: 'https://dalugoda.com/' });
    expect((graph.find((item) => item['@type'] === 'WebPage') as { url: string }).url).toBe(canonical);
  }
});

test('Agents is a standalone static page with only public submission links', { tag: '@fast' }, async ({ request }) => {
  const response = await request.get('/agents/');
  const html = await response.text();
  expect(html).toContain(ABOUT.body[0]);
  expect(html).toContain('Read the public agent skill');
  expect(html).not.toMatch(/<script\b[^>]*\btype="module"/);
  const body = html.match(/<main id="static-content"[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
  const links = [...body.matchAll(/\bhref="(https?:[^"]+)"/g)].map((match) => new URL(match[1] as string));
  expect(links.every((url) => url.hostname === 'github.com' || url.hostname === 'unheld.space')).toBe(true);
});

test('the Codex Room has an indexed static page, direct address and open door listing', { tag: '@fast' }, async ({ page, request }) => {
  const codex = CHAMBERS.find((room) => room.id === 'codex-room');
  expect(codex?.status).toBe('open');
  if (!codex) throw new Error('The Codex Room is missing from the public catalogue.');

  const response = await request.get('/codex-room/');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  const canonical = 'https://unheld.space/codex-room';
  expect(html).toContain(`<link rel="canonical" data-route-canonical href="${canonical}" />`);
  const fallback = html.match(/<main id="static-content"[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
  const ownContent = fallback.split('<nav aria-label="Doors">')[0] ?? '';
  expect(ownContent).toContain('<h1>The Codex Room</h1>');
  expect(ownContent).toContain(codex.doorDescription);
  const ownDoor = fallback.match(/<li><a href="\/codex-room"[^>]*>.*?<\/li>/s)?.[0] ?? '';
  expect(ownDoor).toContain('The Codex Room, open the door');

  await page.goto('/codex-room?mode=text');
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'codex-room');
  await expect(page.getByTestId('cr-room')).toHaveAttribute('data-mode', 'text');
});

test('robot and language-model discovery files have usable content types and links', { tag: '@fast' }, async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toContain('Allow: /');
  expect(await robots.text()).toContain('https://unheld.space/sitemap.xml');

  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.headers()['content-type']).toMatch(/(?:application|text)\/xml/);
  const xml = await sitemap.text();
  for (const route of SITEMAP_ROUTES) expect(xml).toContain(`https://unheld.space${route === '/' ? '/' : route.replace(/\/$/, '')}`);
  for (const room of SEALED_CHAMBERS) expect(xml).not.toContain(`https://unheld.space/${room.slug}`);
  const locations = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  expect(new Set(locations).size).toBe(locations.length);
  expect(new Set(locations).size).toBe(SITEMAP_ROUTES.length);
  expect(new Set(locations)).toEqual(new Set(SITEMAP_ROUTES.map((route) => `https://unheld.space${route === '/' ? '/' : route.replace(/\/$/, '')}`)));

  for (const path of ['/llms.txt', '/llms-full.txt']) {
    const response = await request.get(path);
    expect(response.headers()['content-type']).toContain('text/plain');
    expect(await response.text()).toContain('UNHELD');
  }

  const markdownPaths = ['/index.md', '/about.md', '/credits.md', '/privacy.md', '/agents.md', ...CHAMBERS.map((room) => `/${room.slug}.md`), '/skill.md'];
  for (const path of markdownPaths) {
    const response = await request.get(path);
    expect(response.headers()['content-type']).toContain('text/markdown');
    const markdown = await response.text();
    const chamber = CHAMBERS.find((room) => `/${room.slug}.md` === path);
    if (chamber?.status === 'sealed') {
      expect(markdown).toContain(chamber.title);
      expect(markdown).toMatch(/not yet open/i);
      expect(markdown).not.toContain(chamber.doorDescription);
      expect(markdown).not.toContain(chamber.clipping.headline);
      expect(markdown).not.toContain(chamber.clipping.dek);
    } else {
      expect(markdown).toContain('UNHELD');
    }
  }

  const fullText = await (await request.get('/llms-full.txt')).text();
  const destinations = [...fullText.matchAll(/https?:\/\/[^\s)\]]+/g)].map((match) => new URL((match[0] as string).replace(/[.,;]+$/, '')));
  expect(destinations.every((url) => url.hostname === 'unheld.space' || url.hostname === 'github.com')).toBe(true);
  for (const room of SEALED_CHAMBERS) {
    expect(fullText).toContain(room.title);
    expect(fullText).toMatch(/not yet open/i);
    expect(fullText).not.toContain(room.doorDescription);
    expect(fullText).not.toContain(room.clipping.headline);
    expect(fullText).not.toContain(room.clipping.dek);
  }
});

test('the route metadata changes when the single-page app navigates', async ({ page }) => {
  await page.goto('/');
  await (await openMenu(page)).getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL('/about');
  await expect(page).toHaveTitle(/About UNHELD/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://unheld.space/about');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'About UNHELD');
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', 'About UNHELD');
  const jsonLd = JSON.parse(await page.locator('#route-structured-data').textContent() as string);
  expect(jsonLd['@graph'].find((item: { '@type': string }) => item['@type'] === 'WebPage').url).toBe('https://unheld.space/about');
});

test('text-only chamber fallbacks describe open rooms and keep sealed rooms to their name and status', { tag: '@fast' }, async ({ page, request, browser }) => {
  const office = await (await request.get('/certification-office/')).text();
  const officeFallback = office.match(/<main id="static-content"[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
  expect(officeFallback).toContain('One lamp makes a pool of light on an industrial desk.');
  expect(officeFallback).toContain("Across the floor, a clerk&#x27;s window is still lit");
  await page.goto('/certification-office?mode=text');
  await expect(page.getByText('One lamp makes a pool of light on an industrial desk.')).toBeVisible();
  await expect(page.getByText("Across the floor, a clerk's window is still lit, with no one behind it. On the desk, a form sits under a brass press that holds a wooden-handled rubber stamp, beside a teal machine with an amber display.", { exact: true })).toBeVisible();

  const exchange = await (await request.get('/the-exchange/')).text();
  const exchangeFallback = exchange.match(/<main id="static-content"[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
  expect(exchangeFallback).toContain('The Exchange');
  expect(exchangeFallback).toContain(chamberById('exchange').doorDescription);
  // Every page lists all six doors, and the sealed ones read "Not yet open." there, so only the
  // room's own text and its own door entry may be checked for the sealed wording.
  const exchangeOwn = exchangeFallback.split('<nav aria-label="Doors">')[0];
  expect(exchangeOwn).toContain('<h1>The Exchange</h1>');
  expect(exchangeOwn).not.toContain('Not yet open.');
  const exchangeDoor = exchangeFallback.match(/<li><a href="\/the-exchange"[^>]*>.*?<\/li>/s)?.[0] ?? '';
  expect(exchangeDoor).toContain('The Exchange, open the door');
  expect(exchangeDoor).not.toContain('Not yet open.');
  const outline = await (await request.get('/outline-room/')).text();
  const outlineFallback = outline.match(/<main id="static-content"[^>]*>(.*?)<\/main>/s)?.[1] ?? '';
  expect(outlineFallback).toContain('The Outline Room');
  const outlineOwn = outlineFallback.split('<nav aria-label="Doors">')[0];
  expect(outlineOwn).not.toContain('Not yet open.');
  const outlineDoor = outlineFallback.match(/<li><a href="\/outline-room"[^>]*>.*?<\/li>/s)?.[0] ?? '';
  expect(outlineDoor).toContain('The Outline Room, open the door');
  expect(outlineDoor).not.toContain('Not yet open.');

  await page.goto('/outline-room?mode=text');
  await expect(page.locator('.tqw-site')).toHaveAttribute('data-chamber', 'outline-room');
  await expect(page.locator('.annex-codex')).toBeVisible();
  const reading = await browser.newPage({ javaScriptEnabled: false, viewport: page.viewportSize() });
  try {
    await reading.goto(new URL('/the-exchange/', page.url()).href);
    await expect(reading.getByRole('heading', { name: 'The Exchange' })).toBeVisible();
    await expect(reading.getByText(chamberById('exchange').doorDescription, { exact: true }).first()).toBeVisible();
    // The room's own text and door stay open while other doors remain sealed.
    await expect(reading.locator('#static-content article > p').filter({ hasText: /^Not yet open\.$/ })).toHaveCount(0);
    const ownDoor = reading.getByRole('navigation', { name: 'Doors' }).getByRole('listitem')
      .filter({ has: reading.getByRole('link', { name: 'The Exchange, open the door' }) });
    await expect(ownDoor).toHaveCount(1);
    await expect(ownDoor).not.toContainText('Not yet open.');
    await reading.goto(new URL('/outline-room/', page.url()).href);
    await expect(reading.getByRole('heading', { name: 'The Outline Room' })).toBeVisible();
    const outlineDoor = reading.getByRole('navigation', { name: 'Doors' }).getByRole('listitem')
      .filter({ has: reading.getByRole('link', { name: 'The Outline Room, open the door' }) });
    await expect(outlineDoor).toHaveCount(1);
    await expect(outlineDoor).not.toContainText('Not yet open.');
  } finally {
    await reading.close();
  }
});
