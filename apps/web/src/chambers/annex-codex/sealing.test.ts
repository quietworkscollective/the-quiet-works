import { describe, expect, it } from 'vitest';
import { digestItem, parseSealedFile } from '@tqw/engine';
import type { SealedEntry, SealedFile } from '@tqw/engine';
import sealedJson from '../../../../../packages/engine/src/sealed/annex-codex.sealed.json';
import { GUIDE_SHOE_TOKEN, BOAT_UNDERSIDE_TOKEN } from './model.ts';
import { verify, verifyInBundle } from './sealed.ts';

const sealed = parseSealedFile(sealedJson);

describe('sealed paper verification', () => {
  it('opens both papers only with their current tokens and verifies each committed digest', async () => {
    const shoe = await verify('service-shoe-note', GUIDE_SHOE_TOKEN, new AbortController().signal);
    expect(shoe).not.toBeNull();
    expect(await digestItem(shoe!)).toBe(sealed.items['service-shoe-note']?.digest);

    const boat = await verify('boat-hinge-note', BOAT_UNDERSIDE_TOKEN, new AbortController().signal);
    expect(boat).not.toBeNull();
    expect(await digestItem(boat!)).toBe(sealed.items['boat-hinge-note']?.digest);

    expect(await verify('service-shoe-note', BOAT_UNDERSIDE_TOKEN, new AbortController().signal)).toBeNull();
  });

  it('rejects a mismatched canonical digest and an aborted read', async () => {
    const entry = sealed.items['service-shoe-note']!;
    const wrongDigest: SealedFile = {
      ...sealed,
      items: { ...sealed.items, 'service-shoe-note': { ...entry, digest: '0'.repeat(64) } as SealedEntry },
    };
    expect(await verifyInBundle(wrongDigest, 'service-shoe-note', GUIDE_SHOE_TOKEN, new AbortController().signal)).toBeNull();

    const controller = new AbortController();
    controller.abort();
    expect(await verifyInBundle(sealed, 'service-shoe-note', GUIDE_SHOE_TOKEN, controller.signal)).toBeNull();
  });
});
