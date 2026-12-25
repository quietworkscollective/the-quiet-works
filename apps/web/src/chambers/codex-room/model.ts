import {
  CODEX_ROOM_ID,
  CODEX_ROOM_RECORDS,
  initialCodexRoomSnapshot,
  normalizeCodexRoomSnapshot,
} from '@tqw/engine';
import type { DiscoveryStore, WriteResult } from '@tqw/engine';
import {
  HIT_BINDINGS,
  OBJECTS,
  STATIONS,
  VERBS,
  type CodexRoomSnapshotV2,
  type HitPart,
  type LeafId,
  type LeafNumber,
  type ModelNodeName,
  type ObjectId,
  type RecordId,
  type StationId,
  type VerbId,
} from './contract.ts';
import { COPY } from './copy.ts';

export type HintRow =
  | 'index' | 'open-register' | 'missing-1972' | 'missing-1976'
  | 'comparison-needs-back' | 'comparison-ready' | 'comparison-down-unfiled'
  | 'main-repair-index' | 'main-repair-comparison'
  | 'guard-shut' | 'guard-down' | 'guard-up'
  | 'recover-index' | 'recover-comparison' | 'recover-leaf-shut'
  | 'recover-turn-1' | 'recover-turn-2' | 'recover-turn-3'
  | 'recover-read-1' | 'recover-read-2' | 'recover-read-3'
  | 'recover-back-covered' | 'archive' | 'door';

export type FrameId = StationId | 'index-motion' | 'cover-motion' | 'leaf-motion' | 'duplicate-motion'
  | 'guard-motion' | 'door-motion' | 'index-evidence' | 'index-memo' | 'leaf-1-evidence'
  | 'leaf-2-evidence' | 'leaf-3-evidence' | 'schedule' | 'comparison' | 'correction'
  | 'repair' | 'cover-inspection' | `fit-${ObjectId}`;

export type Phase = 'S0' | 'S1' | 'S2' | 'S3' | 'S3R' | 'S4' | 'S5';
export type Sheet =
  | { readonly kind: 'objects' | 'archive' }
  | { readonly kind: 'hint'; readonly row: HintRow; readonly rung: 1 | 2 | 3 }
  | { readonly kind: 'reader'; readonly ids: readonly RecordId[]; readonly request: number; readonly firstFinding: boolean; readonly linkedIds?: readonly RecordId[] };
export type Contact = 'rest' | 'pressed' | 'released' | 'stop';
export type Receipt = 'unattempted' | 'device' | 'visit';
export type MotionNode = ModelNodeName | 'camera' | 'focusCorners' | 'sheet' | 'sheetPage';
export type AudioCue = 'brass-tick' | 'cloth-creak' | 'paper-brush' | 'paper-rasp' | 'paper-tick'
  | 'card-hinge' | 'felt-contact' | 'hinge-tick' | 'linen-rasp' | 'linen-tick' | 'board-contact'
  | 'latch' | 'hinge' | 'wood-tick' | 'paper-tick-interface';
export type MotionRecipe = VerbId | 'repeat-contact' | 'guard.stale' | 'station-select' | 'object-select'
  | 'objects-open' | 'hint-open' | 'archive-open' | 'sheet-close' | 'reader-open' | 'reader-retry' | 'head-turn' | 'escape-wide' | 'graphics-change';
export type FeedbackId = MotionRecipe;

export interface Feedback {
  readonly serial: number;
  readonly id: FeedbackId;
  readonly verbId: VerbId | null;
  readonly nodeIds: readonly MotionNode[];
  readonly motionRecipeId: MotionRecipe;
  readonly audioCueIds: readonly AudioCue[];
  readonly occurrence: 'first' | 'repeat-stop' | 'guard' | 'interface';
  readonly priorSettledPose: CodexRoomSnapshotV2;
}

export interface CapturedPress {
  readonly object: ObjectId | 'room';
  readonly control: VerbId | UtilityControl;
  readonly part?: HitPart;
  readonly intent: 'act' | 'select' | 'review' | 'reread';
  readonly direction: 'open' | 'close' | 'forward' | 'return' | 'none';
  readonly visit: number;
  readonly sheetEpoch: number;
  readonly archiveEpoch: number;
}

export type UtilityControl = 'objects' | 'hint' | 'archive' | 'close' | 'retry-3d'
  | `station-${StationId}` | `object-${ObjectId}` | `found-${RecordId}` | `retry-record-${RecordId}`;
export type ControlId = VerbId | UtilityControl;

export interface PendingPresentation {
  readonly id?: RecordId;
  readonly ids?: readonly RecordId[];
  readonly linkedIds?: readonly RecordId[];
  readonly firstFinding: boolean;
  readonly settledFrame?: FrameId;
  readonly motionSerial: number;
  readonly visit: number;
  readonly sheetEpoch: number;
  readonly archiveEpoch: number;
}

export interface CodexRoomState {
  readonly snapshot: CodexRoomSnapshotV2;
  readonly station: StationId;
  readonly object: ObjectId;
  readonly explicitlySelected: boolean;
  readonly frame: FrameId;
  readonly yaw: number;
  readonly sheet: Sheet | null;
  readonly sheetEpoch: number;
  readonly visit: number;
  readonly archiveEpoch: number;
  readonly request: number;
  readonly motionSerial: number;
  readonly pending: PendingPresentation | null;
  readonly press: CapturedPress | null;
  readonly contact: Contact;
  readonly contactSerial: number;
  readonly feedback: Feedback | null;
  readonly lastVerb: VerbId | null;
  readonly caption: string;
  readonly captionNote: string | null;
  readonly hint: { readonly row: HintRow; readonly target: ObjectId; readonly rung: 1 | 2 | 3; readonly key: string } | null;
  readonly receipt: Receipt;
  readonly newFindings: readonly RecordId[];
  readonly filingsConsumed: boolean;
  readonly readerItems: readonly (CodexSealedItem | null)[];
  readonly failedRecords: readonly RecordId[];
  readonly graphics: 'loading' | 'ready' | 'text' | 'retrying';
}

export interface CodexSealedItem {
  readonly id: RecordId;
  readonly kind: (typeof CODEX_ROOM_RECORDS)[number]['kind'];
  readonly title: string;
  readonly body: readonly string[];
  readonly label?: string;
  readonly fields?: Readonly<Record<string, string>>;
}

export interface CodexProgressAdapter {
  getRoomState(chamber: typeof CODEX_ROOM_ID): CodexRoomSnapshotV2 | null;
  commitCodexRoom(snapshot: CodexRoomSnapshotV2, expectedArchiveEpoch: number): WriteResult;
  getArchiveEpoch(): number;
  getReceipt(): Receipt;
}

