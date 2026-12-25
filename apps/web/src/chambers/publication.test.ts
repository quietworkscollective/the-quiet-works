import { CHAMBERS, createDiscoveryStore } from '@tqw/engine';
import { describe, expect, it } from 'vitest';
import { publicChambers } from '../../../../packages/ui/src/spine/chamberCopy.ts';
import { isChamberOpenInBuild, VISIBLE_CHAMBERS } from './registry.ts';
import { chambersForBuild, REPO_ROOT } from '../../scripts/chamber-release.mjs';
import { publicRoutesFor, sitemapForChambers } from '../discoverability.ts';

describe('public chamber copy', () => {
  it('publishes the Outline Room route in development and production', () => {
    for (const development of [true, false]) {
      const rooms = chambersForBuild(REPO_ROOT, development);
      expect(rooms.find((room) => room.id === 'outline-room')?.status).toBe('open');
      const route = publicRoutesFor(rooms, !development).find((entry) => entry.path === '/outline-room');
      expect(route?.noindex).toBeUndefined();
      expect(sitemapForChambers(rooms)).toContain('/outline-room');
    }
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'outline-room')?.status).toBe('open');
  });

  it('publishes Notice 003 and the Great Atrium route in development and production', () => {
    for (const development of [true, false]) {
      const rooms = chambersForBuild(REPO_ROOT, development);
      const atrium = rooms.find((room) => room.id === 'great-atrium');
      expect(atrium?.status).toBe('open');
      expect(atrium?.clipping.dek).toBe('The plan leaves the centre open.');
      const route = publicRoutesFor(rooms, !development).find((entry) => entry.path === '/great-atrium');
      expect(route?.noindex).toBeUndefined();
      expect(sitemapForChambers(rooms)).toContain('/great-atrium');
    }
    expect(VISIBLE_CHAMBERS.find((room) => room.id === 'great-atrium')?.status).toBe('open');
  });

  it('publishes Notice 000 and the Apartment route with neutral found-only archive metadata', () => {
    const rooms = chambersForBuild(REPO_ROOT, false);
    const apartment = rooms.find((room) => room.id === 'apartment');
    expect(apartment?.status).toBe('open');
    expect(apartment?.plaque).toBe('FLAT 4');
    expect(apartment?.clipping).toEqual({
      headline: 'RESIDENTIAL ROOM NOW OPEN',
      dek: 'A furnished apartment is available to inspect; the corridor remains a corridor.',
      dateline: 'Notice No. 000 · Residential Wing',
    });
    expect(apartment?.findings).toEqual({ papers: 0, secrets: 0 });

    const route = publicRoutesFor(rooms, true).find((entry) => entry.path === '/apartment');
    expect(route?.noindex).toBeUndefined();
    expect(sitemapForChambers(rooms)).toContain('/apartment');

    const store = createDiscoveryStore(null);
    store.record('apartment', { id: 'missed-call', kind: 'memo', title: 'Missed call' });
    expect(store.counts().some((count) => count.chamber === 'apartment')).toBe(false);
  });

  it('publishes Notice 005 and the Codex Room route with found-only archive metadata', () => {
    const rooms = chambersForBuild(REPO_ROOT, false);
    const codex = rooms.find((room) => room.id === 'codex-room');
    expect(codex?.status).toBe('open');
    expect(codex?.plaque).toBe('THE CODEX ROOM');
    expect(codex?.clipping).toEqual({
      headline: 'AMENDMENTS KEPT IN WORKING ORDER',
      dek: 'The Codex Room keeps the dispatch register and its amendments.',
      dateline: 'Certification Office',
    });
    expect(codex?.findings).toEqual({ papers: 3, secrets: 0 });

    const route = publicRoutesFor(rooms, true).find((entry) => entry.path === '/codex-room');
    expect(route?.noindex).toBeUndefined();
    expect(sitemapForChambers(rooms)).toContain('/codex-room');

    const store = createDiscoveryStore(null);
    store.record('codex-room', { id: 'codex-room-index', kind: 'line' });
    expect(store.counts().some((count) => count.chamber === 'codex-room')).toBe(true);
  });

  it.each([false, true])('matches the runtime registry and authored numeric totals (development=%s)', development => {
    const expected = CHAMBERS.map(chamber => ({
      ...chamber, status: isChamberOpenInBuild(chamber.id, development) ? 'open' as const : 'sealed' as const,
    }));
    expect(chambersForBuild(REPO_ROOT, development)).toEqual(expected);
  });
  const productionChambers = CHAMBERS.map((chamber) => ({
    ...chamber,
    status: isChamberOpenInBuild(chamber.id, false) ? 'open' as const : 'sealed' as const,
  }));

  it('gives sealed notice-board clippings only the room name and release status', () => {
    const rooms = publicChambers(productionChambers, true);
    for (const room of rooms.filter((entry) => entry.status === 'sealed')) {
      expect(room.clipping.headline).toBe(room.title.toUpperCase());
      expect(room.clipping.dek).toBe('Not yet open.');
      expect(room.clipping.dateline).toBe('');
      expect(room.clipping.headline).not.toMatch(/now open/i);
      expect(room.doorDescription).toBe('Not yet open.');
    }
  });

  it('keeps authored copy available in development for unreleased rooms', () => {
    const authoredRooms = CHAMBERS.map((chamber) => ({
      ...chamber,
      status: isChamberOpenInBuild(chamber.id, true) ? 'open' as const : 'sealed' as const,
    }));
    const rooms = publicChambers(authoredRooms, false);
    const exchange = rooms.find((room) => room.id === 'exchange');
    expect(exchange?.status).toBe('open');
    expect(exchange?.clipping.headline).toBe('ANNEX ROOM NOW OPEN');
  });
});
