import { CHAMBERS } from '@tqw/engine';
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
