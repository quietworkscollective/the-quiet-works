import { CHAMBERS, isChamberId, type ChamberId } from './chambers.ts';
import { ID_PATTERN } from './sealed/source.ts';
import {
  GREAT_ATRIUM_ID,
  GREAT_ATRIUM_RECORDS,
  greatAtriumRecord,
  greatAtriumRecordForLegacyTitle,
  isGreatAtriumRecordId,
  normalizeGreatAtriumSnapshot,
  type GreatAtriumFindingKind,
  type GreatAtriumRecordId,
  type GreatAtriumSnapshotV1,
} from './greatAtriumProgress.ts';
import {
  APARTMENT_ID,
  APARTMENT_RECORDS,
  apartmentRecord,
  normalizeApartmentSnapshot,
  type ApartmentSnapshotV1,
} from './apartmentProgress.ts';
import {
  CODEX_ROOM_ID,
  codexRoomRecord,
  isCodexRoomRecordId,
  normalizeCodexRoomSnapshot,
  type CodexRoomFindingKind,
  type CodexRoomRecordId,
  type CodexRoomSnapshotV2,
} from './codexRoomProgress.ts';

const CODEX_CHAMBER = CODEX_ROOM_ID;

/**
 * What a visitor has found, remembered on their device only (ADR 0003, R-1). One versioned key in
 * local storage, written only when something is discovered, never sent anywhere. "Forget
 * everything" erases it; export and import move it between devices by hand.
 *
 * Per-room counts describe what was found, never how well someone did (R-3): no points, streaks,
 * leaderboards or timers.
 */

export const DISCOVERY_STORAGE_KEY = 'unheld.v1';

/** What kind of thing was found in the shared on-device archive. */
export type FindingKind = 'memo' | 'secret' | 'payoff' | 'line' | 'specimen';

export interface Finding {
  /** The sealed item id (ADR 0002), or `memo-001`. */
  id: string;
  kind: FindingKind;
  /** Optional authored archive title; older `unheld.v1` entries remain readable without one. */
  title?: string;
}

export interface DiscoveryState {
  version: 1;
  found: Partial<Record<ChamberId, readonly Finding[]>> & { [CODEX_ROOM_ID]?: readonly Finding[] };
  /** Named recognitions earned by how the visitor explored (ids, e.g. `listener`). */
  recognitions: readonly string[];
  /** Bounded room payloads share this document; Forget clears them. */
  roomState?: DiscoveryRoomState;
}

export type RoomStateScalar = string | number | boolean;
export type RoomStateRecord = Readonly<Record<string, RoomStateScalar>>;
export type DiscoveryRoomState = {
  [C in ChamberId]?: C extends typeof GREAT_ATRIUM_ID ? GreatAtriumSnapshotV1
    : C extends typeof APARTMENT_ID ? ApartmentSnapshotV1
      : C extends typeof CODEX_ROOM_ID ? CodexRoomSnapshotV2 : RoomStateRecord;
} & { [CODEX_ROOM_ID]?: CodexRoomSnapshotV2 };
export type RoomStatePayload<C extends ChamberId = ChamberId> = C extends typeof GREAT_ATRIUM_ID
  ? GreatAtriumSnapshotV1
  : C extends typeof APARTMENT_ID ? ApartmentSnapshotV1
    : C extends typeof CODEX_ROOM_ID ? CodexRoomSnapshotV2 : RoomStateRecord;

export type WriteResult = 'device' | 'visit' | 'stale-epoch';

export interface RoomCount {
  chamber: ChamberId;
  /** Papers (memos) found and the room's total. */
  papers: { found: number; total: number };
  /** Secrets found and the room's total. */
  secrets: { found: number; total: number };
}