export function createCodexProgressAdapter(store: Pick<DiscoveryStore, 'getRoomState' | 'commitCodexRoom' | 'getArchiveEpoch' | 'isMirrored'>): CodexProgressAdapter {
  return {
    getRoomState: (chamber) => store.getRoomState(chamber),
    commitCodexRoom: (snapshot, epoch) => store.commitCodexRoom(snapshot, epoch),
    getArchiveEpoch: () => store.getArchiveEpoch(),
    getReceipt: () => store.isMirrored() ? 'device' : 'visit',
  };
}

export type CodexAction =
  | { readonly type: 'select-station'; readonly id: StationId }
  | { readonly type: 'select-object'; readonly id: ObjectId }
  | { readonly type: 'activate'; readonly control: ControlId; readonly captured?: CapturedPress; readonly repeat?: boolean; readonly visit?: number; readonly sheetEpoch?: number; readonly archiveEpoch?: number }
  | { readonly type: 'capture-press'; readonly press: CapturedPress }
  | { readonly type: 'cancel-press' }
  | { readonly type: 'look'; readonly yaw: number }
  | { readonly type: 'hint' | 'open-objects' | 'open-archive' | 'close-sheet' | 'escape' | 'retry-3d' | 'graphics-lost' | 'graphics-ready' | 'graphics-failed' | 'leave' | 'initialize-reader' | 'consume-filings' }
  | { readonly type: 'reader-resolved'; readonly id: RecordId; readonly item: CodexSealedItem | null; readonly request: number; readonly visit: number; readonly sheetEpoch: number; readonly archiveEpoch: number }
  | { readonly type: 'reader-rejected'; readonly id: RecordId; readonly request: number; readonly visit: number; readonly sheetEpoch: number; readonly archiveEpoch: number }
  | { readonly type: 'retry-record'; readonly id: RecordId }
  | { readonly type: 'presentation-settled'; readonly motionSerial: number }
  | { readonly type: 'archive-replaced'; readonly snapshot: unknown; readonly findings: readonly string[]; readonly archiveEpoch: number }
  | { readonly type: 'archive-reentry'; readonly snapshot: unknown; readonly findings: readonly string[]; readonly archiveEpoch: number; readonly requestedRecord: RecordId }
  | { readonly type: 'write-result'; readonly result: WriteResult }
  | { readonly type: 'write-result'; readonly result: WriteResult };

export type CodexEffect =
  | { readonly type: 'commit'; readonly snapshot: CodexRoomSnapshotV2; readonly expectedArchiveEpoch: number }
  | { readonly type: 'open-records'; readonly ids: readonly RecordId[]; readonly request: number; readonly visit: number; readonly sheetEpoch: number; readonly archiveEpoch: number }
  | { readonly type: 'leave' }
  | { readonly type: 'focus'; readonly target: string };
export interface CodexStep { readonly state: CodexRoomState; readonly effects: readonly CodexEffect[] }

const STATION_IDS = STATIONS.map(({ id }) => id);
const OBJECT_BY_ID = new Map(OBJECTS.map((object) => [object.id, object]));
const RECORD_IDS = CODEX_ROOM_RECORDS.map(({ id }) => id) as readonly RecordId[];
const LEAF_OBJECT: Record<LeafId, ObjectId> = { front: 'leaf-1', middle: 'leaf-2', back: 'leaf-3' };
const LEAF_NUMBER: Record<LeafId, LeafNumber> = { front: 1, middle: 2, back: 3 };
const LEAF_FOR_NUMBER: Record<LeafNumber, LeafId> = { 1: 'front', 2: 'middle', 3: 'back' };
const MAIN_ID: RecordId = 'codex-room-accumulated-amendments';

export function initialState(snapshot?: unknown, options: { readonly visit?: number; readonly archiveEpoch?: number; readonly receipt?: Receipt; readonly graphics?: CodexRoomState['graphics'] } = {}): CodexRoomState {
  const durable = normalizeCodexRoomSnapshot(snapshot ?? initialCodexRoomSnapshot());
  return {
    snapshot: durable, station: 'index', object: 'index', explicitlySelected: false, frame: 'index', yaw: 0,
    sheet: null, sheetEpoch: 0, visit: options.visit ?? 1, archiveEpoch: options.archiveEpoch ?? 0,
    request: 0, motionSerial: 0, pending: null, press: null, contact: 'rest', contactSerial: 0, feedback: null, lastVerb: null,
    hint: null, receipt: options.receipt ?? 'unattempted', newFindings: [], filingsConsumed: false, readerItems: [], failedRecords: [], caption: durable.found.includes(MAIN_ID) ? COPY.room.solved : COPY.room.arrival, captionNote: null,
    graphics: options.graphics ?? 'loading',
  };
}

export type EntryVia = 'reload' | 'direct' | 'corridor' | 'notice-board' | 'archive' | 'graphics' | 'forget';
export function restore(snapshot: unknown, prior: CodexRoomState | null, findings: readonly string[], archiveEpoch: number, via: 'archive', requestedRecord?: RecordId): CodexStep;
export function restore(snapshot: unknown, prior: CodexRoomState | null, findings: readonly string[], archiveEpoch: number, via?: Exclude<EntryVia, 'archive'>, requestedRecord?: RecordId): CodexRoomState;
export function restore(snapshot: unknown, prior: CodexRoomState | null, findings: readonly string[], archiveEpoch: number, via: EntryVia, requestedRecord?: RecordId): CodexRoomState | CodexStep;
export function restore(snapshot: unknown, prior: CodexRoomState | null, findings: readonly string[], archiveEpoch: number, via: EntryVia = 'reload', requestedRecord?: RecordId): CodexRoomState | CodexStep {
  if (via === 'graphics' && prior !== null && prior.archiveEpoch === archiveEpoch) return prior;
  const retained = prior !== null && prior.archiveEpoch === archiveEpoch ? prior.snapshot : snapshot;
  const normalized = normalizeCodexRoomSnapshot(retained, findings);
  const resetPose = via === 'corridor' || via === 'notice-board' || via === 'forget';
  const durable = resetPose
    ? { ...normalized, indexRaised: false, registerOpen: false, leaf: null, duplicateDown: false, guardLifted: false }
    : normalized;
  const fresh = initialState(durable, {
    visit: (prior?.visit ?? 0) + 1,
    archiveEpoch,
    receipt: prior?.receipt ?? 'unattempted',
    graphics: via === 'graphics' && prior !== null ? prior.graphics : 'loading',
  });
  if (via === 'corridor' || via === 'notice-board') {
    return { ...fresh, caption: COPY.room.arrival, captionNote: durable.found.includes(MAIN_ID) ? COPY.room.returnSolved : null };
  }
  if (via === 'archive') {
    const archiveState = { ...fresh, sheetEpoch: prior?.sheetEpoch ?? fresh.sheetEpoch, request: prior?.request ?? fresh.request };
    return requestedRecord && durable.found.includes(requestedRecord)
      ? openRecords(archiveState, [requestedRecord], false)
      : { state: archiveState, effects: [] };
  }
  return fresh;
}

export const snapshot = (state: CodexRoomState): CodexRoomSnapshotV2 => state.snapshot;

