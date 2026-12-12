export const GREAT_ATRIUM_ID = 'great-atrium' as const;

export const GREAT_ATRIUM_RECORDS = [
  { id: 'office-inspection', kind: 'memo', title: 'Office inspection' },
  { id: 'tomorrow-dispatch', kind: 'memo', title: 'Tomorrow dispatch' },
  { id: 'unfinished-section', kind: 'memo', title: 'Unfinished section' },
  { id: 'assembly-ledger', kind: 'memo', title: 'Assembly ledger' },
  { id: 'repair-thread', kind: 'memo', title: 'Repair thread' },
  { id: 'space-left-quiet', kind: 'memo', title: 'Space left quiet' },
  { id: 'operating-diagram-return-circuit', kind: 'memo', title: 'Operating diagram - return circuit' },
  { id: 'open-bracket', kind: 'specimen', title: 'Open Bracket' },
  { id: 'packing-shim', kind: 'specimen', title: 'Packing Shim' },
  { id: 'the-belt-stop', kind: 'secret', title: 'The belt stop' },
  { id: 'a-ruler-under-the-foot', kind: 'secret', title: 'A ruler under the foot' },
] as const;

export type GreatAtriumRecordId = (typeof GREAT_ATRIUM_RECORDS)[number]['id'];
export type GreatAtriumFindingKind = (typeof GREAT_ATRIUM_RECORDS)[number]['kind'];
export type GreatAtriumPhase = 'parked' | 'office' | 'exchange' | 'tomorrow' | 'returned';

export interface GreatAtriumSnapshotV1 {
  readonly version: 1;
  readonly phase: GreatAtriumPhase;
  readonly circuitTraced: boolean;
  readonly bracketTurned: boolean;
  readonly armTilted: boolean;
  readonly tagLifted: boolean;
  readonly spareTurned: boolean;
  readonly found: readonly GreatAtriumRecordId[];
}

const PHASES: readonly GreatAtriumPhase[] = ['parked', 'office', 'exchange', 'tomorrow', 'returned'];
const COMPLETED_REPLAY_PHASES: readonly GreatAtriumPhase[] = ['office', 'exchange', 'tomorrow'];
const RECORD_BY_ID = new Map<string, (typeof GREAT_ATRIUM_RECORDS)[number]>(
  GREAT_ATRIUM_RECORDS.map((record) => [record.id, record]),
);
const RECORD_BY_TITLE = new Map<string, (typeof GREAT_ATRIUM_RECORDS)[number]>(
  GREAT_ATRIUM_RECORDS.map((record) => [record.title, record]),
);

export function isGreatAtriumRecordId(value: unknown): value is GreatAtriumRecordId {
  return typeof value === 'string' && RECORD_BY_ID.has(value);
}

export function greatAtriumRecord(value: string): (typeof GREAT_ATRIUM_RECORDS)[number] | null {
  return RECORD_BY_ID.get(value) ?? null;
}

/** Exact title migration for local legacy records. The owner chamber is retained by the caller. */
export function greatAtriumRecordForLegacyTitle(title: unknown): (typeof GREAT_ATRIUM_RECORDS)[number] | null {
  if (typeof title !== 'string') return null;
  const exact = RECORD_BY_TITLE.get(title);
  if (exact !== undefined) return exact;
  // The public copy uses ASCII punctuation under the repository's copy rule. Recognize the
  // former canonical title so an imported local record keeps its identity during migration.
  const legacySeparator = String.fromCharCode(0x2014);
  return RECORD_BY_TITLE.get(title.replace(legacySeparator, '-')) ?? null;
}

export function initialGreatAtriumSnapshot(): GreatAtriumSnapshotV1 {
  return {
    version: 1,
    phase: 'parked',
    circuitTraced: false,
    bracketTurned: false,
    armTilted: false,
    tagLifted: false,
    spareTurned: false,
    found: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function orderedIds(ids: Iterable<unknown>): GreatAtriumRecordId[] {
  const found = new Set<GreatAtriumRecordId>();
  for (const id of ids) if (isGreatAtriumRecordId(id)) found.add(id);
  return GREAT_ATRIUM_RECORDS.filter((record) => found.has(record.id)).map((record) => record.id);
}

/**
 * Converts current snapshots and the room's earlier unversioned fields to the bounded v1 save.
 * A bad pose falls back to Parked while recognized findings and inferred mechanical poses survive.
 */
export function normalizeGreatAtriumSnapshot(
  value: unknown,
  additionalFindings: readonly unknown[] = [],
): GreatAtriumSnapshotV1 {
  const raw = isRecord(value) ? value : {};
  const poseReadable = raw['version'] === undefined || raw['version'] === 1;
  const pose = poseReadable ? raw : {};
  const ids = orderedIds([
    ...(Array.isArray(raw['found']) ? raw['found'] : []),
    ...additionalFindings,
  ]);
  const completeByRecord = ids.includes('operating-diagram-return-circuit');
  const circuitTraced = pose['circuitTraced'] === true || completeByRecord;

  let phase: GreatAtriumPhase = PHASES.includes(pose['phase'] as GreatAtriumPhase)
    ? pose['phase'] as GreatAtriumPhase
    : 'parked';
  if (circuitTraced) {
    if (!COMPLETED_REPLAY_PHASES.includes(phase)) phase = 'returned';
  } else if (phase === 'returned') {
    phase = 'parked';
  }

  const bracketTurned = pose['bracketTurned'] === true
    || ids.includes('unfinished-section')
    || ids.includes('open-bracket');
  const armTilted = pose['armTilted'] === true
    || ids.includes('assembly-ledger')
    || ids.includes('the-belt-stop');
  const tagLifted = pose['tagLifted'] === true
    || ids.includes('repair-thread')
    || ids.includes('packing-shim')
    || ids.includes('a-ruler-under-the-foot');
  const spareTurned = pose['spareTurned'] === true || ids.includes('a-ruler-under-the-foot');
  const completedIds = circuitTraced && !ids.includes('operating-diagram-return-circuit')
    ? orderedIds([...ids, 'operating-diagram-return-circuit'])
    : ids;

  return {
    version: 1,
    phase,
    circuitTraced,
    bracketTurned,
    armTilted,
    tagLifted,
    spareTurned,
    found: completedIds,
  };
}