/** The slice of the Web Storage API the store needs; null when storage is unavailable. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DiscoveryStore {
  getState(): DiscoveryState;
  subscribe(listener: () => void): () => void;
  /** Records a finding. Idempotent. The first call is the first write to storage. */
  record(chamber: ChamberId, finding: Finding): void;
  has(chamber: ChamberId, id: string): boolean;
  /** True when the finding is present in this visit and its device write succeeded. */
  isStored(chamber: ChamberId, id: string): boolean;
  /** Reads or updates a room's small scalar payload within the same unheld.v1 document. */
  getRoomState(chamber: typeof GREAT_ATRIUM_ID): GreatAtriumSnapshotV1 | null;
  getRoomState(chamber: typeof APARTMENT_ID): ApartmentSnapshotV1 | null;
  getRoomState(chamber: typeof CODEX_ROOM_ID): CodexRoomSnapshotV2 | null;
  getRoomState(chamber: Exclude<ChamberId, typeof GREAT_ATRIUM_ID | typeof APARTMENT_ID | typeof CODEX_ROOM_ID>): RoomStateRecord | null;
  getRoomState(chamber: ChamberId | typeof CODEX_ROOM_ID): RoomStateRecord | GreatAtriumSnapshotV1 | ApartmentSnapshotV1 | CodexRoomSnapshotV2 | null;
  setRoomState(chamber: Exclude<ChamberId, typeof GREAT_ATRIUM_ID | typeof APARTMENT_ID | typeof CODEX_ROOM_ID>, value: RoomStateRecord | null): void;
  /** Atrium progress and its Archive projection are mirrored in one operation. */
  commitAtrium(snapshot: GreatAtriumSnapshotV1, expectedArchiveEpoch: number): WriteResult;
  commitApartment(snapshot: ApartmentSnapshotV1, expectedArchiveEpoch: number): WriteResult;
  commitCodexRoom(snapshot: CodexRoomSnapshotV2, expectedArchiveEpoch: number): WriteResult;
  /** Ephemeral revision for invalidating a room visit after Archive import or Forget. */
  getArchiveEpoch(): number;
  /** Whether the latest shared-document mirror was verified by readback. */
  isMirrored(): boolean;
  /** Visitor-facing counts omit rooms whose approved surface has no count. */
  counts(): readonly RoomCount[];
  /** Erases the storage key and resets to empty. */
  forget(): void;
  /** A small JSON document of the current state, for the visitor to keep. */
  exportText(): string;
  /** Validates and replaces the state; false (and nothing changes) for anything invalid. */
  importText(text: string): boolean;
}

/**
 * The most text the store reads, from storage or from an import. A real document is well under a
 * kilobyte; the limit only stops a pasted file from being parsed. Valid documents are plain ASCII,
 * so characters and bytes agree.
 */
const MAX_TEXT_LENGTH = 64 * 1024;
/** Finding and recognition ids are short slugs (`memo-001`); this keeps anything longer out of storage. */
const MAX_ID_LENGTH = 64;
const MAX_TITLE_LENGTH = 160;
const MAX_RECOGNITIONS = 64;
const KINDS: readonly FindingKind[] = ['memo', 'secret', 'payoff', 'line', 'specimen'];
const DOCUMENT_KEYS: readonly string[] = ['version', 'found', 'recognitions', 'roomState'];
const ARCHIVE_TITLES: Partial<Record<ChamberId, Readonly<Record<string, string>>>> = {
  'great-atrium': Object.fromEntries(GREAT_ATRIUM_RECORDS.map((record) => [record.id, record.title])),
  'outline-room': {
    'matching-outlines': 'Matching outlines, different contents',
    'trial-record': 'Trial record',
    'service-shoe-note': 'Portrait of a guide shoe',
    'boat-hinge-note': 'The hinge nobody ordered',
  },
  apartment: Object.fromEntries(APARTMENT_RECORDS.map(({ id, title }) => [id, title])),
};

const CODEX_ROOM_TITLES: Readonly<Record<CodexRoomRecordId, string>> = {
  'codex-room-accumulated-amendments': 'The accumulated amendments',
  'codex-room-binding-order': 'Binding order',
  'codex-room-repaired-binding': 'The repaired binding',
  'codex-room-corrected-duplicate': 'The corrected duplicate',
  'codex-room-index': 'Dispatch index',
  'codex-room-leaf-1972': '1972 amendment',
  'codex-room-leaf-1974': '1974 amendment',
  'codex-room-leaf-1976': '1976 amendment',
  'codex-room-duplicate-text': 'Corrected duplicate transcription',
};

export function codexRoomArchiveTitle(id: CodexRoomRecordId): string {
  return CODEX_ROOM_TITLES[id];
}