export function phaseFor(state: CodexRoomState): Phase {
  const s = state.snapshot;
  if (s.found.includes(MAIN_ID)) return s.found.length === RECORD_IDS.length ? 'S5' : 'S4';
  if (!s.indexSeen) return 'S0';
  if (!s.registerOpen) return 'S1';
  if (!s.seen1972 || !s.seen1976) return 'S2';
  if (!s.compared) return 'S3';
  if (s.seen1972 && s.seen1974 && s.seen1976 && s.indexSeen) return 'S3R';
  return 'S3';
}

export function availableActions(state: CodexRoomState): readonly VerbId[] {
  const s = state.snapshot;
  switch (state.object) {
    case 'index': return ['read-index'];
    case 'register': return [s.registerOpen ? 'close-register' : 'open-register'];
    case 'leaf-1': case 'leaf-2': case 'leaf-3': {
      if (!s.registerOpen) return ['open-register'];
      const target = Number(state.object.slice(-1)) as LeafNumber;
      const leaf = (['front', 'middle', 'back'] as const)[target - 1];
      if (s.leaf !== leaf) return [`turn-leaf-${target}`];
      if (target === 3 && s.duplicateDown) return ['lift-duplicate'];
      return [`read-leaf-${target}`];
    }
    case 'cloth-guard': return !s.registerOpen ? ['open-register'] : s.guardLifted ? ['read-repair-note'] : ['lift-cloth-guard'];
    case 'duplicate':
      if (!s.registerOpen) return ['open-register'];
      if (s.leaf !== 'back') return ['turn-leaf-3'];
      return s.duplicateDown ? ['read-comparison', 'lift-duplicate'] : ['overlay-1976'];
    case 'door': return ['leave'];
  }
}

const CONTROL_TO_VERB = new Set<string>(VERBS);
const OBJECT_STATION = Object.fromEntries(OBJECTS.map(({ id, station }) => [id, station])) as Record<ObjectId, StationId | 'all'>;

function objectForStation(id: StationId): ObjectId { return id === 'index' ? 'index' : id === 'binder' ? 'register' : 'duplicate'; }
function filingReceiptPresented(state: CodexRoomState): boolean {
  if (state.filingsConsumed || state.newFindings.length === 0) return false;
  if (state.sheet?.kind === 'archive') return true;
  return state.sheet?.kind === 'reader' && state.sheet.ids.some((id) => state.newFindings.includes(id));
}
function receiptConsumption(state: CodexRoomState): Pick<CodexRoomState, 'filingsConsumed' | 'newFindings'> {
  if (!filingReceiptPresented(state)) return { filingsConsumed: state.filingsConsumed, newFindings: state.newFindings };
  const shown = state.sheet?.kind === 'reader' ? state.sheet.ids : state.newFindings;
  const remaining = state.newFindings.filter((id) => !shown.includes(id));
  return { filingsConsumed: remaining.length === 0, newFindings: remaining };
}
function stationForObject(id: ObjectId, current: StationId): StationId {
  const station = OBJECT_STATION[id];
  return station === 'all' ? current : station;
}

function intentFor(control: VerbId): CapturedPress['intent'] {
  return control.startsWith('read-') ? 'review' : 'act';
}

export function capturePress(state: CodexRoomState, control: ControlId, part?: HitPart): CapturedPress {
  const object = control.startsWith('station-') ? 'room' : control.startsWith('object-') ? control.slice(7) as ObjectId
    : control.startsWith('found-') ? 'room' : state.object;
  const verb = CONTROL_TO_VERB.has(control) ? control as VerbId : null;
  const direction = verb === 'open-register' || verb === 'lift-duplicate' || verb === 'lift-cloth-guard' ? 'open'
    : verb === 'close-register' || verb === 'leave' ? 'close'
      : verb?.startsWith('turn-') ? 'forward' : verb ? 'return' : 'none';
  return {
    object, control, ...(part ? { part } : {}), intent: verb ? intentFor(verb) : 'select', direction,
    visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch,
  };
}

export function resolvePress(state: CodexRoomState, press: CapturedPress): CapturedPress | null {
  if (press.visit !== state.visit || press.archiveEpoch !== state.archiveEpoch) return null;
  if (press.control !== 'leave' && press.sheetEpoch !== state.sheetEpoch) return null;
  if (press.object === 'room' || press.control === 'leave' || press.control === 'objects' || press.control === 'hint' || press.control === 'archive' || press.control === 'close' || press.control === 'retry-3d' || press.control.startsWith('found-') || press.control.startsWith('retry-record-')) return press;
  if (!OBJECT_BY_ID.has(press.object)) return null;
  const projected = { ...state, object: press.object, station: stationForObject(press.object, state.station) };
  const commands = availableActions(projected);
  const control = press.control as VerbId;
  const repeated = (control === 'open-register' && projected.snapshot.registerOpen)
    || (control === 'close-register' && !projected.snapshot.registerOpen)
    || (control === 'overlay-1976' && projected.snapshot.duplicateDown)
    || (control === 'lift-duplicate' && !projected.snapshot.duplicateDown && projected.snapshot.registerOpen && projected.snapshot.leaf === 'back')
    || (control === 'lift-cloth-guard' && projected.snapshot.guardLifted)
    || (control.startsWith('turn-leaf-') && projected.snapshot.leaf === (['front', 'middle', 'back'] as const)[Number(control.slice(-1)) - 1])
    ;
  if (commands.includes(control) || repeated) return press;
  const replacement = commands[0];
  return replacement ? { ...press, control: replacement, object: projected.object, direction: replacement.startsWith('turn-') ? 'forward' : 'none' } : null;
}

function feedback(state: CodexRoomState, id: FeedbackId, prior: CodexRoomSnapshotV2, occurrence: Feedback['occurrence'], nodes: readonly MotionNode[], cues: readonly AudioCue[], verbId: VerbId | null = null): Feedback {
  return { serial: state.contactSerial + 1, id, verbId, nodeIds: nodes, motionRecipeId: id, audioCueIds: cues, occurrence, priorSettledPose: prior };
}

