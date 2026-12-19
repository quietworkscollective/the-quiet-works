import { digestItem, openSealed, parseSealedFile } from '@tqw/engine';
import type { SealedFile, SealedItem } from '@tqw/engine';
import { APARTMENT_RECORDS, APARTMENT_ID, type ApartmentSealedItem, type RecordId } from './contract.ts';
import type { ApartmentReaderId } from './model.ts';
import { COPY } from './copy.ts';
import apartmentBundleJson from '../../../../../packages/engine/src/sealed/apartment.sealed.json';

export interface ApartmentReaderRequest {
  readonly id: RecordId;
  readonly request: number;
  readonly visit: number;
  readonly archiveEpoch: number;
  readonly sheetEpoch: number;
}

export interface ApartmentReaderResult extends ApartmentReaderRequest {
  readonly item: ApartmentSealedItem | null;
}

const RECORD_BY_ID = new Map<string, (typeof APARTMENT_RECORDS)[number]>(APARTMENT_RECORDS.map((record) => [record.id, record]));
const TOKEN_BY_ID = Object.freeze(Object.fromEntries(APARTMENT_RECORDS.map(({ id, token }) => [id, token])) as Record<RecordId, string>);
const SEALED_BUNDLE = parseSealedFile(apartmentBundleJson);

export function tokenForRecord(id: RecordId): string {
  return TOKEN_BY_ID[id];
}

export interface ReaderRequestContext {
  readonly request: number;
  readonly visit: number;
  readonly archiveEpoch: number;
  readonly sheetEpoch: number;
}

function sameRequest(current: ApartmentReaderRequest | null, request: ApartmentReaderRequest): boolean {
  return current !== null && current.id === request.id && current.request === request.request
    && current.visit === request.visit && current.archiveEpoch === request.archiveEpoch
    && current.sheetEpoch === request.sheetEpoch;
}

function failure(request: ApartmentReaderRequest): ApartmentReaderResult {
  return { ...request, item: null };
}

export async function verifyInBundle(
  file: SealedFile,
  request: ApartmentReaderRequest,
  token: string,
  signal: AbortSignal,
  currentRequest: () => ApartmentReaderRequest | null,
): Promise<ApartmentReaderResult | null> {
  const current = (): boolean => !signal.aborted && sameRequest(currentRequest(), request);
  if (!Number.isSafeInteger(request.request) || request.request < 0
    || !Number.isSafeInteger(request.visit) || request.visit < 0
    || !Number.isSafeInteger(request.archiveEpoch) || request.archiveEpoch < 0
    || !Number.isSafeInteger(request.sheetEpoch) || request.sheetEpoch < 0 || !current()) return null;
  if (file.chamber !== APARTMENT_ID || !RECORD_BY_ID.has(request.id)) return failure(request);
  const expected = RECORD_BY_ID.get(request.id);
  const entry = file.items[request.id];
  if (expected === undefined || entry === undefined) return failure(request);
  if (token !== tokenForRecord(request.id)) return failure(request);

  try {
    const item = await openSealed(file, request.id, token);
    if (!current()) return null;
    if (item === null || item.id !== request.id || item.kind !== expected.kind) return failure(request);
    const digest = await digestItem(item);
    if (!current()) return null;
    if (digest !== entry.digest) return failure(request);
    return { ...request, item: item as ApartmentSealedItem };
  } catch {
    return current() ? failure(request) : null;
  }
}

export const apartmentSealedReader = Object.freeze({
  async open(id: ApartmentReaderId, request: ReaderRequestContext, signal: AbortSignal): Promise<ApartmentReaderResult | null> {
    if (!RECORD_BY_ID.has(id)) return null;
    const recordId = id as RecordId;
    const readerRequest: ApartmentReaderRequest = { id: recordId, ...request };
    return verifyInBundle(SEALED_BUNDLE, readerRequest, tokenForRecord(recordId), signal, () => readerRequest);
  },
});

export function readerPresentation(item: SealedItem): { readonly title: string; readonly body: readonly string[]; readonly fictionLabel: string | null } {
  const record = RECORD_BY_ID.get(item.id);
  return {
    title: record?.title ?? item.title ?? item.id,
    body: item.body,
    fictionLabel: item.id === 'phone-message' ? COPY.reader.correspondenceLabel : null,
  };
}
