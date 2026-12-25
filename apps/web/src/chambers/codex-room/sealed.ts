import { digestItem, openSealed, parseSealedFile } from '@tqw/engine';
import type { SealedFile, SealedItem } from '@tqw/engine';
import { CODEX_ROOM_ID, CODEX_ROOM_RECORDS, type RecordId } from './contract.ts';
import type { CodexRoomSnapshotV2 } from './contract.ts';
import type { CodexSealedItem } from './model.ts';
import { COPY } from './copy.ts';

const RECORD_BY_ID = new Map<string, (typeof CODEX_ROOM_RECORDS)[number]>(CODEX_ROOM_RECORDS.map((record) => [record.id, record]));
const RECORD_TOKENS: Readonly<Record<RecordId, string>> = Object.freeze({
  'codex-room-accumulated-amendments': 'codex-room/v1/finding/accumulated-amendments',
  'codex-room-binding-order': 'codex-room/v1/memo/binding-order',
  'codex-room-repaired-binding': 'codex-room/v1/memo/repaired-binding',
  'codex-room-corrected-duplicate': 'codex-room/v1/specimen/corrected-duplicate',
  'codex-room-index': 'codex-room/v1/source/index',
  'codex-room-leaf-1972': 'codex-room/v1/source/1972',
  'codex-room-leaf-1974': 'codex-room/v1/source/1974',
  'codex-room-leaf-1976': 'codex-room/v1/source/1976',
  'codex-room-duplicate-text': 'codex-room/v1/source/duplicate',
});

export interface CodexRecordDescriptor {
  readonly id: RecordId;
  readonly kind: (typeof CODEX_ROOM_RECORDS)[number]['kind'];
  readonly title: string;
  readonly token: string;
  readonly printFields: readonly (keyof CodexPrintData)[];
}

const PRINT_FIELDS_BY_RECORD: Readonly<Partial<Record<RecordId, readonly (keyof CodexPrintData)[]>>> = {
  'codex-room-index': ['indexBoard'],
  'codex-room-leaf-1974': ['registerCover', 'insideCoverSchedule', 'leaf1'],
  'codex-room-leaf-1972': ['leaf2'],
  'codex-room-leaf-1976': ['leaf3'],
  'codex-room-corrected-duplicate': ['duplicate'],
  'codex-room-repaired-binding': ['guardNote'],
};

export function recordFor(id: RecordId): CodexRecordDescriptor {
  const record = RECORD_BY_ID.get(id);
  if (!record) throw new Error('Unknown Codex Room record id');
  return Object.freeze({ id, kind: record.kind, title: COPY.recordTitle[id], token: RECORD_TOKENS[id], printFields: PRINT_FIELDS_BY_RECORD[id] ?? [] });
}

export function tokenForRecord(id: RecordId): string {
  return RECORD_TOKENS[id];
}

export interface CodexReaderRequest {
  readonly id: RecordId;
  readonly request: number;
  readonly visit: number;
  readonly sheetEpoch: number;
  readonly archiveEpoch: number;
}

export interface CodexReaderResult extends CodexReaderRequest {
  readonly item: CodexSealedItem | null;
}

function sameRequest(current: CodexReaderRequest | null, request: CodexReaderRequest): boolean {
  return current !== null && current.id === request.id && current.request === request.request
    && current.visit === request.visit && current.sheetEpoch === request.sheetEpoch
    && current.archiveEpoch === request.archiveEpoch;
}

function failed(request: CodexReaderRequest): CodexReaderResult { return { ...request, item: null }; }

export async function verifyInBundle(
  file: SealedFile,
  request: CodexReaderRequest,
  token: string,
  signal: AbortSignal,
  currentRequest: () => CodexReaderRequest | null,
): Promise<CodexReaderResult | null> {
  const current = (): boolean => !signal.aborted && sameRequest(currentRequest(), request);
  if (!Number.isSafeInteger(request.request) || request.request < 0 || !Number.isSafeInteger(request.visit) || request.visit < 0
    || !Number.isSafeInteger(request.sheetEpoch) || request.sheetEpoch < 0 || !Number.isSafeInteger(request.archiveEpoch)
    || request.archiveEpoch < 0 || !current()) return null;
  if (file.chamber !== CODEX_ROOM_ID || !RECORD_BY_ID.has(request.id)) return failed(request);
  const expected = RECORD_BY_ID.get(request.id);
  const entry = file.items[request.id];
  if (!expected || !entry || token !== tokenForRecord(request.id)) return failed(request);
  try {
    const item = await openSealed(file, request.id, token);
    if (!current()) return null;
    if (!item || item.id !== request.id || item.kind !== expected.kind) return failed(request);
    const digest = await digestItem(item);
    if (!current()) return null;
    if (digest !== entry.digest) return failed(request);
    return { ...request, item: item as CodexSealedItem };
  } catch {
    return current() ? failed(request) : null;
  }
}

export function createCodexSealedReader(file: SealedFile) {
  return Object.freeze({
    open(id: RecordId, token: string, request: Omit<CodexReaderRequest, 'id'>, signal: AbortSignal, currentRequest: () => CodexReaderRequest | null): Promise<CodexReaderResult | null> {
      const captured = { id, ...request };
      return verifyInBundle(file, captured, token, signal, currentRequest);
    },
  });
}