const ACTION_FEEDBACK: Record<VerbId, { nodes: readonly MotionNode[]; cues: readonly AudioCue[] }> = {
  'read-index': { nodes: ['indexBoard'], cues: ['brass-tick'] },
  'open-register': { nodes: ['registerCover'], cues: ['cloth-creak', 'paper-brush'] },
  'close-register': { nodes: ['duplicateCard', 'clothGuard', 'leaf1972', 'leaf1974', 'registerCover'], cues: ['card-hinge', 'linen-rasp', 'paper-brush', 'board-contact'] },
  'turn-leaf-1': { nodes: ['duplicateCard', 'leaf1972', 'leaf1974'], cues: ['paper-rasp'] },
  'turn-leaf-2': { nodes: ['duplicateCard', 'leaf1974', 'leaf1972'], cues: ['paper-rasp'] },
  'turn-leaf-3': { nodes: ['duplicateCard', 'leaf1974', 'leaf1972', 'leaf1976'], cues: ['paper-rasp'] },
  'read-leaf-1': { nodes: ['leaf1974'], cues: ['paper-tick'] },
  'read-leaf-2': { nodes: ['leaf1972'], cues: ['paper-tick'] },
  'read-leaf-3': { nodes: ['leaf1976'], cues: ['paper-tick'] },
  'overlay-1976': { nodes: ['duplicateCard'], cues: ['card-hinge', 'felt-contact'] },
  'read-comparison': { nodes: ['duplicateCard'], cues: ['paper-tick'] },
  'lift-duplicate': { nodes: ['duplicateCard'], cues: ['hinge-tick'] },
  'lift-cloth-guard': { nodes: ['clothGuard'], cues: ['linen-rasp'] },
  'read-repair-note': { nodes: ['clothGuard'], cues: ['linen-tick'] },
  leave: { nodes: ['doorLever', 'doorLatch', 'doorLeaf'], cues: ['latch', 'hinge'] },
};
const REPEAT_CUES: Record<VerbId, readonly AudioCue[]> = {
  'read-index': ['brass-tick'], 'open-register': ['paper-tick'], 'close-register': ['board-contact'],
  'turn-leaf-1': ['paper-tick'], 'turn-leaf-2': ['paper-tick'], 'turn-leaf-3': ['paper-tick'],
  'read-leaf-1': ['paper-tick'], 'read-leaf-2': ['paper-tick'], 'read-leaf-3': ['paper-tick'],
  'overlay-1976': ['paper-tick'], 'read-comparison': ['paper-tick'], 'lift-duplicate': ['hinge-tick'],
  'lift-cloth-guard': ['linen-tick'], 'read-repair-note': ['linen-tick'], leave: ['latch'],
};
const REPEAT_NODES: Record<VerbId, readonly MotionNode[]> = {
  'read-index': ['indexBoard'], 'open-register': ['registerCover'], 'close-register': ['registerCover'],
  'turn-leaf-1': ['leaf1974'], 'turn-leaf-2': ['leaf1972'], 'turn-leaf-3': ['leaf1976'],
  'read-leaf-1': ['leaf1974'], 'read-leaf-2': ['leaf1972'], 'read-leaf-3': ['leaf1976'],
  'overlay-1976': ['duplicateCard'], 'read-comparison': ['duplicateCard'], 'lift-duplicate': ['duplicateCard'],
  'lift-cloth-guard': ['clothGuard'], 'read-repair-note': ['clothGuard'], leave: ['doorLever'],
};

function mainComplete(s: CodexRoomSnapshotV2): boolean { return s.indexSeen && s.seen1972 && s.seen1974 && s.seen1976 && s.compared; }
function ordered(ids: Iterable<RecordId>): readonly RecordId[] {
  const keep = new Set(ids);
  return CODEX_ROOM_RECORDS.filter(({ id }) => keep.has(id as RecordId)).map(({ id }) => id as RecordId);
}
function addFindings(s: CodexRoomSnapshotV2, ids: readonly RecordId[]): CodexRoomSnapshotV2 {
  const next = ordered([...s.found, ...ids]);
  return next.length === s.found.length ? s : { ...s, found: next };
}
function findingsFor(verb: VerbId, prior: CodexRoomSnapshotV2, after: CodexRoomSnapshotV2): readonly RecordId[] {
  const ids: RecordId[] = [];
  if (verb === 'read-index') ids.push('codex-room-binding-order', 'codex-room-index');
  if (verb === 'open-register' && !prior.registerOpen) ids.push('codex-room-leaf-1974');
  if (verb === 'turn-leaf-1' || verb === 'read-leaf-1') ids.push('codex-room-leaf-1974');
  if (verb === 'turn-leaf-2' || verb === 'read-leaf-2') ids.push('codex-room-leaf-1972');
  if ((verb === 'turn-leaf-3' && !(prior.leaf === 'back' && prior.duplicateDown)) || verb === 'read-leaf-3') ids.push('codex-room-leaf-1976');
  if (verb === 'overlay-1976' || verb === 'read-comparison') ids.push('codex-room-corrected-duplicate', 'codex-room-duplicate-text');
  if (verb === 'lift-cloth-guard' || verb === 'read-repair-note') ids.push('codex-room-repaired-binding');
  const eligible = verb === 'read-index' || verb.startsWith('read-leaf-') || verb === 'read-comparison' || verb === 'read-repair-note'
    || (verb === 'open-register' && !prior.registerOpen)
    || (verb === 'turn-leaf-1' && prior.leaf !== 'front')
    || (verb === 'turn-leaf-2' && prior.leaf !== 'middle')
    || (verb === 'turn-leaf-3' && !(prior.leaf === 'back' && prior.duplicateDown) && prior.leaf !== 'back')
    || (verb === 'overlay-1976' && !prior.duplicateDown)
    || (verb === 'lift-cloth-guard' && !prior.guardLifted);
  const proposed = addFindings(after, ids);
  if (eligible && mainComplete(proposed) && !proposed.found.includes(MAIN_ID)) ids.push(MAIN_ID);
  return ids.filter((id) => !prior.found.includes(id));
}

function targetFor(verb: VerbId, s: CodexRoomSnapshotV2): Partial<CodexRoomSnapshotV2> {
  switch (verb) {
    case 'read-index': return { indexRaised: true, indexSeen: true };
    case 'open-register': return s.registerOpen ? {} : { registerOpen: true, leaf: 'front', seen1974: true };
    case 'close-register': return { registerOpen: false, leaf: null, duplicateDown: false, guardLifted: false };
    case 'turn-leaf-1': return { leaf: 'front', seen1974: true, duplicateDown: false };
    case 'turn-leaf-2': return { leaf: 'middle', seen1972: true, duplicateDown: false };
    case 'turn-leaf-3': return s.duplicateDown && s.leaf === 'back'
      ? { duplicateDown: false }
      : { leaf: 'back', seen1976: true, duplicateDown: false };
    case 'read-leaf-1': return { seen1974: true };
    case 'read-leaf-2': return { seen1972: true };
    case 'read-leaf-3': return { seen1976: true };
    case 'overlay-1976': return { duplicateDown: true, compared: true, seen1976: true };
    case 'read-comparison': return { compared: true, seen1976: true };
    case 'lift-duplicate': return { duplicateDown: false };
    case 'lift-cloth-guard': return { guardLifted: true };
    case 'read-repair-note': return {};
    case 'leave': return {};
  }
}

