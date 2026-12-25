import { describe, expect, it } from 'vitest';
import type { SealedFile } from '@tqw/engine';
import { CODEX_ROOM_RECORDS, type RecordId } from './contract.ts';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { createCodexRoomProductionReader, createCodexSealedReader, physicalPrintProjection, recordFor, tokenForRecord, verifyInBundle, type CodexReaderRequest } from './sealed.ts';
import type { CodexSealedItem } from './model.ts';
import { createCodexAuthenticatedFixtureBundle } from './__fixtures__/sealed.ts';

const EXPECTED_TOKENS: Readonly<Record<RecordId, string>> = {
  'codex-room-accumulated-amendments': 'codex-room/v1/finding/accumulated-amendments',
  'codex-room-binding-order': 'codex-room/v1/memo/binding-order',
  'codex-room-repaired-binding': 'codex-room/v1/memo/repaired-binding',
  'codex-room-corrected-duplicate': 'codex-room/v1/specimen/corrected-duplicate',
  'codex-room-index': 'codex-room/v1/source/index',
  'codex-room-leaf-1972': 'codex-room/v1/source/1972',
  'codex-room-leaf-1974': 'codex-room/v1/source/1974',
  'codex-room-leaf-1976': 'codex-room/v1/source/1976',
  'codex-room-duplicate-text': 'codex-room/v1/source/duplicate',
};

const emptyBundle: SealedFile = { format: 1, chamber: 'codex-room', kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 100_000 }, items: {} };