export interface CodexRoomReaderRequestContext {
  readonly request: number;
  readonly visit: number;
  readonly archiveEpoch: number;
  readonly sheetEpoch: number;
  readonly scope?: 'reader' | 'print';
}

export interface CodexRoomProductionReader {
  open(id: RecordId, request: CodexRoomReaderRequestContext, signal: AbortSignal): Promise<{ readonly item: CodexSealedItem | null } | null>;
}

export function createCodexRoomProductionReader(loadBundle: () => Promise<SealedFile | null>): CodexRoomProductionReader {
  let bundle: Promise<SealedFile | null> | null = null;
  const currentRequests = new Map<string, CodexReaderRequest>();
  return Object.freeze({
    async open(id: RecordId, request: CodexRoomReaderRequestContext, signal: AbortSignal) {
      const captured: CodexReaderRequest = { id, ...request };
      const key = `${request.scope ?? 'reader'}:${id}`;
      currentRequests.set(key, captured);
      const isCurrent = () => !signal.aborted && sameRequest(currentRequests.get(key) ?? null, captured);
      if (!isCurrent()) return null;
      let file: SealedFile | null;
      try {
        bundle ??= loadBundle();
        file = await bundle;
      } catch {
        file = null;
      }
      if (!isCurrent()) return null;
      if (!file) return { item: null };
      const opened = await createCodexSealedReader(file).open(
        id,
        tokenForRecord(id),
        request,
        signal,
        () => currentRequests.get(key) ?? null,
      );
      return opened === null ? null : { item: opened.item };
    },
  });
}

const codexRoomBundleModules = import.meta.glob<{ default: unknown }>('../../../../../packages/engine/src/sealed/codex-room.sealed.json');
const loadCodexRoomBundle = Object.values(codexRoomBundleModules)[0];

export const codexRoomSealedReader = createCodexRoomProductionReader(async () => {
  if (!loadCodexRoomBundle) return null;
  try {
    return parseSealedFile((await loadCodexRoomBundle()).default, 'Codex Room sealed bundle');
  } catch {
    return null;
  }
});

export interface CodexPhysicalPrintData {
  readonly indexBoard: string;
  readonly registerCover: string;
  readonly insideCoverSchedule: string;
  readonly leaf1: string;
  readonly leaf2: string;
  readonly leaf3: string;
  readonly duplicate: string;
  readonly guardNote: string;
}

/** Named sealed master fields used by the print atlas projection and its production tests. */
export type CodexPrintData = Readonly<CodexPhysicalPrintData>;

export interface CodexPhysicalPrintProjection {
  readonly fields: Readonly<Partial<Record<keyof CodexPhysicalPrintData, string>>>;
  readonly unavailable: readonly (keyof CodexPhysicalPrintData)[];
}

/** Return only print fields on surfaces the committed pose currently exposes. */
export function physicalPrintProjection(
  snapshot: CodexRoomSnapshotV2,
  items: ReadonlyMap<RecordId, CodexSealedItem>,
): CodexPhysicalPrintProjection {
  const output: Partial<Record<keyof CodexPhysicalPrintData, string>> = {};
  const unavailable: (keyof CodexPhysicalPrintData)[] = [];
  const field = (id: RecordId, key: keyof CodexPrintData): string | undefined => items.get(id)?.fields?.[key];
  const expose = (surface: keyof CodexPhysicalPrintData, id: RecordId, key: keyof CodexPrintData) => {
    const value = field(id, key);
    if (value !== undefined) output[surface] = value;
    else unavailable.push(surface);
  };
  expose('indexBoard', 'codex-room-index', 'indexBoard');
  expose('registerCover', 'codex-room-leaf-1974', 'registerCover');
  if (snapshot.registerOpen) {
    expose('insideCoverSchedule', 'codex-room-leaf-1974', 'insideCoverSchedule');
    if (snapshot.leaf === 'front') expose('leaf1', 'codex-room-leaf-1974', 'leaf1');
    if (snapshot.leaf === 'middle') expose('leaf2', 'codex-room-leaf-1972', 'leaf2');
    if (snapshot.leaf === 'back') expose('leaf3', 'codex-room-leaf-1976', 'leaf3');
    if (snapshot.leaf === 'back' && snapshot.duplicateDown) expose('duplicate', 'codex-room-corrected-duplicate', 'duplicate');
    if (snapshot.guardLifted) expose('guardNote', 'codex-room-repaired-binding', 'guardNote');
  }
  return { fields: Object.freeze(output), unavailable: Object.freeze(unavailable) };
}

export function readerPresentation(item: SealedItem): { readonly title: string; readonly body: readonly string[]; readonly fictionLabel: string } {
  const record = RECORD_BY_ID.get(item.id);
  return { title: item.title ?? (record ? COPY.recordTitle[record.id as RecordId] : item.id), body: item.body, fictionLabel: item.label ?? COPY.reader.fictionLabel };
}