function captionFor(verb: VerbId, prior: CodexRoomSnapshotV2): string {
  if (verb === 'open-register' && prior.registerOpen) return COPY.caption['open-repeat'];
  if (verb === 'turn-leaf-3' && prior.leaf === 'back' && prior.duplicateDown) return COPY.caption['back-lift-only'];
  if (verb === 'turn-leaf-1' && prior.duplicateDown) return COPY.caption['turn-front-from-overlay'];
  if (verb === 'turn-leaf-2' && prior.duplicateDown) return COPY.caption['turn-middle-from-overlay'];
  if (verb === 'close-register' && !prior.registerOpen) return COPY.caption['close-register'];
  return COPY.caption[verb];
}

function openRecords(state: CodexRoomState, ids: readonly RecordId[], firstFinding: boolean, linkedIds: readonly RecordId[] = []): CodexStep {
  const request = state.request + 1;
  const sheetEpoch = state.sheetEpoch + 1;
  const orderedIds = ids;
  const firstMain = firstFinding && orderedIds.includes(MAIN_ID);
  const visibleIds = firstMain ? [MAIN_ID] : orderedIds;
  return {
    state: { ...state, request, sheetEpoch, sheet: { kind: 'reader', ids: visibleIds, request, firstFinding: firstMain, ...(linkedIds.length && !firstMain ? { linkedIds } : {}) }, readerItems: visibleIds.map(() => null), failedRecords: [], pending: null },
    effects: visibleIds.length ? [{ type: 'open-records', ids: visibleIds, request, visit: state.visit, sheetEpoch, archiveEpoch: state.archiveEpoch }] : [],
  };
}

function motionFrameFor(verb: VerbId): FrameId {
  if (verb === 'read-index') return 'index-motion';
  if (verb === 'open-register' || verb === 'close-register') return 'cover-motion';
  if (verb.startsWith('turn-leaf-') || verb.startsWith('read-leaf-')) return 'leaf-motion';
  if (verb === 'overlay-1976' || verb === 'read-comparison' || verb === 'lift-duplicate') return 'duplicate-motion';
  if (verb === 'lift-cloth-guard' || verb === 'read-repair-note') return 'guard-motion';
  return 'door-motion';
}

function evidenceFrameFor(verb: VerbId): FrameId {
  if (verb === 'read-index') return 'index-evidence';
  if (verb === 'read-leaf-1' || verb === 'turn-leaf-1') return 'leaf-1-evidence';
  if (verb === 'read-leaf-2' || verb === 'turn-leaf-2') return 'leaf-2-evidence';
  if (verb === 'read-leaf-3' || verb === 'turn-leaf-3') return 'leaf-3-evidence';
  if (verb === 'overlay-1976' || verb === 'read-comparison') return 'comparison';
  if (verb === 'lift-cloth-guard' || verb === 'read-repair-note') return 'repair';
  return verb === 'open-register' || verb === 'close-register' ? 'cover-inspection' : 'door-motion';
}

function commit(state: CodexRoomState, next: CodexRoomSnapshotV2, effects: CodexEffect[]): CodexRoomState {
  if (JSON.stringify(state.snapshot) === JSON.stringify(next)) return state;
  effects.push({ type: 'commit', snapshot: next, expectedArchiveEpoch: state.archiveEpoch });
  return { ...state, snapshot: next };
}

function stateKey(state: CodexRoomState, row: HintRow, target: ObjectId): string {
  const s = state.snapshot;
  let relevant = '';
  if (row === 'index' || row === 'recover-index' || row === 'main-repair-index') relevant = `${s.indexRaised}|${s.indexSeen}|${s.found.includes('codex-room-index')}|${s.found.includes('codex-room-binding-order')}`;
  else if (row.startsWith('guard-')) relevant = `${s.registerOpen}|${s.guardLifted}|${s.found.includes('codex-room-repaired-binding')}`;
  else if (row === 'open-register' || row === 'recover-leaf-shut') relevant = `${s.registerOpen}|${s.leaf}|${s.seen1974}`;
  else if (row === 'missing-1972' || row === 'missing-1976' || row.startsWith('recover-turn-') || row.startsWith('recover-read-')) relevant = `${s.registerOpen}|${s.leaf}|${s.duplicateDown}|${s.seen1972}|${s.seen1974}|${s.seen1976}`;
  else if (row.startsWith('comparison') || row === 'main-repair-comparison' || row === 'recover-comparison' || row === 'recover-back-covered') relevant = `${s.registerOpen}|${s.leaf}|${s.duplicateDown}|${s.compared}|${s.seen1976}|${s.found.includes('codex-room-corrected-duplicate')}|${s.found.includes('codex-room-duplicate-text')}`;
  else if (row === 'archive') relevant = s.found.join(',');
  return `${row}|${target}|${relevant}`;
}

export function hintTarget(state: CodexRoomState): { readonly row: HintRow; readonly target: ObjectId } {
  const s = state.snapshot;
  if (state.explicitlySelected && state.object === 'door') return { row: 'door', target: 'door' };
  if (state.explicitlySelected && state.object === 'cloth-guard' && !s.found.includes('codex-room-repaired-binding')) {
    return !s.registerOpen ? { row: 'guard-shut', target: 'cloth-guard' } : s.guardLifted ? { row: 'guard-up', target: 'cloth-guard' } : { row: 'guard-down', target: 'cloth-guard' };
  }
  const phase = phaseFor(state);
  if (phase === 'S0') return { row: 'index', target: 'index' };
  if (phase === 'S1') return { row: 'open-register', target: 'register' };
  if (phase === 'S2') return !s.seen1972 ? { row: 'missing-1972', target: s.registerOpen ? 'leaf-2' : 'register' } : { row: 'missing-1976', target: s.registerOpen ? 'leaf-3' : 'register' };
  if (phase === 'S3') return !s.registerOpen || s.leaf !== 'back'
    ? { row: 'comparison-needs-back', target: s.registerOpen ? 'leaf-3' : 'register' }
    : s.duplicateDown ? { row: 'comparison-down-unfiled', target: 'duplicate' } : { row: 'comparison-ready', target: 'duplicate' };
  if (phase === 'S3R') return s.duplicateDown ? { row: 'main-repair-comparison', target: 'duplicate' } : { row: 'main-repair-index', target: 'index' };
  if (phase === 'S4') {
    const order: readonly RecordId[] = ['codex-room-binding-order', 'codex-room-repaired-binding', 'codex-room-corrected-duplicate', 'codex-room-index', 'codex-room-leaf-1972', 'codex-room-leaf-1974', 'codex-room-leaf-1976', 'codex-room-duplicate-text'];
    const missing = order.find((id) => !s.found.includes(id));
    if (missing === 'codex-room-binding-order' || missing === 'codex-room-index') return { row: 'recover-index', target: 'index' };
    if (missing === 'codex-room-repaired-binding') return !s.registerOpen ? { row: 'guard-shut', target: 'cloth-guard' } : s.guardLifted ? { row: 'guard-up', target: 'cloth-guard' } : { row: 'guard-down', target: 'cloth-guard' };
    if (missing === 'codex-room-corrected-duplicate' || missing === 'codex-room-duplicate-text') return !s.registerOpen ? { row: 'recover-leaf-shut', target: 'register' } : s.leaf !== 'back' ? { row: 'recover-turn-3', target: 'leaf-3' } : s.duplicateDown ? { row: 'comparison-down-unfiled', target: 'duplicate' } : { row: 'comparison-ready', target: 'duplicate' };
    const n: LeafNumber = missing === 'codex-room-leaf-1972' ? 2 : missing === 'codex-room-leaf-1974' ? 1 : 3;
    const target = LEAF_FOR_NUMBER[n];
    if (!s.registerOpen) return { row: 'recover-leaf-shut', target: 'register' };
    if (s.leaf !== target) return { row: `recover-turn-${n}`, target: LEAF_OBJECT[target] };
    if (n === 3 && s.duplicateDown) return { row: 'recover-back-covered', target: 'duplicate' };
    return { row: `recover-read-${n}`, target: LEAF_OBJECT[target] };
  }
  return { row: 'archive', target: state.object };
}