type Found = Partial<Record<ChamberId, readonly Finding[]>> & { [CODEX_ROOM_ID]?: readonly Finding[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_ID_LENGTH && ID_PATTERN.test(value);
}

function isStoredChamber(value: string): value is ChamberId {
  return isChamberId(value) || value === CODEX_ROOM_ID;
}

function isTitle(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TITLE_LENGTH;
}

function isFinding(value: unknown): value is Finding {
  return isRecord(value)
    && isId(value['id'])
    && KINDS.some((kind) => kind === value['kind'])
    && (value['title'] === undefined || isTitle(value['title']));
}

/** Chambers in corridor order and empty ones dropped, so the same findings always serialise the same way. */
function makeState(found: Found, recognitions: readonly string[], roomState?: DiscoveryRoomState): DiscoveryState {
  const ordered: Found = {};
  for (const { id } of [...CHAMBERS, ...(CHAMBERS.some((entry) => entry.id === CODEX_CHAMBER) ? [] : [{ id: CODEX_CHAMBER }])]) {
    const list = found[id];
    if (list === undefined || list.length === 0) continue;
    const orderedList = id === GREAT_ATRIUM_ID ? orderAtriumFindings(list) : list;
    // Only the finding identity and an optional short title can reach device storage.
    ordered[id] = Object.freeze(orderedList.map((f) => {
      const title = id === CODEX_CHAMBER ? undefined : f.title ?? ARCHIVE_TITLES[id]?.[f.id];
      return Object.freeze({
        id: f.id,
        kind: f.kind,
        ...(title === undefined ? {} : { title }),
      });
    }));
  }
  const orderedRoomState: Record<string, unknown> = {};
  for (const { id } of [...CHAMBERS, ...(CHAMBERS.some((entry) => entry.id === CODEX_CHAMBER) ? [] : [{ id: CODEX_CHAMBER }])]) {
    const payload = roomState?.[id];
    if (payload === undefined) continue;
    orderedRoomState[id] = id === GREAT_ATRIUM_ID
      ? Object.freeze({ ...payload, found: Object.freeze([...(payload as GreatAtriumSnapshotV1).found]) })
      : Object.freeze({ ...payload, ...((id === CODEX_CHAMBER) ? { found: Object.freeze([...(payload as unknown as CodexRoomSnapshotV2).found]) } : {}) });
  }
  return Object.freeze({
    version: 1,
    found: Object.freeze(ordered),
    recognitions: Object.freeze([...recognitions]),
    ...(Object.keys(orderedRoomState).length > 0 ? { roomState: Object.freeze(orderedRoomState) as DiscoveryRoomState } : {}),
  });
}

function isEmpty(state: DiscoveryState): boolean {
  return Object.keys(state.found).length === 0 && state.recognitions.length === 0 && state.roomState === undefined;
}

function hasFinding(state: DiscoveryState, chamber: ChamberId, id: string): boolean {
  return state.found[chamber]?.some((f) => f.id === id) ?? false;
}

function isRoomStateRecord(chamber: ChamberId, value: unknown): value is RoomStateRecord {
  if (!isRecord(value) || Object.keys(value).length === 0 || Object.keys(value).length > 12) return false;
  if (chamber === GREAT_ATRIUM_ID || chamber === APARTMENT_ID || chamber === CODEX_CHAMBER) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[a-z][a-zA-Z0-9-]{0,31}$/.test(key)) return false;
    if (typeof entry === 'string') {
      if (entry.length > 64) return false;
    } else if (typeof entry === 'number') {
      if (!Number.isSafeInteger(entry)) return false;
    } else if (typeof entry !== 'boolean') return false;
  }
  if (chamber !== 'tomorrow-engine' || value['scriptVersion'] !== 6) return true;
  const required = ['scriptVersion', 'phase', 'station', 'sleeveOpen', 'stopTabOpen', 'completed'];
  if (Object.keys(value).length !== required.length || required.some((key) => !(key in value))) return false;
  return ['ready', 'wound', 'record-opened', 'braked', 'withdrawn'].includes(String(value['phase']))
    && ['winding-control', 'date-display', 'carriage', 'service-hatch'].includes(String(value['station']))
    && typeof value['sleeveOpen'] === 'boolean'
    && typeof value['stopTabOpen'] === 'boolean'
    && typeof value['completed'] === 'boolean'
    && (value['phase'] !== 'withdrawn' || value['completed'] === true);
}

