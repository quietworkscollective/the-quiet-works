import { describe, expect, it } from 'vitest';
import { digestItem } from '@tqw/engine';
import type { SealedFile, SealedItem } from '@tqw/engine';
import { ARCHIVE_RECORDS, GREAT_ATRIUM_ID, type RecordId } from './contract.ts';
import { sealItem, sealChamber } from '../../../../../packages/engine/src/sealed/seal.ts';
import { tokenForRecord, verifyInBundle, type AtriumReaderRequest } from './sealed.ts';
import { restore, step, view } from './model.ts';
import atriumSealedBundle from '../../../../../packages/engine/src/sealed/great-atrium.sealed.json';

const ITERATIONS = 1_000;
const SYNTHETIC_BODY = 'Synthetic archive fixture; no protected text.';

function syntheticSources() {
  return ARCHIVE_RECORDS.map(({ id, kind, title }) => ({
    item: {
      id,
      kind,
      title,
      ...(kind === 'memo' ? { from: 'Synthetic fixture source' } : {}),
      body: [SYNTHETIC_BODY],
    } satisfies SealedItem,
    token: tokenForRecord(id),
  }));
}

async function syntheticFile(): Promise<SealedFile> {
  return (await sealChamber(GREAT_ATRIUM_ID, syntheticSources(), { iterations: ITERATIONS })).file;
}

function request(id: RecordId, readRequest = 1, archiveEpoch = 1): AtriumReaderRequest {
  return { id, request: readRequest, archiveEpoch };
}

describe('Great Atrium sealed paper verification', () => {
  it('opens every committed record with its discovery token through the production reader', async () => {
    const loaded = await import('./sealed.ts') as unknown as {
      readonly greatAtriumSealedReader?: {
        open(id: RecordId, token: string, signal: AbortSignal): Promise<{ readonly title: string; readonly body: readonly string[] } | null>;
      };
    };
    const reader = loaded.greatAtriumSealedReader;
    expect(reader, 'the chamber production reader is exported from sealed.ts').toBeDefined();
    if (!reader) return;

    const signal = new AbortController().signal;
    for (const { id, title } of ARCHIVE_RECORDS) {
      const opened = await reader.open(id, tokenForRecord(id), signal);
      expect(opened?.title).toBe(title);
      expect(opened?.body.some((paragraph) => paragraph.trim().length > 0)).toBe(true);
    }
    expect(await reader.open('open-bracket', 'wrong production token', signal)).toBeNull();
    expect(Object.keys(atriumSealedBundle.items)).toHaveLength(11);
  });

  it('opens all eleven synthetic records only with their token and committed digest', async () => {
    const file = await syntheticFile();
    for (const { id } of ARCHIVE_RECORDS) {
      const key = request(id);
      const result = await verifyInBundle(file, key, tokenForRecord(id), new AbortController().signal, () => key);
      expect(result?.id).toBe(id);
      expect(result?.request).toBe(key.request);
      expect(result?.archiveEpoch).toBe(key.archiveEpoch);
      expect(result?.item?.id).toBe(id);
      expect(await digestItem(result!.item!)).toBe(file.items[id]?.digest);
    }
  });

  it('returns an empty failure result for wrong authentication without revealing the fixture body', async () => {
    const file = await syntheticFile();
    const key = request('open-bracket');
    const result = await verifyInBundle(file, key, 'wrong synthetic token', new AbortController().signal, () => key);
    expect(result).toMatchObject({ ...key, item: null });
    expect(JSON.stringify(result)).not.toContain(SYNTHETIC_BODY);
  });

  it('keeps a failed finding and exposes one failure sentence with Retry, Close, and Leave', async () => {
    const file = await syntheticFile();
    const state = restore(null, null, [{ id: 'open-bracket', kind: 'specimen' }], 7);
    const opening = step(state, { type: 'open-found', id: 'open-bracket' }).state;
    const key = request('open-bracket', opening.request, opening.archiveEpoch);
    const result = await verifyInBundle(file, key, 'wrong synthetic token', new AbortController().signal, () => key);
    expect(result).not.toBeNull();
    const failed = step(opening, {
      type: 'reader-resolved',
      request: result!.request,
      item: result!.item,
    }).state;
    const projection = view(failed);
    expect(failed.found).toContain('open-bracket');
    expect(projection.readerFailure).toMatch(/^[^.]+\.$/u);
    expect(projection.readerActions.map(({ label }) => label)).toEqual(['Retry', 'Close', 'Leave']);
    const retry = step(failed, {
      type: 'retry-reader',
      id: 'open-bracket',
      request: failed.request,
      visit: failed.visit,
    });
    expect(retry.effects).toEqual([expect.objectContaining({ type: 'open-record', id: 'open-bracket' })]);
  });

  it('rejects a decrypted item under the wrong id and a mismatched canonical digest', async () => {
    const file = await syntheticFile();
    const key = request('open-bracket');
    const wrongId: SealedItem = { id: 'synthetic-other-id', kind: 'specimen', body: [SYNTHETIC_BODY] };
    const wrongIdEntry = await sealItem(wrongId, tokenForRecord(key.id), ITERATIONS);
    const wrongIdFile: SealedFile = {
      ...file,
      items: { ...file.items, [key.id]: wrongIdEntry },
    };
    const badId = await verifyInBundle(wrongIdFile, key, tokenForRecord(key.id), new AbortController().signal, () => key);
    expect(badId).toMatchObject({ ...key, item: null });

    const entry = file.items[key.id]!;
    const wrongDigestFile: SealedFile = {
      ...file,
      items: { ...file.items, [key.id]: { ...entry, digest: '0'.repeat(64) } },
    };
    const badDigest = await verifyInBundle(wrongDigestFile, key, tokenForRecord(key.id), new AbortController().signal, () => key);
    expect(badDigest).toMatchObject({ ...key, item: null });
  });

  it.each([
    ['reader request', (key: AtriumReaderRequest): AtriumReaderRequest => ({ ...key, request: key.request + 1 })],
    ['Archive epoch', (key: AtriumReaderRequest): AtriumReaderRequest => ({ ...key, archiveEpoch: key.archiveEpoch + 1 })],
  ])('drops a late result after the %s changes', async (_label, replaceCurrent) => {
    const file = await syntheticFile();
    const key = request('open-bracket');
    let current: AtriumReaderRequest | null = key;
    const pending = verifyInBundle(file, key, tokenForRecord(key.id), new AbortController().signal, () => current);
    current = replaceCurrent(key);
    expect(await pending).toBeNull();
  });

  it('drops an aborted read without returning a failure item', async () => {
    const file = await syntheticFile();
    const key = request('packing-shim');
    const controller = new AbortController();
    const pending = verifyInBundle(file, key, tokenForRecord(key.id), controller.signal, () => key);
    controller.abort();
    expect(await pending).toBeNull();
  });
});