function validUtility(state: CodexRoomState, action: CodexAction): CodexStep | null {
  const interfaceFeedback = (id: FeedbackId, nodes: readonly MotionNode[], cues: readonly AudioCue[]) => ({
    contactSerial: state.contactSerial + 1,
    feedback: feedback(state, id, state.snapshot, 'interface', nodes, cues),
  });
  if (action.type === 'select-station') {
    if (!STATION_IDS.includes(action.id)) return { state, effects: [] };
    if (action.id === state.station) return { state: { ...state, ...receiptConsumption(state), pending: null, caption: COPY.caption[`station.${action.id}`], captionNote: null }, effects: [] };
    const object = objectForStation(action.id);
    return { state: { ...state, ...receiptConsumption(state), station: action.id, object, explicitlySelected: false, frame: action.id, yaw: 0, sheet: null, sheetEpoch: state.sheetEpoch + (state.sheet ? 1 : 0), pending: null, contact: 'rest', ...interfaceFeedback('station-select', ['camera'], ['wood-tick']), caption: COPY.caption[`station.${action.id}`], captionNote: null }, effects: [] };
  }
  if (action.type === 'select-object') {
    if (!OBJECT_BY_ID.has(action.id)) return { state, effects: [] };
    const target = stationForObject(action.id, state.station);
    const sheetEpoch = state.sheet ? state.sheetEpoch + 1 : state.sheetEpoch;
    return { state: { ...state, ...receiptConsumption(state), station: target, object: action.id, explicitlySelected: true, frame: `fit-${action.id}`, yaw: target === state.station ? state.yaw : 0, sheet: null, sheetEpoch, pending: null, contact: 'rest', ...interfaceFeedback('object-select', ['focusCorners', 'camera'], ['wood-tick']), caption: COPY.caption[`object.${action.id}`], captionNote: null }, effects: [{ type: 'focus', target: `fit-${action.id}` }] };
  }
  if (action.type === 'open-objects' || action.type === 'open-archive' || action.type === 'hint') {
    const sheetEpoch = state.sheetEpoch + 1;
    if (action.type === 'open-objects') return { state: { ...state, ...receiptConsumption(state), sheet: { kind: 'objects' }, sheetEpoch, pending: null, ...interfaceFeedback('objects-open', ['sheet'], ['paper-tick-interface']), caption: COPY.caption.objects, captionNote: null }, effects: [] };
    if (action.type === 'open-archive') return { state: { ...state, ...receiptConsumption(state), sheet: { kind: 'archive' }, sheetEpoch, pending: null, ...interfaceFeedback('archive-open', ['sheet'], ['paper-tick-interface']), caption: COPY.caption.archive, captionNote: null }, effects: [] };
    const selected = hintTarget(state);
    const key = stateKey(state, selected.row, selected.target);
    const rung = state.hint?.key === key ? Math.min(3, state.hint.rung + 1) as 1 | 2 | 3 : 1;
    const targetStation = stationForObject(selected.target, state.station);
    const next = { ...state, ...receiptConsumption(state), station: targetStation, object: selected.target, explicitlySelected: state.explicitlySelected, frame: `fit-${selected.target}` as FrameId, yaw: targetStation === state.station ? state.yaw : 0, sheet: { kind: 'hint' as const, row: selected.row, rung }, sheetEpoch, hint: { ...selected, rung, key }, pending: null, ...interfaceFeedback('hint-open', ['sheet', 'focusCorners', 'camera'], ['paper-tick-interface']), contact: 'rest' as const, caption: COPY.caption.hint, captionNote: null };
    return { state: next, effects: [{ type: 'focus', target: `fit-${selected.target}` }] };
  }
  if (action.type === 'close-sheet' || action.type === 'escape') {
    if (!state.sheet) return action.type === 'escape'
      ? { state: { ...state, frame: state.station, pending: null, ...interfaceFeedback('escape-wide', ['camera', 'focusCorners'], []) }, effects: [] }
      : { state: state.pending ? { ...state, pending: null } : state, effects: [] };
    const wasMain = state.sheet.kind === 'reader' && state.sheet.ids.includes(MAIN_ID);
    const next = { ...state, ...receiptConsumption(state), sheet: null, sheetEpoch: state.sheetEpoch + 1, request: state.request + 1, pending: null, ...interfaceFeedback('sheet-close', ['sheet'], ['paper-tick-interface']) };
    return { state: { ...next, frame: state.frame, hint: state.hint, caption: wasMain ? COPY.caption['main-close'] : COPY.caption.close, captionNote: null }, effects: [] };
  }
  if (action.type === 'leave') {
    if (state.frame === 'door-motion') return { state, effects: [] };
    const fb = feedback(state, 'leave', state.snapshot, 'first', ACTION_FEEDBACK.leave.nodes, ACTION_FEEDBACK.leave.cues, 'leave');
    return { state: { ...state, sheet: null, sheetEpoch: state.sheetEpoch + 1, request: state.request + 1, pending: null, press: null, contact: 'released', contactSerial: state.contactSerial + 1, feedback: fb, frame: 'door-motion' }, effects: [{ type: 'leave' }] };
  }
  if (action.type === 'look') return state.sheet ? { state, effects: [] } : { state: { ...state, yaw: Math.max(-90, Math.min(90, action.yaw)), frame: state.frame.startsWith('fit-') ? state.station : state.frame, pending: null, ...interfaceFeedback('head-turn', ['camera'], []) }, effects: [] };
  if (action.type === 'retry-3d') return { state: { ...state, graphics: 'retrying', ...interfaceFeedback('reader-retry', ['camera'], ['wood-tick']), caption: COPY.caption['retry-3d'], captionNote: null }, effects: [] };
  if (action.type === 'graphics-lost' || action.type === 'graphics-failed') {
    const caption = action.type === 'graphics-lost' ? COPY.caption['graphics-lost'] : COPY.caption['graphics-failed'];
    const changed = { ...state, graphics: 'text' as const, ...interfaceFeedback('graphics-change', [], []), caption, captionNote: null };
    return state.pending
      ? step(changed, { type: 'presentation-settled', motionSerial: state.pending.motionSerial })
      : { state: changed, effects: [] };
  }
  if (action.type === 'graphics-ready') return { state: { ...state, graphics: 'ready', ...interfaceFeedback('graphics-change', [], []), caption: COPY.caption['graphics-ready'], captionNote: null }, effects: [] };
  if (action.type === 'consume-filings') return { state: { ...state, ...receiptConsumption(state) }, effects: [] };
  if (action.type === 'initialize-reader') {
    const sheet = state.sheet;
    if (sheet?.kind !== 'reader' || sheet.ids.length !== 1 || state.readerItems.length === sheet.ids.length) return { state, effects: [] };
    const id = sheet.ids[0];
    if (!id || !state.snapshot.found.includes(id)) return { state, effects: [] };
    const request = state.request + 1;
    return { state: { ...state, request, sheet: { ...sheet, request }, readerItems: [null], failedRecords: [] }, effects: [{ type: 'open-records', ids: [id], request, visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch }] };
  }
  return null;
}

