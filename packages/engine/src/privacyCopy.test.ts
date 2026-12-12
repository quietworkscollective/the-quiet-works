import { describe, expect, it } from 'vitest';
import { DISCOVERY_STORAGE_KEY } from './discoveries.ts';
import { PRIVACY } from './siteCopy.ts';

/**
 * The Privacy page is the visitor's account of what the site keeps. The discovery store writes one
 * local-storage key after the first deliberate progress change, so the page must name that key
 * and say that nothing is stored before it. Without both, the page can again say that nothing is
 * stored at all.
 */
describe('Privacy page and the discovery store', () => {
  const text = PRIVACY.body.join(' ');

  it('names the one storage key the discovery store writes', () => {
    expect(text).toContain(DISCOVERY_STORAGE_KEY);
  });

  it('says that nothing is stored until room progress deliberately changes', () => {
    expect(text).toMatch(/until you deliberately change room progress, it stores nothing/i);
  });

  it('discloses that the first deliberate progress change can write the existing key', () => {
    expect(text).toMatch(/first deliberate change to room progress can write one record/i);
    expect(text).toContain(DISCOVERY_STORAGE_KEY);
    expect(text).toMatch(/if saving fails, progress lasts only for this visit/i);
  });

  it('explains lazy same-origin files and rules out requests to other origins', () => {
    expect(text).toMatch(/loads? its own room code, models and written records from the same site/i);
    expect(text).toMatch(/does not (?:contact|connect to) (?:any )?other servers?/i);
    expect(text).not.toMatch(/no network requests at all/i);
  });
});
