import { describe, expect, it } from 'vitest';
import { digestItem } from '@tqw/engine';
import type { SealedFile, SealedItem } from '@tqw/engine';
import { APARTMENT_ID, APARTMENT_RECORDS, type RecordId } from './contract.ts';
import { sealChamber } from '../../../../../packages/engine/src/sealed/seal.ts';
import { readerPresentation, tokenForRecord, verifyInBundle, type ApartmentReaderRequest } from './sealed.ts';
import { initialApartmentState, stepApartment } from './model.ts';

const ITERATIONS = 1_000;
const fixtureBody = 'Synthetic encrypted test fixture with no protected room text.';
const EXPECTED_TOKENS: Record<RecordId, string> = {
  'missed-call': 'apartment-missed-call',
  'unpaid-bill': 'apartment-unpaid-bill',
  'bent-house-key-note': 'apartment-bent-house-key-note',
  'under-saucer': 'apartment-under-saucer',
  'apartment-service-card': 'apartment-service-card',
  'apartment-shopping-list': 'apartment-shopping-list',
  'bent-house-key': 'apartment-bent-house-key',
  'repair-patch': 'apartment-repair-patch',
  'saucer-inscription': 'apartment-saucer-inscription',
  'apartment-tin-packing': 'apartment-tin-packing',
  'phone-message': 'apartment-phone-message',
  'a-transmission-recorded': 'apartment-a-transmission-recorded',
};

async function syntheticBundle(): Promise<SealedFile> {
  const sources = APARTMENT_RECORDS.map(({ id, kind, title }) => ({
    item: {
      id, kind, title,
      ...(kind === 'memo' ? { from: 'Synthetic fixture source' } : {}),
      ...(id === 'phone-message' ? { label: 'Fictional correspondence' } : {}),
      body: [fixtureBody],
    } satisfies SealedItem,
    token: tokenForRecord(id),
  }));
  return (await sealChamber(APARTMENT_ID, sources, { iterations: ITERATIONS })).file;
}

function request(id: RecordId, overrides: Partial<ApartmentReaderRequest> = {}): ApartmentReaderRequest {
  return { id, request: 2, visit: 3, archiveEpoch: 4, sheetEpoch: 5, ...overrides };
}

describe('Apartment sealed reader', () => {
  it('matches twelve independent token fixtures and verifies each authenticated digest', async () => {
    const bundle = await syntheticBundle();
    for (const record of APARTMENT_RECORDS) {
      expect(record.token).toBe(EXPECTED_TOKENS[record.id]);
      expect(tokenForRecord(record.id)).toBe(EXPECTED_TOKENS[record.id]);
      const key = request(record.id);
      const result = await verifyInBundle(bundle, key, tokenForRecord(record.id), new AbortController().signal, () => key);
      expect(result).toMatchObject({ ...key, item: { id: record.id, kind: record.kind } });
      expect(await digestItem(result!.item!)).toBe(bundle.items[record.id]?.digest);
    }
  });

  it('fails authentication, chamber identity, kind and tamper checks without exposing ciphertext as content', async () => {
    const bundle = await syntheticBundle();
    const key = request('unpaid-bill');
    const wrongToken = await verifyInBundle(bundle, key, 'wrong token', new AbortController().signal, () => key);
    expect(wrongToken?.item).toBeNull();
    expect(JSON.stringify(wrongToken)).not.toContain(fixtureBody);
    expect((await verifyInBundle({ ...bundle, chamber: 'great-atrium' }, key, tokenForRecord(key.id), new AbortController().signal, () => key))?.item).toBeNull();
    const wrongKind = await sealChamber(APARTMENT_ID, [{
      item: { id: key.id, kind: 'secret', title: 'Unpaid bill', body: [fixtureBody] },
      token: tokenForRecord(key.id),
    }], { iterations: ITERATIONS });
    expect((await verifyInBundle(wrongKind.file, key, tokenForRecord(key.id), new AbortController().signal, () => key))?.item).toBeNull();
    const entry = bundle.items[key.id]!;
    const tampered = { ...bundle, items: { ...bundle.items, [key.id]: { ...entry, data: entry.data.slice(0, -4) + 'AAAA' } } };
    expect((await verifyInBundle(tampered, key, tokenForRecord(key.id), new AbortController().signal, () => key))?.item).toBeNull();
  });

  it('discards stale request and cancellation results around asynchronous opening', async () => {
    const bundle = await syntheticBundle();
    const key = request('phone-message');
    expect(await verifyInBundle(bundle, key, tokenForRecord(key.id), new AbortController().signal, () => ({ ...key, request: key.request + 1 }))).toBeNull();
    const controller = new AbortController();
    controller.abort();
    expect(await verifyInBundle(bundle, key, tokenForRecord(key.id), controller.signal, () => key)).toBeNull();
  });

  it('opens paired service papers in script order and exposes only the correspondence fiction label', async () => {
    let state = initialApartmentState();
    state = stepApartment(state, { type: 'activate', control: 'open-service-flap' }).state;
    const reader = stepApartment(state, { type: 'activate', control: 'read-service-papers' });
    expect(reader.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['bent-house-key-note', 'apartment-service-card'] });
    const bundle = await syntheticBundle();
    const key = request('phone-message');
    const result = await verifyInBundle(bundle, key, tokenForRecord(key.id), new AbortController().signal, () => key);
    expect(readerPresentation(result!.item!)).toMatchObject({ title: 'Correspondence', fictionLabel: 'Fictional correspondence' });
    expect(readerPresentation(result!.item!)).not.toHaveProperty('from');
    expect(readerPresentation(result!.item!).body).toEqual([fixtureBody]);
  });
});