function runUtility(state: CodexRoomState, action: CodexAction): CodexStep {
  return validUtility(state, action) ?? { state, effects: [] };
}

function settleTextPresentation(state: CodexRoomState, effects: readonly CodexEffect[]): CodexStep {
  if (state.graphics !== 'text' || !state.pending) return { state, effects };
  const settled = step(state, { type: 'presentation-settled', motionSerial: state.pending.motionSerial });
  return { state: settled.state, effects: [...effects, ...settled.effects] };
}

export function step(state: CodexRoomState, action: CodexAction): CodexStep {
  if (action.type === 'write-result') {
    const receipt: Receipt = action.result === 'device' ? 'device' : 'visit';
    return { state: { ...state, receipt }, effects: [] };
  }
  if (action.type === 'archive-replaced') {
    const fresh = restore(action.snapshot, null, action.findings, action.archiveEpoch, 'reload');
    return { state: fresh, effects: [] };
  }
  if (action.type === 'archive-reentry') {
    return restore(action.snapshot, state, action.findings, action.archiveEpoch, 'archive', action.requestedRecord);
  }
  if (action.type === 'presentation-settled') {
    if (!state.pending || state.pending.motionSerial !== action.motionSerial || state.pending.visit !== state.visit || state.pending.archiveEpoch !== state.archiveEpoch || state.pending.sheetEpoch !== state.sheetEpoch) return { state, effects: [] };
    const pending = state.pending;
    if (!pending.ids?.length) return { state: { ...state, frame: pending.settledFrame ?? state.frame, pending: null }, effects: [] };
    const opened = openRecords(state, pending.ids, pending.firstFinding, pending.linkedIds);
    return { state: { ...opened.state, frame: pending.settledFrame ?? state.frame, pending: null }, effects: opened.effects };
  }
  if (action.type === 'reader-resolved' || action.type === 'reader-rejected') {
    const sheet = state.sheet;
    if (!sheet || sheet.kind !== 'reader' || sheet.request !== action.request || !sheet.ids.includes(action.id)
      || state.visit !== action.visit || state.sheetEpoch !== action.sheetEpoch || state.archiveEpoch !== action.archiveEpoch) return { state, effects: [] };
    const items = [...state.readerItems];
    const idx = sheet.ids.indexOf(action.id);
    items[idx] = action.type === 'reader-resolved' ? action.item : null;
    const failed = new Set(state.failedRecords);
    if (action.type === 'reader-rejected' || action.item === null) failed.add(action.id); else failed.delete(action.id);
    return { state: { ...state, readerItems: items, failedRecords: ordered(failed) }, effects: [] };
  }
  if (action.type === 'retry-record') {
    const sheet = state.sheet;
    if (!sheet || sheet.kind !== 'reader' || !sheet.ids.includes(action.id) || !state.failedRecords.includes(action.id)) return { state, effects: [] };
    const request = state.request + 1;
    const sheetEpoch = state.sheetEpoch + 1;
    const unresolved = sheet.ids.filter((id, index) => id === action.id || state.readerItems[index] === null || state.readerItems[index] === undefined);
    return { state: { ...state, request, sheetEpoch, sheet: { ...sheet, request }, readerItems: sheet.ids.map((id, index) => unresolved.includes(id) ? null : state.readerItems[index] ?? null), failedRecords: state.failedRecords.filter((id) => !unresolved.includes(id)) }, effects: [{ type: 'open-records', ids: unresolved, request, visit: state.visit, sheetEpoch, archiveEpoch: state.archiveEpoch }] };
  }
  if (action.type === 'capture-press') return { state: { ...state, press: action.press }, effects: [] };
  if (action.type === 'cancel-press') return { state: { ...state, press: null }, effects: [] };
  const utility = validUtility(state, action);
  if (utility) return utility;
  if (action.type === 'select-station' || action.type === 'select-object' || action.type === 'look'
    || action.type === 'hint' || action.type === 'open-objects' || action.type === 'open-archive' || action.type === 'close-sheet' || action.type === 'escape'
    || action.type === 'retry-3d' || action.type === 'graphics-lost' || action.type === 'graphics-ready' || action.type === 'graphics-failed' || action.type === 'leave') return { state, effects: [] };

  if (action.type !== 'activate' || action.repeat) return { state, effects: [] };
  if ((action.captured && action.captured.control !== action.control)
    || (action.visit !== undefined && action.visit !== state.visit)
    || (action.sheetEpoch !== undefined && action.sheetEpoch !== state.sheetEpoch && action.control !== 'leave')
    || (action.archiveEpoch !== undefined && action.archiveEpoch !== state.archiveEpoch)) return { state, effects: [] };
  const captured = action.captured ?? capturePress(state, action.control);
  const valid = resolvePress(state, captured);
  if (!valid) return { state, effects: [] };
  if (valid.control === 'leave') return runUtility(state, { type: 'leave' });
  if (valid.control === 'objects') return runUtility(state, { type: 'open-objects' });
  if (valid.control === 'archive') return runUtility(state, { type: 'open-archive' });
  if (valid.control === 'hint') return runUtility(state, { type: 'hint' });
  if (valid.control === 'close') return runUtility(state, { type: 'close-sheet' });
  if (valid.control === 'retry-3d') return runUtility(state, { type: 'retry-3d' });
  if (valid.control.startsWith('found-')) {
    const id = valid.control.slice(6) as RecordId;
    if (!RECORD_IDS.includes(id) || !state.snapshot.found.includes(id)) return { state, effects: [] };
    const opened = openRecords(state, [id], false);
    return { state: { ...opened.state, contactSerial: state.contactSerial + 1, feedback: feedback(state, 'reader-open', state.snapshot, 'interface', ['sheetPage'], ['paper-tick-interface']) }, effects: opened.effects };
  }
  if (valid.control.startsWith('retry-record-')) return step(state, { type: 'retry-record', id: valid.control.slice('retry-record-'.length) as RecordId });
  if (valid.control.startsWith('station-')) return runUtility(state, { type: 'select-station', id: valid.control.slice(8) as StationId });
  if (valid.control.startsWith('object-')) return runUtility(state, { type: 'select-object', id: valid.control.slice(7) as ObjectId });
  if (state.sheet) return { state, effects: [] };
  const verb = valid.control as VerbId;
  if (!VERBS.includes(verb)) return { state, effects: [] };
  const verbTarget = valid.control as VerbId;
  const commandState = { ...state, object: valid.object as ObjectId, station: stationForObject(valid.object as ObjectId, state.station) };
  const prior = state.snapshot;
  const patch = targetFor(verbTarget, prior);
  const prospective = { ...prior, ...patch } as CodexRoomSnapshotV2;
  const foundNow = findingsFor(verbTarget, prior, prospective);
  const nextSnapshot = addFindings(prospective, foundNow);
  const accepted = { ...commandState, station: verbTarget === 'leave' ? state.station : (verbTarget === 'read-index' ? 'index' : ['overlay-1976', 'read-comparison'].includes(verbTarget) ? 'frame' : 'binder'), object: verbTarget === 'leave' ? 'door' : verbTarget === 'read-index' ? 'index' : verbTarget === 'open-register' ? 'leaf-1' : verbTarget === 'close-register' ? 'register' : verbTarget.startsWith('turn-leaf-') || verbTarget.startsWith('read-leaf-') ? `leaf-${verbTarget.slice(-1)}` as ObjectId : ['overlay-1976', 'read-comparison', 'lift-duplicate'].includes(verbTarget) ? 'duplicate' : 'cloth-guard', explicitlySelected: state.explicitlySelected || valid.part !== undefined };
  const base = { ...accepted, sheet: null, sheetEpoch: state.sheetEpoch, request: state.request, pending: null, press: null, motionSerial: state.motionSerial + 1, contact: 'released' as const, contactSerial: state.contactSerial + 1, feedback: null };
  const repeated = JSON.stringify(prior) === JSON.stringify(prospective)
    && (!verbTarget.startsWith('read-') || state.lastVerb === verbTarget);
  const backLiftOnly = verbTarget === 'turn-leaf-3' && prior.leaf === 'back' && prior.duplicateDown;
  const descriptor = backLiftOnly
    ? feedback(state, 'lift-duplicate', prior, 'first', ['duplicateCard'], ['hinge-tick'], verbTarget)
    : repeated
    ? feedback(state, 'repeat-contact', prior, 'repeat-stop', REPEAT_NODES[verbTarget], REPEAT_CUES[verbTarget], verbTarget)
    : feedback(state, verbTarget, prior, 'first', ACTION_FEEDBACK[verbTarget].nodes, ACTION_FEEDBACK[verbTarget].cues, verbTarget);
  const caption = captionFor(verbTarget, prior);
  const effects: CodexEffect[] = [];
  const saved = commit({ ...base, feedback: descriptor }, nextSnapshot, effects);
  const added = saved.snapshot.found.filter((id) => !state.snapshot.found.includes(id));
  let next: CodexRoomState = { ...saved, feedback: descriptor, lastVerb: verbTarget, contact: 'released', caption, captionNote: null, newFindings: ordered([...state.newFindings, ...added]), filingsConsumed: added.length ? false : state.filingsConsumed, frame: motionFrameFor(verbTarget), pending: { firstFinding: false, settledFrame: evidenceFrameFor(verbTarget), motionSerial: base.motionSerial, visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch } };
  if (added.includes(MAIN_ID)) {
    return settleTextPresentation({ ...next, pending: { id: MAIN_ID, ids: [MAIN_ID], firstFinding: true, settledFrame: evidenceFrameFor(verbTarget), motionSerial: base.motionSerial, visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch } }, effects);
  }
  if (verbTarget === 'read-index' || verbTarget.startsWith('read-leaf-') || verbTarget === 'read-comparison' || verbTarget === 'read-repair-note') {
    const ids = verbTarget === 'read-index' ? ['codex-room-index', 'codex-room-binding-order'] as RecordId[]
      : verbTarget === 'read-comparison' ? ['codex-room-corrected-duplicate'] as RecordId[]
        : verbTarget === 'read-repair-note' ? ['codex-room-repaired-binding'] as RecordId[]
          : [verbTarget === 'read-leaf-1' ? 'codex-room-leaf-1974' : verbTarget === 'read-leaf-2' ? 'codex-room-leaf-1972' : 'codex-room-leaf-1976'] as RecordId[];
    const linkedIds = verbTarget === 'read-comparison'
      ? (['codex-room-leaf-1976', 'codex-room-duplicate-text'] as RecordId[]).filter((id) => next.snapshot.found.includes(id))
      : [];
    next = { ...next, pending: { ids, linkedIds, firstFinding: false, settledFrame: evidenceFrameFor(verbTarget), motionSerial: base.motionSerial, visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch } };
  }
  if (verbTarget === 'leave') effects.push({ type: 'leave' });
  return settleTextPresentation(next, effects);
}

