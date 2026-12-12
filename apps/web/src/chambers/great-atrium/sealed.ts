import { digestItem, openSealed, parseSealedFile } from '@tqw/engine';
import type { SealedFile } from '@tqw/engine';
import { ARCHIVE_RECORDS, GREAT_ATRIUM_ID, type RecordId, type AtriumSealedItem } from './contract.ts';
import type { AtriumReaderId } from './model.ts';
import sealedBundleJson from '../../../../../packages/engine/src/sealed/great-atrium.sealed.json';

export interface AtriumReaderRequest {
  readonly id: RecordId;
  readonly request: number;
  readonly archiveEpoch: number;
}

export interface AtriumReaderResult extends AtriumReaderRequest {
  /** Null means this paper could not be authenticated or verified; stale work resolves to null instead. */
  readonly item: AtriumSealedItem | null;
}

const KNOWN_IDS: ReadonlySet<string> = new Set(ARCHIVE_RECORDS.map(({ id }) => id));
const SEALED_BUNDLE = parseSealedFile(sealedBundleJson);
const RECORD_TOKENS: Readonly<Record<RecordId, string>> = Object.freeze({
  'office-inspection': 'great-atrium/v1/office-inspection/403e5fc5038ad6e9',
  'tomorrow-dispatch': 'great-atrium/v1/tomorrow-dispatch/a734eabc658d06b6',
  'unfinished-section': 'great-atrium/v1/unfinished-section/7a773a509e6be4f2',
  'assembly-ledger': 'great-atrium/v1/assembly-ledger/1fec5284adbca66e',
  'repair-thread': 'great-atrium/v1/repair-thread/3b249eb1a1849c79',
  'space-left-quiet': 'great-atrium/v1/space-left-quiet/ea53f8b9499cd491',
  'operating-diagram-return-circuit': 'great-atrium/v1/operating-diagram-return-circuit/ea8ad79384a887e7',
  'open-bracket': 'great-atrium/v1/open-bracket/aba187f7bcc45368',
  'packing-shim': 'great-atrium/v1/packing-shim/6754fb024c6e95be',
  'the-belt-stop': 'great-atrium/v1/the-belt-stop/466e79feb2d8a950',
  'a-ruler-under-the-foot': 'great-atrium/v1/a-ruler-under-the-foot/de0d0bc567cac197',
});

/** The in-code discovery token associated with the action that files this record. */
export function tokenForRecord(id: RecordId): string {
  return RECORD_TOKENS[id];
}

/** The production adapter used by the chamber for papers in its committed Archive bundle. */
export const greatAtriumSealedReader = Object.freeze({
  async open(id: AtriumReaderId, token: string, signal: AbortSignal): Promise<{ readonly title: string; readonly body: readonly string[] } | null> {
    if (signal.aborted || !KNOWN_IDS.has(id)) return null;
    const recordId = id as RecordId;
    const request: AtriumReaderRequest = { id: recordId, request: 0, archiveEpoch: 0 };
    const result = await verifyInBundle(SEALED_BUNDLE, request, token, signal, () => request);
    if (!result?.item) return null;
    const record = ARCHIVE_RECORDS.find((entry) => entry.id === recordId);
    return {
      title: result.item.title ?? record?.title ?? recordId,
      body: result.item.body,
    };
  },
});

function sameRequest(a: AtriumReaderRequest | null, b: AtriumReaderRequest): boolean {
  return a !== null
    && a.id === b.id
    && a.request === b.request
    && a.archiveEpoch === b.archiveEpoch;
}

function failure(request: AtriumReaderRequest): AtriumReaderResult {
  return { ...request, item: null };
}

/**
 * Opens one Atrium archive item. The caller supplies the parsed committed file and a live request
 * getter. Request and Archive epoch are both checked around every asynchronous boundary so a
 * closed reader, a replacement paper, or an imported/forgotten Archive cannot receive a late item.
 */
export async function verifyInBundle(
  file: SealedFile,
  request: AtriumReaderRequest,
  token: string,
  signal: AbortSignal,
  currentRequest: () => AtriumReaderRequest | null,
): Promise<AtriumReaderResult | null> {
  const current = (): boolean => !signal.aborted && sameRequest(currentRequest(), request);
  if (!Number.isSafeInteger(request.request) || request.request < 0
    || !Number.isSafeInteger(request.archiveEpoch) || request.archiveEpoch < 0
    || !current()) return null;

  if (file.chamber !== GREAT_ATRIUM_ID || !KNOWN_IDS.has(request.id)) return failure(request);
  const entry = file.items[request.id];
  if (entry === undefined) return failure(request);

  try {
    const item = await openSealed(file, request.id, token);
    if (!current()) return null;
    if (item === null || item.id !== request.id) return failure(request);

    const digest = await digestItem(item);
    if (!current()) return null;
    if (digest !== entry.digest) return failure(request);

    return { ...request, item };
  } catch {
    return current() ? failure(request) : null;
  }
}