function orderAtriumFindings(list: readonly Finding[]): readonly Finding[] {
  const remaining = [...list];
  const ordered: Finding[] = [];
  for (const record of GREAT_ATRIUM_RECORDS) {
    const index = remaining.findIndex((finding) => finding.id === record.id);
    if (index < 0) continue;
    const finding = remaining.splice(index, 1)[0];
    if (finding !== undefined) ordered.push(finding);
  }
  return [...ordered, ...remaining];
}

/** The catalogue may include rooms that deliberately have no Archive count surface. */
export function hasCountSurface(chamber: { readonly id: string; readonly status: string }): boolean {
  return chamber.status === 'open' && chamber.id !== 'exchange' && chamber.id !== 'outline-room'
    && chamber.id !== APARTMENT_ID;
}

function atriumFinding(id: GreatAtriumRecordId): Finding {
  const record = greatAtriumRecord(id);
  if (record === null) throw new Error('Unknown Great Atrium record id');
  return { id: record.id, kind: record.kind as GreatAtriumFindingKind, title: record.title };
}

/**
 * Reads a document strictly, for both what storage holds and what a visitor imports: exactly the
 * known fields, known chambers, slug ids, no repeats. Anything else is null and nothing of it is
 * kept, so a hand-edited or damaged file cannot half-apply.
 */
function readState(text: unknown): DiscoveryState | null {
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) return null;
  let raw: unknown;
  try {
    // Some editors save UTF-8 with a byte-order mark, which JSON.parse refuses.
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || Object.keys(raw).some((key) => !DOCUMENT_KEYS.includes(key))) return null;
  if (raw['version'] !== 1) return null;

  const foundRaw = raw['found'];
  if (!isRecord(foundRaw)) return null;
  const found: Found = {};
  for (const [chamber, list] of Object.entries(foundRaw)) {
    if (!isStoredChamber(chamber) || !Array.isArray(list)) return null;
    const findings: Finding[] = [];
    for (const entry of list as unknown[]) {
      if (chamber === APARTMENT_ID) {
        // Apartment is an additive, room-owned payload. Drop malformed Apartment entries
        // individually so they cannot invalidate unrelated Archive data.
        if (!isFinding(entry)
          || (Object.keys(entry).length !== 2 && Object.keys(entry).length !== 3)
          || Object.keys(entry).some((key) => key !== 'id' && key !== 'kind' && key !== 'title')) continue;
        const canonical = apartmentRecord(entry.id);
        if (canonical === null || findings.some((finding) => finding.id === canonical.id)) continue;
        findings.push({ id: canonical.id, kind: canonical.kind, title: canonical.title });
        continue;
      }
      if (chamber === CODEX_CHAMBER) {
        if (!isFinding(entry)
          || (Object.keys(entry).length !== 2 && Object.keys(entry).length !== 3)
          || Object.keys(entry).some((key) => key !== 'id' && key !== 'kind' && key !== 'title')
          || !isCodexRoomRecordId(entry['id'])) continue;
        if (findings.some((finding) => finding.id === entry['id'])) continue;
        const canonical = codexRoomRecord(entry['id']);
        if (canonical === null) continue;
        findings.push({ id: canonical.id, kind: canonical.kind });
        continue;
      }
      if (!isFinding(entry)
        || (Object.keys(entry).length !== 2 && Object.keys(entry).length !== 3)
        || Object.keys(entry).some((key) => key !== 'id' && key !== 'kind' && key !== 'title')) return null;
      const migrated = chamber === GREAT_ATRIUM_ID
        ? greatAtriumRecord(entry.id) ?? greatAtriumRecordForLegacyTitle(entry.title)
        : null;
      const normalized: Finding = migrated === null
        ? entry
        : { id: migrated.id, kind: migrated.kind, title: migrated.title };
      if (findings.some((finding) => finding.id === normalized.id)) {
        if (isGreatAtriumRecordId(normalized.id)) continue;
        return null;
      }
      findings.push(normalized);
    }
    found[chamber] = findings;
  }

  let roomState: DiscoveryRoomState | undefined;
  if (raw['roomState'] !== undefined) {
    if (!isRecord(raw['roomState'])) return null;
    roomState = {};
    for (const [chamber, payload] of Object.entries(raw['roomState'])) {
      if (!isStoredChamber(chamber)) return null;
      if (chamber === GREAT_ATRIUM_ID) {
        const localIds = (found[chamber] ?? []).map((finding) => finding.id);
        const normalized = normalizeGreatAtriumSnapshot(payload, localIds);
        roomState[chamber] = normalized;
        const existing = [...(found[chamber] ?? [])];
        for (const id of normalized.found) {
          if (!existing.some((finding) => finding.id === id)) existing.push(atriumFinding(id));
        }
        found[chamber] = existing;
        continue;
      }
      if (chamber === APARTMENT_ID) {
        const localIds = (found[chamber] ?? []).map((finding) => finding.id);
        const normalized = normalizeApartmentSnapshot(payload, localIds);
        roomState[chamber] = normalized;
        found[chamber] = normalized.found.flatMap((id) => {
          const record = apartmentRecord(id);
          return record === null ? [] : [{ id, kind: record.kind, title: record.title }];
        });
        continue;
      }
      if (chamber === CODEX_CHAMBER) {
        const localIds = (found[chamber] ?? []).map((finding) => finding.id);
        const normalized = normalizeCodexRoomSnapshot(payload, localIds);
        Object.assign(roomState, { [CODEX_ROOM_ID]: normalized });
        found[chamber] = normalized.found.flatMap((id) => {
          const record = codexRoomRecord(id);
          return record === null ? [] : [{ id, kind: record.kind }];
        });
        continue;
      }
      if (!isRoomStateRecord(chamber, payload)) return null;
      roomState[chamber] = payload;
    }
  }

  if ((found[APARTMENT_ID]?.length ?? 0) > 0 && roomState?.[APARTMENT_ID] === undefined) {
    const normalized = normalizeApartmentSnapshot(null, (found[APARTMENT_ID] ?? []).map(({ id }) => id));
    roomState = { ...roomState, [APARTMENT_ID]: normalized };
    found[APARTMENT_ID] = normalized.found.flatMap((id) => {
      const record = apartmentRecord(id);
      return record === null ? [] : [{ id, kind: record.kind, title: record.title }];
    });
  }

  if ((found[CODEX_CHAMBER]?.length ?? 0) > 0 && roomState?.[CODEX_CHAMBER] === undefined) {
    const normalized = normalizeCodexRoomSnapshot(null, (found[CODEX_CHAMBER] ?? []).map(({ id }) => id));
    roomState = { ...roomState, [CODEX_CHAMBER]: normalized } as DiscoveryRoomState;
    found[CODEX_CHAMBER] = normalized.found.flatMap((id) => {
      const record = codexRoomRecord(id);
      return record === null ? [] : [{ id, kind: record.kind }];
    });
  }

  const recognitionsRaw = raw['recognitions'];
  if (!Array.isArray(recognitionsRaw) || recognitionsRaw.length > MAX_RECOGNITIONS) return null;
  const recognitions: string[] = [];
  for (const entry of recognitionsRaw as unknown[]) {
    if (!isId(entry) || recognitions.includes(entry)) return null;
    recognitions.push(entry);
  }
  return makeState(found, recognitions, roomState);
}