export function withWriteResult(state: CodexRoomState, result: WriteResult): CodexRoomState {
  if (result === 'stale-epoch') return state;
  return { ...state, receipt: result === 'device' ? 'device' : 'visit' };
}

export function hotspotActions(state: CodexRoomState, part: HitPart): readonly CodexAction[] {
  const binding = HIT_BINDINGS.find((candidate) => candidate.part === part);
  if (!binding || state.sheet) return [];
  if (binding.object === 'door') return [{ type: 'activate', control: 'leave', captured: capturePress(state, 'leave', part) }];
  const desiredStation = binding.station === 'all' ? state.station : binding.station;
  const target = binding.object;
  if (state.station !== desiredStation) return [{ type: 'select-station', id: desiredStation }, { type: 'select-object', id: target }];
  const select: CodexAction[] = state.object === target ? [] : [{ type: 'select-object', id: target }];
  const selectAction = select[0];
  const projected = selectAction ? step(state, selectAction).state : state;
  const available = availableActions(projected);
  const activate: CodexAction[] = available[0] ? [{ type: 'activate', control: available[0], captured: capturePress(projected, available[0], part) }] : [];
  return [...select, ...activate];
}

export function stepWithAdapter(state: CodexRoomState, action: CodexAction, adapter: CodexProgressAdapter): CodexStep {
  const result = step(state, action);
  const effect = result.effects.find((entry): entry is Extract<CodexEffect, { type: 'commit' }> => entry.type === 'commit');
  if (!effect) return result;
  const writeResult = adapter.commitCodexRoom(effect.snapshot, effect.expectedArchiveEpoch);
  return { state: withWriteResult(result.state, writeResult), effects: result.effects.filter((entry) => entry.type !== 'commit') };
}

export { CODEX_ROOM_RECORDS, LEAF_NUMBER };