describe('Codex Room sealed reader', () => {
  it('uses the independently fixed token map and manifest order', () => {
    expect(CODEX_ROOM_RECORDS.map(({ id }) => id)).toEqual(Object.keys(EXPECTED_TOKENS));
    for (const [id, token] of Object.entries(EXPECTED_TOKENS)) expect(tokenForRecord(id as RecordId)).toBe(token);
  });

  it('checks request identity before touching a bundle and rejects unknown items', async () => {
    const req: CodexReaderRequest = { id: 'codex-room-index', request: 1, visit: 1, sheetEpoch: 1, archiveEpoch: 0 };
    const controller = new AbortController();
    const stale = await verifyInBundle(emptyBundle, req, tokenForRecord(req.id), controller.signal, () => null);
    expect(stale).toBeNull();
    const missing = await verifyInBundle(emptyBundle, req, tokenForRecord(req.id), controller.signal, () => req);
    expect(missing).toMatchObject({ id: req.id, item: null });
  });

  it('returns only currently exposed authenticated print fields and never projects the payoff', () => {
    const item = (id: RecordId, fields: Record<string, string>): CodexSealedItem => ({
      id,
      kind: CODEX_ROOM_RECORDS.find((record) => record.id === id)!.kind,
      title: 'test title',
      body: [],
      fields,
    });
    const items = new Map<RecordId, CodexSealedItem>([
      ['codex-room-index', item('codex-room-index', { indexBoard: 'opaque-field' })],
      ['codex-room-leaf-1974', item('codex-room-leaf-1974', { registerCover: 'cover-field', insideCoverSchedule: 'schedule-field', leaf1: 'leaf-field' })],
      ['codex-room-accumulated-amendments', item('codex-room-accumulated-amendments', { private: 'never projected' })],
    ]);
    expect(physicalPrintProjection(initialCodexRoomSnapshot(), items)).toEqual({ fields: { indexBoard: 'opaque-field', registerCover: 'cover-field' }, unavailable: [] });
    const open = physicalPrintProjection({ ...initialCodexRoomSnapshot(), registerOpen: true, leaf: 'front', seen1974: true }, items);
    expect(open).toEqual({ fields: { indexBoard: 'opaque-field', registerCover: 'cover-field', insideCoverSchedule: 'schedule-field', leaf1: 'leaf-field' }, unavailable: [] });
    expect(Object.values(open.fields)).not.toContain('never projected');
  });

  it('marks exposed missing ink unavailable instead of projecting an empty surface', () => {
    const output = physicalPrintProjection(initialCodexRoomSnapshot(), new Map());
    expect(output.fields).toEqual({});
    expect(output.unavailable).toEqual(['indexBoard', 'registerCover']);
  });

  it('publishes typed record mappings and projects authenticated synthetic fixture masters', async () => {
    const file = await createCodexAuthenticatedFixtureBundle();
    const reader = createCodexSealedReader(file);
    const ids: readonly RecordId[] = [
      'codex-room-accumulated-amendments', 'codex-room-binding-order', 'codex-room-repaired-binding',
      'codex-room-corrected-duplicate', 'codex-room-index', 'codex-room-leaf-1972',
      'codex-room-leaf-1974', 'codex-room-leaf-1976', 'codex-room-duplicate-text',
    ];
    const items = new Map<RecordId, CodexSealedItem>();
    for (const [index, id] of ids.entries()) {
      const request: CodexReaderRequest = { id, request: index + 1, visit: 1, sheetEpoch: index + 1, archiveEpoch: 0 };
      const result = await reader.open(id, tokenForRecord(id), request, new AbortController().signal, () => request);
      expect(result?.item?.id, id).toBe(id);
      expect(result?.item?.body, id).toEqual(['synthetic test body']);
      if (result?.item) items.set(id, result.item);
    }
    expect(recordFor('codex-room-index')).toMatchObject({ kind: 'line', printFields: ['indexBoard'] });
    expect(recordFor('codex-room-leaf-1974')).toMatchObject({ kind: 'line', printFields: ['registerCover', 'insideCoverSchedule', 'leaf1'] });
    const projection = physicalPrintProjection({ ...initialCodexRoomSnapshot(), registerOpen: true, leaf: 'back', duplicateDown: true, guardLifted: true }, items);
    expect(projection.fields).toEqual({
      indexBoard: 'synthetic index fixture', registerCover: 'synthetic cover fixture',
      insideCoverSchedule: 'synthetic schedule fixture', leaf3: 'synthetic back fixture',
      duplicate: 'synthetic duplicate fixture', guardNote: 'synthetic guard fixture',
    });
    expect(projection.unavailable).toEqual([]);
    expect(Object.values(projection.fields)).not.toContain('synthetic test body');
  });

  it('constructs a production reader that opens authenticated records with the mapped token', async () => {
    const file = await createCodexAuthenticatedFixtureBundle();
    const reader = createCodexRoomProductionReader(async () => file);
    const opened = await reader.open('codex-room-index', { request: 1, visit: 1, archiveEpoch: 0, sheetEpoch: 1 }, new AbortController().signal);
    expect(opened?.item?.body).toEqual(['synthetic test body']);
  });

  it('returns no record when the sealed bundle module is absent', async () => {
    const reader = createCodexRoomProductionReader(async () => null);
    await expect(reader.open('codex-room-index', { request: 1, visit: 1, archiveEpoch: 0, sheetEpoch: 1 }, new AbortController().signal))
      .resolves.toEqual({ item: null });
  });

  it('drops stale and aborted production reader requests', async () => {
    const file = await createCodexAuthenticatedFixtureBundle();
    const reader = createCodexRoomProductionReader(async () => file);
    const first = reader.open('codex-room-index', { request: 1, visit: 1, archiveEpoch: 0, sheetEpoch: 1 }, new AbortController().signal);
    const current = reader.open('codex-room-index', { request: 2, visit: 1, archiveEpoch: 0, sheetEpoch: 2 }, new AbortController().signal);
    expect(await first).toBeNull();
    expect((await current)?.item?.id).toBe('codex-room-index');

    const controller = new AbortController();
    controller.abort();
    expect(await reader.open('codex-room-index', { request: 3, visit: 1, archiveEpoch: 0, sheetEpoch: 3 }, controller.signal)).toBeNull();
  });

  it('keeps print projection and an interactive reread independent for one record', async () => {
    const file = await createCodexAuthenticatedFixtureBundle();
    const reader = createCodexRoomProductionReader(async () => file);
    const printContext = { request: 1, visit: 1, archiveEpoch: 0, sheetEpoch: 0, scope: 'print' } as const;
    const rereadContext = { request: 1, visit: 1, archiveEpoch: 0, sheetEpoch: 1, scope: 'reader' } as const;
    const [print, reread] = await Promise.all([
      reader.open('codex-room-index', printContext, new AbortController().signal),
      reader.open('codex-room-index', rereadContext, new AbortController().signal),
    ]);

    expect(print?.item?.id).toBe('codex-room-index');
    expect(reread?.item?.id).toBe('codex-room-index');
  });
});
