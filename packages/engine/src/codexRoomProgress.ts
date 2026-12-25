export const CODEX_ROOM_ID = 'codex-room' as const;

export const CODEX_ROOM_RECORDS = [
  { id: 'codex-room-accumulated-amendments', kind: 'payoff' },
  { id: 'codex-room-binding-order', kind: 'memo' },
  { id: 'codex-room-repaired-binding', kind: 'memo' },
  { id: 'codex-room-corrected-duplicate', kind: 'specimen' },
  { id: 'codex-room-index', kind: 'line' },
  { id: 'codex-room-leaf-1972', kind: 'line' },
  { id: 'codex-room-leaf-1974', kind: 'line' },
  { id: 'codex-room-leaf-1976', kind: 'line' },
  { id: 'codex-room-duplicate-text', kind: 'line' },
] as const;

export type CodexRoomRecordId = (typeof CODEX_ROOM_RECORDS)[number]['id'];
export type CodexRoomFindingKind = (typeof CODEX_ROOM_RECORDS)[number]['kind'];
export type CodexRoomLeafId = 'front' | 'middle' | 'back';

export interface CodexRoomSnapshotV2 {
  readonly version: 2;
  readonly indexRaised: boolean;
  readonly indexSeen: boolean;
  readonly registerOpen: boolean;
  readonly leaf: CodexRoomLeafId | null;
  readonly seen1972: boolean;
  readonly seen1974: boolean;
  readonly seen1976: boolean;
  readonly duplicateDown: boolean;
  readonly compared: boolean;
  readonly guardLifted: boolean;
  readonly found: readonly CodexRoomRecordId[];
}

const RECORD_BY_ID = new Map<string, (typeof CODEX_ROOM_RECORDS)[number]>(
  CODEX_ROOM_RECORDS.map((record) => [record.id, record]),
);

export function isCodexRoomRecordId(value: unknown): value is CodexRoomRecordId {
  return typeof value === 'string' && RECORD_BY_ID.has(value);
}

export function codexRoomRecord(value: string): (typeof CODEX_ROOM_RECORDS)[number] | null {
  return RECORD_BY_ID.get(value) ?? null;
}

export function initialCodexRoomSnapshot(): CodexRoomSnapshotV2 {
  return {
    version: 2,
    indexRaised: false,
    indexSeen: false,
    registerOpen: false,
    leaf: null,
    seen1972: false,
    seen1974: false,
    seen1976: false,
    duplicateDown: false,
    compared: false,
    guardLifted: false,
    found: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function orderedIds(values: Iterable<unknown>): CodexRoomRecordId[] {
  const ids = new Set<CodexRoomRecordId>();
  for (const value of values) if (isCodexRoomRecordId(value)) ids.add(value);
  return CODEX_ROOM_RECORDS.filter(({ id }) => ids.has(id)).map(({ id }) => id);
}

const HISTORY_KEYS = ['indexSeen', 'seen1972', 'seen1974', 'seen1976', 'compared'] as const;
const POSE_KEYS = ['indexRaised', 'registerOpen', 'leaf', 'duplicateDown', 'guardLifted'] as const;
const ALL_KEYS = ['version', ...HISTORY_KEYS, ...POSE_KEYS, 'found'] as const;

/** Keep recognized history and findings while resetting any incomplete or contradictory pose. */
export function normalizeCodexRoomSnapshot(
  value: unknown,
  externalFindings: readonly unknown[] = [],
): CodexRoomSnapshotV2 {
  const raw = isRecord(value) ? value : {};
  const found = orderedIds([...(Array.isArray(raw['found']) ? raw['found'] : []), ...externalFindings]);
  let history = {
    indexSeen: raw['indexSeen'] === true,
    seen1972: raw['seen1972'] === true,
    seen1974: raw['seen1974'] === true,
    seen1976: raw['seen1976'] === true,
    compared: raw['compared'] === true,
  };
  if (found.includes('codex-room-accumulated-amendments')) {
    history = { indexSeen: true, seen1972: true, seen1974: true, seen1976: true, compared: true };
  }
  if (found.includes('codex-room-index')) history = { ...history, indexSeen: true };
  if (found.includes('codex-room-leaf-1972')) history = { ...history, seen1972: true };
  if (found.includes('codex-room-leaf-1974')) history = { ...history, seen1974: true };
  if (found.includes('codex-room-leaf-1976')) history = { ...history, seen1976: true };
  if (found.includes('codex-room-corrected-duplicate')) history = { ...history, compared: true, seen1976: true };
  if (found.includes('codex-room-duplicate-text')) history = { ...history, compared: true, seen1976: true };

  const completePose = raw['version'] === 2
    && ALL_KEYS.every((key) => Object.hasOwn(raw, key))
    && POSE_KEYS.filter((key) => key !== 'leaf').every((key) => typeof raw[key] === 'boolean')
    && (raw['leaf'] === null || raw['leaf'] === 'front' || raw['leaf'] === 'middle' || raw['leaf'] === 'back')
    && Array.isArray(raw['found']);
  const registerOpen = raw['registerOpen'] === true;
  const leaf = raw['leaf'] as CodexRoomLeafId | null;
  const duplicateDown = raw['duplicateDown'] === true;
  const guardLifted = raw['guardLifted'] === true;
  const validRelations = !registerOpen
    ? leaf === null && !duplicateDown && !guardLifted
    : leaf !== null && history.seen1974 && (!duplicateDown || leaf === 'back');

  if (!completePose || !validRelations) {
    return { ...initialCodexRoomSnapshot(), ...history, found };
  }

  return {
    version: 2,
    ...history,
    indexRaised: raw['indexRaised'] === true,
    registerOpen,
    leaf,
    duplicateDown,
    guardLifted,
    found,
  };
}
