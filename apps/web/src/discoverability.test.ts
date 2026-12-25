import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAMBERS, HERO_COPY, TEXT_MODE_CORRIDOR, TEXT_MODE_SCENE } from '@tqw/engine';
import { chambersForBuild, REPO_ROOT } from '../scripts/chamber-release.mjs';
import {
  PUBLIC_ROUTES,
  sitemapForChambers,
  jsonLdForPath,
  markdownForPath,
  metadataForPath,
  staticHtmlForPath,
} from './discoverability.ts';

describe('public route discoverability', () => {
  it('has a crawlable route for every public page and chamber', () => {
    const paths = new Set(PUBLIC_ROUTES.map((route) => route.path));
    for (const path of ['/', '/about', '/credits', '/privacy', '/licences', '/agents']) expect(paths.has(path)).toBe(true);
    for (const chamber of CHAMBERS) expect(paths.has(`/${chamber.slug}`)).toBe(true);
    expect(paths.size).toBe(6 + CHAMBERS.length);
    expect(paths.size).toBe(13);
    expect(PUBLIC_ROUTES.every((route) => route.markdownPath.startsWith('/'))).toBe(true);
  });

  it('keeps site pages and open room entries in the sitemap exactly once', () => {
    const sitemap = sitemapForChambers(CHAMBERS);
    const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(new Set(locations).size).toBe(locations.length);
    expect(new Set(locations)).toEqual(new Set(PUBLIC_ROUTES.filter(route => !route.key.startsWith('chamber:') || CHAMBERS.some(room => route.key === `chamber:${room.id}` && room.status === 'open')).map(route => metadataForPath(route.path).canonical)));
  });

  it('keeps UNHELD as the brand and The Quiet Works as the chamber world in page titles', () => {
    const chamberRoutes = PUBLIC_ROUTES.filter((route) => route.key.startsWith('chamber:'));
    expect(chamberRoutes.length).toBeGreaterThan(0);
    for (const route of chamberRoutes) {
      expect(route.title).toMatch(/ — The Quiet Works — UNHELD$/);
    }
  });

  it('sets Cloudflare MIME types for Markdown and discovery files', () => {
    const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    const headers = config.match(/const CLOUDFLARE_HEADERS = `([\s\S]*?)`;/)?.[1] ?? '';
    expect(headers).toContain('/*.md\n  Content-Type: text/markdown; charset=utf-8');
    expect(headers).toContain('/llms.txt\n  Content-Type: text/plain; charset=utf-8');
    expect(headers).toContain('/llms-full.txt\n  Content-Type: text/plain; charset=utf-8');
    expect(headers).toContain('/robots.txt\n  Content-Type: text/plain; charset=utf-8');
    expect(headers).toContain('/sitemap.xml\n  Content-Type: application/xml; charset=utf-8');
  });

  it('serves folder routes at their no-trailing-slash canonical URLs', () => {
    const wrangler = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    expect(wrangler).toMatch(/"html_handling"\s*:\s*"drop-trailing-slash"/);
  });

  it('returns canonical route metadata and a valid JSON-LD graph', () => {
    for (const route of PUBLIC_ROUTES) {
      const metadata = metadataForPath(route.path);
      expect(metadata.title).toBe(route.title);
      expect(metadata.description).toBe(route.description);
      expect(metadata.canonical).toBe(`https://unheld.space${route.path === '/' ? '/' : route.path}`);
      expect(metadata.image).toBe('https://unheld.space/share-unheld-1200x630.jpg');
      if (route.key.startsWith('chamber:')) {
        expect(metadata.title).toMatch(/ — The Quiet Works — UNHELD$/);
      }

      const document = jsonLdForPath(route.path);
      expect(document['@context']).toBe('https://schema.org');
      expect(document['@graph']).toEqual(expect.arrayContaining([
        expect.objectContaining({ '@type': 'WebSite', url: 'https://unheld.space/' }),
        expect.objectContaining({ '@type': 'VisualArtwork', name: 'UNHELD' }),
        expect.objectContaining({ '@type': 'Person', name: 'Siri (Asiri) Dalugoda', url: 'https://dalugoda.com/' }),
        expect.objectContaining({ '@type': 'WebPage', url: metadata.canonical, name: route.title }),
      ]));
      expect(JSON.parse(JSON.stringify(document))).toEqual(document);
    }
  });

  it('serves the same text-mode descriptions in fallback HTML and Markdown', () => {
    const corridor = staticHtmlForPath('/');
    const corridorMarkdown = markdownForPath('/');
    for (const paragraph of TEXT_MODE_CORRIDOR) {
      expect(corridor.replace(/&#x27;/g, "'")).toContain(paragraph);
      expect(corridorMarkdown).toContain(paragraph);
    }

    const office = staticHtmlForPath('/certification-office');
    const officeMarkdown = markdownForPath('/certification-office');
    for (const paragraph of TEXT_MODE_SCENE) {
      expect(office.replace(/&#x27;/g, "'")).toContain(paragraph);
      expect(officeMarkdown).toContain(paragraph);
    }

    for (const chamber of CHAMBERS) {
      expect(staticHtmlForPath(`/${chamber.slug}`)).toContain(chamber.title);
      expect(staticHtmlForPath(`/${chamber.slug}`)).toContain(chamber.doorDescription);
      expect(markdownForPath(`/${chamber.slug}`)).toContain(chamber.doorDescription);
    }

    for (const route of PUBLIC_ROUTES) {
      expect(staticHtmlForPath(route.path)).toContain('id="static-content"');
      expect(markdownForPath(route.path)).toContain(route.title);
    }
  });

  it('keeps Credits grouped and links the full licence texts in fallback HTML', () => {
    const credits = staticHtmlForPath('/credits');
    expect(credits).toMatch(/<h2>Authorship<\/h2>/);
    expect(credits).toMatch(/<h2>Licences<\/h2>/);
    expect(credits).toMatch(/<h2>Typefaces:<\/h2>/);
    expect(credits).toMatch(/<h2>Software:<\/h2>/);
    expect(credits).toMatch(/<h2>Third-party assets<\/h2>/);
    expect(credits).toContain('<a href="/third-party-notices.txt">The full licence texts for everything bundled</a>');
  });

  it('carries the new-rooms notice in the readable home page, and names no maker in it', () => {
    expect(HERO_COPY.newRooms).toBe('New rooms available');
    expect(staticHtmlForPath('/')).toContain(`<p>${HERO_COPY.newRooms}</p>`);
    expect(markdownForPath('/')).toContain(HERO_COPY.newRooms);
    const llms = readFileSync(new URL('../public/llms.txt', import.meta.url), 'utf8');
    const notice = llms.split('\n').find((line) => line.startsWith('New rooms available')) ?? '';
    expect(notice).toBe('New rooms available: The Apartment, The Great Atrium, The Tomorrow Engine, The Exchange and The Codex Room.');
  });

  it('keeps agent-facing copy passive and limits its links to UNHELD and public GitHub', () => {
    const skill = readFileSync(new URL('../public/skill.md', import.meta.url), 'utf8');
    const llms = readFileSync(new URL('../public/llms.txt', import.meta.url), 'utf8');
    const agents = staticHtmlForPath('/agents');
    const copy = `${skill}\n${llms}\n${agents}`;
    expect(copy).not.toMatch(/^\s*(?:run|execute|install)\b/im);
    expect(copy).not.toMatch(/\b(?:send|share|provide|enter)\s+(?:your\s+)?(?:credential|password|token|key)\b/i);

    const destinations = [...copy.matchAll(/https?:\/\/[^\s)\]"'<>]+/g)].map((match) => new URL((match[0] as string).replace(/[.,;]+$/, '')));
    expect(destinations.length).toBeGreaterThan(0);
    expect(destinations.every((url) => url.hostname === 'unheld.space' || url.hostname === 'github.com')).toBe(true);
  });
});

describe('route-specific discoverability (issue #22)', () => {
  it('gives every route its own description, and no two routes share one', () => {
    const descriptions = PUBLIC_ROUTES.map((route) => metadataForPath(route.path).description);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    expect(metadataForPath('/').description).toContain('Siri (Asiri) Dalugoda');
  });

  it('describes the Tomorrow Engine by its door, not by interface instructions', () => {
    const tomorrow = CHAMBERS.find((chamber) => chamber.id === 'tomorrow-engine')!;
    expect(tomorrow.doorDescription).not.toMatch(/\bLeave\b|returns to the corridor/);
  });

  it('keeps rooms not yet open out of search indexes, and open ones in', () => {
    for (const chamber of CHAMBERS) {
      const robots = metadataForPath(`/${chamber.slug}`, CHAMBERS.map((entry) => entry.id === chamber.id ? { ...entry, status: 'sealed' as const } : entry), true).robots;
      expect(robots, chamber.id).toBe('noindex, follow');
    }
    expect(metadataForPath('/').robots).toBe('index, follow');
  });

  it('publishes the Great Atrium as an indexed route in the sitemap and structured data', () => {
    const atrium = CHAMBERS.find((room) => room.id === 'great-atrium')!;
    expect(atrium.status).toBe('open');
    expect(metadataForPath('/great-atrium').robots).toBe('index, follow');
    expect(staticHtmlForPath('/great-atrium')).toContain(atrium.doorDescription);
    expect(markdownForPath('/great-atrium')).toContain(atrium.doorDescription);
    expect(sitemapForChambers(CHAMBERS)).toContain('https://unheld.space/great-atrium');
    expect(jsonLdForPath('/great-atrium')['@graph']).toEqual(expect.arrayContaining([
      expect.objectContaining({ '@type': 'CreativeWork', name: atrium.title, url: 'https://unheld.space/great-atrium' }),
      expect.objectContaining({ '@type': 'WebPage', url: 'https://unheld.space/great-atrium' }),
    ]));
  });

  it('publishes the Apartment as an indexed route and includes its publication date', () => {
    const apartment = CHAMBERS.find((room) => room.id === 'apartment')!;
    expect(apartment.status).toBe('open');
    expect(metadataForPath('/apartment').robots).toBe('index, follow');
    expect(staticHtmlForPath('/apartment')).toContain(apartment.doorDescription);
    expect(markdownForPath('/apartment')).toContain(apartment.doorDescription);
    expect(sitemapForChambers(CHAMBERS)).toContain('https://unheld.space/apartment');
    expect(sitemapForChambers(CHAMBERS)).toContain('<lastmod>2026-12-19</lastmod>');
    expect(jsonLdForPath('/apartment')['@graph']).toEqual(expect.arrayContaining([
      expect.objectContaining({ '@type': 'CreativeWork', name: apartment.title, url: 'https://unheld.space/apartment' }),
      expect.objectContaining({ '@type': 'WebPage', url: 'https://unheld.space/apartment' }),
    ]));
  });

  it('publishes Codex Room as an indexed direct route with its publication date', () => {
    const rooms = chambersForBuild(REPO_ROOT, false);
    const codex = rooms.find((room) => room.id === 'codex-room')!;
    expect(codex.status).toBe('open');
    const metadata = metadataForPath('/codex-room', rooms, true);
    expect(metadata.canonical).toBe('https://unheld.space/codex-room');
    expect(metadata.robots).toBe('index, follow');
    expect(staticHtmlForPath('/codex-room', [], rooms, true)).toContain(codex.doorDescription);
    expect(markdownForPath('/codex-room', [], rooms, true)).toContain(codex.doorDescription);
    expect(sitemapForChambers(rooms)).toContain('https://unheld.space/codex-room');
    expect(sitemapForChambers(rooms)).toContain('<lastmod>2026-12-20</lastmod>');
    expect(jsonLdForPath('/codex-room', rooms, true)['@graph']).toEqual(expect.arrayContaining([
      expect.objectContaining({ '@type': 'CreativeWork', name: codex.title, url: 'https://unheld.space/codex-room' }),
      expect.objectContaining({ '@type': 'WebPage', url: 'https://unheld.space/codex-room' }),
    ]));
  });

  it('dates the sitemap per route instead of one frozen day', () => {
    const dates = new Set([...sitemapForChambers(CHAMBERS).matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((match) => match[1]));
    expect(dates.size).toBeGreaterThan(1);
  });

  it('gives each Markdown page exactly one H1', () => {
    for (const route of PUBLIC_ROUTES) {
      const headings = markdownForPath(route.path).split('\n').filter((line) => /^# /.test(line));
      expect(headings, route.path).toHaveLength(1);
    }
  });

  it('names the work, its licence and its open rooms in the structured data', () => {
    const graph = jsonLdForPath('/')['@graph'];
    const work = graph.find((node) => node['@type'] === 'VisualArtwork')!;
    expect(work.name).toBe('UNHELD');
    expect(work.license).toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(work.inLanguage).toBe('en-GB');
    expect((work.hasPart as unknown[]).length).toBeGreaterThan(0);
    const room = jsonLdForPath('/tomorrow-engine')['@graph'].find((node) => node['@type'] === 'WebPage')!;
    expect((room.about as { '@id': string })['@id']).toBe('https://unheld.space/tomorrow-engine#room');
  });
});