function countsOf(state: DiscoveryState): readonly RoomCount[] {
  const tally = (list: readonly Finding[], kind: FindingKind, total: number) => ({
    found: Math.min(list.filter((f) => f.kind === kind).length, total),
    total,
  });
  return CHAMBERS.filter(hasCountSurface).map((c) => {
    const list = state.found[c.id] ?? [];
    return {
      chamber: c.id,
      papers: tally(list, 'memo', c.findings.papers),
      secrets: tally(list, 'secret', c.findings.secrets),
    };
  });
}

/**
 * The visitor's discoveries, held in memory and mirrored to one storage key. Storage is only a
 * mirror: when it is missing, full or refusing writes, the store keeps working from memory for the
 * rest of the visit.
 *
 * The key is untouched until the first finding or room-state write. It holds the versioned document
 * (finding ids/titles, recognition ids and bounded scalar room state): no timestamps or tokens.
 */
export function createDiscoveryStore(storage: StorageLike | null): DiscoveryStore {
  const listeners = new Set<() => void>();
  let mirrored = false;
  let archiveEpoch = 0;
  let state = loadState();
  let counted: { state: DiscoveryState; counts: readonly RoomCount[] } | null = null;

  /** A value that is missing, unreadable or of another version is ignored; the next write replaces it. */
  function loadState(): DiscoveryState {
    try {
      const read = readState(storage?.getItem(DISCOVERY_STORAGE_KEY));
      if (read !== null) {
        mirrored = storage !== null;
        return read;
      }
    } catch {
      // Storage refused the read: start empty.
    }
    return makeState({}, []);
  }

  /** An empty state removes the key rather than writing an empty document: nothing found, nothing kept. */
  function mirror(next: DiscoveryState): boolean {
    if (storage === null) return false;
    try {
      if (isEmpty(next)) {
        storage.removeItem(DISCOVERY_STORAGE_KEY);
        return true;
      }
      const document = JSON.stringify(next);
      storage.setItem(DISCOVERY_STORAGE_KEY, document);
      // The browser adapter swallows a refused write, so a write counts only once it reads back.
      return storage.getItem(DISCOVERY_STORAGE_KEY) === document;
    } catch {
      // Quota or blocked storage: this visit keeps what it found in memory; the next write retries.
      return false;
    }
  }

  function change(next: DiscoveryState): boolean {
    state = next;
    mirrored = mirror(next);
    for (const listener of [...listeners]) listener();
    return mirrored;
  }

  function getRoomState(chamber: typeof GREAT_ATRIUM_ID): GreatAtriumSnapshotV1 | null;
  function getRoomState(chamber: typeof APARTMENT_ID): ApartmentSnapshotV1 | null;
  function getRoomState(chamber: typeof CODEX_ROOM_ID): CodexRoomSnapshotV2 | null;
  function getRoomState(chamber: Exclude<ChamberId, typeof GREAT_ATRIUM_ID | typeof APARTMENT_ID>): RoomStateRecord | null;
  function getRoomState(chamber: ChamberId | typeof CODEX_ROOM_ID): RoomStateRecord | GreatAtriumSnapshotV1 | ApartmentSnapshotV1 | CodexRoomSnapshotV2 | null;
  function getRoomState(chamber: ChamberId | typeof CODEX_ROOM_ID): RoomStateRecord | GreatAtriumSnapshotV1 | ApartmentSnapshotV1 | CodexRoomSnapshotV2 | null {
    if (!isStoredChamber(chamber)) return null;
    return (state.roomState?.[chamber] as unknown as RoomStateRecord | GreatAtriumSnapshotV1 | ApartmentSnapshotV1 | CodexRoomSnapshotV2 | undefined) ?? null;
  }

  function setRoomState(chamber: ChamberId, value: RoomStateRecord | GreatAtriumSnapshotV1 | ApartmentSnapshotV1 | null): void {
    if (!isChamberId(chamber) || chamber === GREAT_ATRIUM_ID || chamber === APARTMENT_ID) return;
    if (value !== null && !isRoomStateRecord(chamber, value)) return;
    const kept = Object.entries(state.roomState ?? {}).filter(([id]) => id !== chamber);
    const roomState = Object.fromEntries(value === null ? kept : [...kept, [chamber, value]]) as DiscoveryRoomState;
    const next = makeState(state.found, state.recognitions, roomState);
    if (JSON.stringify(next) !== JSON.stringify(state)) change(next);
  }

  function commitAtrium(snapshot: GreatAtriumSnapshotV1, expectedArchiveEpoch: number): WriteResult {
    if (expectedArchiveEpoch !== archiveEpoch) return 'stale-epoch';
    if (!isRecord(snapshot) || snapshot['version'] !== 1) return 'visit';

    const priorFindings = state.found[GREAT_ATRIUM_ID] ?? [];
    const priorIds = priorFindings.map((finding) => finding.id).filter(isGreatAtriumRecordId);
    const normalized = normalizeGreatAtriumSnapshot(snapshot, priorIds);
    const merged = normalizeGreatAtriumSnapshot(normalized, priorIds);
    const found: Finding[] = [...priorFindings];
    for (const id of merged.found) {
      if (!found.some((finding) => finding.id === id)) found.push(atriumFinding(id));
    }
    const nextFound = { ...state.found, [GREAT_ATRIUM_ID]: found };
    const nextRoomState: DiscoveryRoomState = {
      ...state.roomState,
      [GREAT_ATRIUM_ID]: merged,
    };
    const next = makeState(nextFound, state.recognitions, nextRoomState);
    if (JSON.stringify(next) === JSON.stringify(state)) return mirrored ? 'device' : 'visit';
    return change(next) ? 'device' : 'visit';
  }

  function commitApartment(snapshot: ApartmentSnapshotV1, expectedArchiveEpoch: number): WriteResult {
    if (expectedArchiveEpoch !== archiveEpoch) return 'stale-epoch';
    if (!isRecord(snapshot)) return 'visit';

    const priorIds = (state.found[APARTMENT_ID] ?? []).map(({ id }) => id);
    const normalized = normalizeApartmentSnapshot(snapshot, priorIds);
    const findings: Finding[] = normalized.found.flatMap((id) => {
      const record = apartmentRecord(id);
      return record === null ? [] : [{ id, kind: record.kind, title: record.title }];
    });
    const nextFound = { ...state.found };
    if (findings.length > 0) nextFound[APARTMENT_ID] = findings;
    else nextFound[APARTMENT_ID] = [];
    const next = makeState(nextFound, state.recognitions, { ...state.roomState, [APARTMENT_ID]: normalized });
    if (JSON.stringify(next) === JSON.stringify(state)) return mirrored ? 'device' : 'visit';
    return change(next) ? 'device' : 'visit';
  }

  function commitCodexRoom(snapshot: CodexRoomSnapshotV2, expectedArchiveEpoch: number): WriteResult {
    if (expectedArchiveEpoch !== archiveEpoch) return 'stale-epoch';
    if (!isRecord(snapshot) || snapshot['version'] !== 2) return 'visit';

    const priorIds = (state.found[CODEX_CHAMBER] ?? []).map(({ id }) => id);
    const normalized = normalizeCodexRoomSnapshot(snapshot, priorIds);
    const findings: Finding[] = normalized.found.flatMap((id) => {
      const record = codexRoomRecord(id);
      return record === null ? [] : [{ id, kind: record.kind as CodexRoomFindingKind }];
    });
    const nextFound = { ...state.found, [CODEX_CHAMBER]: findings };
    const next = makeState(nextFound, state.recognitions, { ...state.roomState, [CODEX_CHAMBER]: normalized });
    if (JSON.stringify(next) === JSON.stringify(state)) return mirrored ? 'device' : 'visit';
    return change(next) ? 'device' : 'visit';
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    record(chamber, finding) {
      if (!isChamberId(chamber) || !isFinding(finding)) return;
      if (chamber === APARTMENT_ID || chamber === CODEX_CHAMBER) return;
      const current = state.found[chamber]?.find((entry) => entry.id === finding.id);
      if (current) {
        if (current.title !== undefined || finding.title === undefined || current.kind !== finding.kind) return;
        const found = { ...state.found, [chamber]: (state.found[chamber] ?? []).map(entry =>
          entry.id === finding.id ? { ...entry, title: finding.title } : entry) };
        change(makeState(found, state.recognitions, state.roomState));
        return;
      }
      const found = { ...state.found, [chamber]: [...(state.found[chamber] ?? []), finding] };
      change(makeState(found, state.recognitions, state.roomState));
    },

    has: (chamber, id) => isChamberId(chamber) && hasFinding(state, chamber, id),

    isStored: (chamber, id) => mirrored && isChamberId(chamber) && hasFinding(state, chamber, id),

    getRoomState,

    getArchiveEpoch: () => archiveEpoch,

    isMirrored: () => mirrored,

    setRoomState,

    commitAtrium,
    commitApartment,
    commitCodexRoom,

    counts() {
      if (counted?.state !== state) counted = { state, counts: countsOf(state) };
      return counted.counts;
    },

    forget() {
      archiveEpoch += 1;
      // The key is removed even when the state is already empty, so a stored value that was
      // ignored on load goes too. The epoch changes on every explicit Forget so room visit caches
      // cannot restore a pose from an earlier archive generation.
      if (isEmpty(state)) {
        mirrored = mirror(state);
        for (const listener of [...listeners]) listener();
        return;
      }
      change(makeState({}, [], {}));
    },

    exportText: () => JSON.stringify(state, null, 2),

    importText(text) {
      const next = readState(text);
      if (next === null) return false;
      archiveEpoch += 1;
      if (JSON.stringify(next) !== JSON.stringify(state)) change(next);
      else for (const listener of [...listeners]) listener();
      return true;
    },
  };
}
