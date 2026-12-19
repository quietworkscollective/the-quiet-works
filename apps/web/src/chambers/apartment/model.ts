import {
  initialApartmentSnapshot,
  normalizeApartmentSnapshot,
  type ApartmentSnapshotV1,
  type ApartmentRecordId,
  type DiscoveryStore,
} from '@tqw/engine';
import { APARTMENT_RECORDS, HIT_BINDINGS, MODEL_NODES, OBJECTS, STATIONS, type ApartmentSealedItem, type CapturedPress, type ControlId, type HintRow, type ObjectId, type RecordId, type StationId, type VerbId } from './contract.ts';
import { COPY } from './copy.ts';

export type FrameId = StationId | 'transmitter-reveal' | 'saucer-reveal' | `fit-${ObjectId}`;
export type HintTarget = ObjectId | 'objects';
export type ApartmentReaderId = RecordId;
export type Sheet =
  | { readonly kind: 'objects' | 'archive' }
  | { readonly kind: 'hint'; readonly row: HintRow; readonly target: HintTarget; readonly rung: 1 | 2 | 3 }
  | { readonly kind: 'reader'; readonly ids: readonly ApartmentRecordId[]; readonly request: number }
  | { readonly kind: 'transcription'; readonly object: 'table-plate' | 'service-tag' };

export type ApartmentModelNode = (typeof MODEL_NODES)[number];
export type ApartmentAudioCueId = 'brass-scrape' | 'hinge-stop' | 'hinge' | 'latch-click' | 'ratchet-click' | 'padded-knock' | 'brass-tick' | 'paper-flick' | 'paper-tick' | 'wood-tick' | 'tin-tick' | 'case-click' | 'paper' | 'case-tick' | 'case-tap' | 'paper-rustle' | 'ceramic-tick' | 'ceramic-scrape' | 'magnet-snap' | 'cloth-brush' | 'cloth-sigh' | 'metal-tick' | 'latch' | 'door';
export type ApartmentMotionRecipeId = VerbId | 'repeat-contact' | 'test.repeat-shutter-stop' | 'set-cup-down-turned' | 'guard.open-first' | 'guard.lift-first' | 'guard.phone-down' | 'stop.flap-open' | 'stop.flap-closed' | 'stop.phone-down' | 'stop.cup-down' | 'stop.cushion-down';
export interface ApartmentFeedback {
  readonly serial: number;
  readonly verbId: VerbId;
  readonly nodeIds: readonly ApartmentModelNode[];
  readonly motionRecipeId: ApartmentMotionRecipeId;
  readonly audioCueIds: readonly ApartmentAudioCueId[];
  readonly occurrence: 'first' | 'repeat-stop' | 'guard';
  readonly priorSettledPose: ApartmentSnapshotV1;
}

export interface ApartmentState {
  readonly snapshot: ApartmentSnapshotV1;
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
  readonly press: CapturedPress | null;
  readonly contact: 'rest' | 'pressed' | 'released' | 'stop';
  readonly contactSerial: number;
  readonly feedback: ApartmentFeedback | null;
  readonly caption: string;
  readonly callout: string | null;
  readonly comparisonMade: boolean;
  readonly hint: { readonly row: HintRow; readonly target: HintTarget; readonly rung: 1 | 2 | 3; readonly signature?: string } | null;
  readonly receipt: 'unattempted' | 'device' | 'visit';
  readonly newFindings: readonly ApartmentRecordId[];
  readonly readerItems: readonly ApartmentSealedItem[];
  readonly failedRecords: readonly ApartmentRecordId[];
  readonly graphics: 'loading' | 'ready' | 'text' | 'retrying';
}

export type ApartmentAction =
  | { readonly type: 'select-station'; readonly id: StationId }
  | { readonly type: 'select-object'; readonly id: ObjectId }
  | { readonly type: 'activate'; readonly control: ControlId; readonly part?: CapturedPress['part']; readonly captured?: CapturedPress; readonly visit?: number; readonly sheetEpoch?: number; readonly archiveEpoch?: number }
  | { readonly type: 'activate-fitting'; readonly object: ObjectId; readonly part: NonNullable<CapturedPress['part']>; readonly visit?: number; readonly sheetEpoch?: number; readonly archiveEpoch?: number }
  | { readonly type: 'press-down'; readonly press: CapturedPress }
  | { readonly type: 'cancel-press'; readonly press?: CapturedPress }
  | { readonly type: 'look'; readonly yaw: number }
  | { readonly type: 'escape' | 'open-objects' | 'open-archive' | 'hint' | 'close-sheet' | 'retry-3d' | 'graphics-lost' | 'graphics-ready' | 'graphics-failed' | 'leave' }
  | { readonly type: 'open-found'; readonly id: ApartmentRecordId }
  | { readonly type: 'reader-resolved'; readonly request: number; readonly id: ApartmentRecordId; readonly item: ApartmentSealedItem | null; readonly visit: number; readonly archiveEpoch: number; readonly sheetEpoch: number }
  | { readonly type: 'reader-failed'; readonly request: number; readonly id: ApartmentRecordId; readonly visit: number; readonly archiveEpoch: number; readonly sheetEpoch: number }
  | { readonly type: 'retry-record'; readonly id: ApartmentRecordId }
  | { readonly type: 'archive-replaced'; readonly snapshot: unknown; readonly findings: readonly string[]; readonly archiveEpoch: number }
  | { readonly type: 'write-result'; readonly result: 'device' | 'visit' | 'stale-epoch' };

export type ApartmentEffect =
  | { readonly type: 'commit'; readonly snapshot: ApartmentSnapshotV1; readonly expectedArchiveEpoch: number }
  | { readonly type: 'open-records'; readonly ids: readonly ApartmentRecordId[]; readonly request: number; readonly visit: number; readonly sheetEpoch: number; readonly archiveEpoch: number }
  | { readonly type: 'leave' }
  | { readonly type: 'focus'; readonly target: string };

export interface ApartmentStep { readonly state: ApartmentState; readonly effects: readonly ApartmentEffect[] }

export interface ApartmentProgressAdapter {
  getRoomState(chamber: 'apartment'): ApartmentSnapshotV1 | null;
  commitApartment(snapshot: ApartmentSnapshotV1, expectedArchiveEpoch: number): 'device' | 'visit' | 'stale-epoch';
  getApartmentReceipt(): 'unattempted' | 'device' | 'visit';
}

export function createApartmentProgressAdapter(store: Pick<DiscoveryStore, 'getRoomState' | 'commitApartment' | 'isMirrored'>): ApartmentProgressAdapter {
  return {
    getRoomState: (chamber) => store.getRoomState(chamber),
    commitApartment: (snapshot, expectedArchiveEpoch) => store.commitApartment(snapshot, expectedArchiveEpoch),
    getApartmentReceipt: () => store.isMirrored() ? 'device' : 'visit',
  };
}

export function initialApartmentState(snapshot?: unknown, options: { readonly archiveEpoch?: number; readonly visit?: number; readonly receipt?: ApartmentState['receipt'] } = {}): ApartmentState {
  const normalized = normalizeApartmentSnapshot(snapshot ?? initialApartmentSnapshot());
  const station: StationId = 'table';
  const object: ObjectId = 'transmitter';
  return {
    snapshot: normalized, station, object, explicitlySelected: false, frame: station, yaw: 0,
    sheet: null, sheetEpoch: 0, visit: options.visit ?? 1, archiveEpoch: options.archiveEpoch ?? 0,
    request: 0, press: null, contact: 'rest', contactSerial: 0, feedback: null,
    caption: normalized.tested ? COPY.persistent.result : COPY.persistent.question,
    callout: null, comparisonMade: false, hint: null, receipt: options.receipt ?? 'unattempted',
    newFindings: [], readerItems: [], failedRecords: [], graphics: 'loading',
  };
}

export function restore(
  snapshot: unknown,
  visitState: ApartmentState | null = null,
  findings: readonly string[] = [],
  archiveEpoch = 0,
): ApartmentState {
  if (visitState !== null && visitState.archiveEpoch === archiveEpoch) {
    return initialApartmentState(visitState.snapshot, {
      archiveEpoch,
      visit: visitState.visit + 1,
      receipt: visitState.receipt,
    });
  }
  const normalized = normalizeApartmentSnapshot(snapshot, findings);
  return initialApartmentState(normalized, { archiveEpoch, visit: (visitState?.visit ?? 0) + 1 });
}

export const step = stepApartment;
export const snapshot = (state: ApartmentState): ApartmentSnapshotV1 => state.snapshot;

const OBJECT_STATION = Object.fromEntries(OBJECTS.map(({ id, station }) => [id, station])) as Record<ObjectId, StationId>;
const ENTRY_BY_ID = new Map(OBJECTS.map((entry) => [entry.id, entry]));

export function availableVerbs(state: ApartmentState): readonly VerbId[] {
  const { snapshot: s, object } = state;
  switch (object) {
    case 'transmitter': return s.flapOpen ? ['test', 'close-service-flap'] : ['open-service-flap'];
    case 'bent-key': return s.flapOpen ? ['examine-key'] : ['open-service-flap', 'examine-key'];
    case 'service-papers': return s.flapOpen ? ['read-service-papers'] : ['open-service-flap'];
    case 'repair-cover': return s.flapOpen ? ['lift-repair-cover'] : ['open-service-flap'];
    case 'phone': return s.phoneUp ? ['read-correspondence', 'set-phone-down'] : ['lift-phone'];
    case 'bill': return ['read-bill'];
    case 'cup-saucer': return s.cupPose === 'seated' ? ['lift-cup'] : s.cupPose === 'raised' ? ['turn-saucer', 'set-cup-down'] : ['reread-saucer', 'set-cup-down'];
    case 'table-plate': return ['read-plate'];
    case 'service-tag': return s.flapOpen ? ['read-service-tag'] : ['open-service-flap'];
    case 'shopping-list': return ['turn-magnet'];
    case 'cushion': return s.cushionUp ? ['replace-cushion'] : ['lift-cushion'];
    case 'door': return ['leave'];
  }
}

function appendFound(found: readonly ApartmentRecordId[], ...ids: ApartmentRecordId[]): readonly ApartmentRecordId[] {
  const set = new Set(found);
  ids.forEach((id) => set.add(id));
  return APARTMENT_RECORDS.filter(({ id }) => set.has(id)).map(({ id }) => id);
}

function recordIdsFor(verb: VerbId, prior: readonly ApartmentRecordId[]): readonly ApartmentRecordId[] {
  switch (verb) {
    case 'test': return prior.includes('a-transmission-recorded') ? [] : ['a-transmission-recorded'];
    case 'examine-key': return ['bent-house-key'];
    case 'read-service-papers': return ['bent-house-key-note', 'apartment-service-card'];
    case 'lift-repair-cover': return ['apartment-tin-packing'];
    case 'lift-phone': return ['phone-message', 'missed-call'];
    case 'read-correspondence': return prior.includes('phone-message') ? [] : ['phone-message'];
    case 'read-bill': return ['unpaid-bill'];
    case 'lift-cup': return prior.includes('under-saucer') ? [] : ['under-saucer'];
    case 'turn-saucer': case 'reread-saucer': return ['saucer-inscription'];
    case 'turn-magnet': return ['apartment-shopping-list'];
    case 'lift-cushion': return ['repair-patch'];
    default: return [];
  }
}

function readerFor(verb: VerbId): readonly ApartmentRecordId[] {
  switch (verb) {
    case 'examine-key': return ['bent-house-key'];
    case 'read-service-papers': return ['bent-house-key-note', 'apartment-service-card'];
    case 'lift-repair-cover': return ['apartment-tin-packing'];
    case 'lift-phone': case 'read-correspondence': return ['phone-message', 'missed-call'];
    case 'read-bill': return ['unpaid-bill'];
    case 'lift-cup': return ['under-saucer'];
    case 'turn-saucer': case 'reread-saucer': return ['saucer-inscription'];
    case 'turn-magnet': return ['apartment-shopping-list'];
    case 'lift-cushion': return ['repair-patch'];
    default: return [];
  }
}

const VERB_NODES: Record<VerbId, readonly ApartmentModelNode[]> = {
  'open-service-flap': ['AP_Key', 'AP_Latch', 'AP_Flap', 'AP_StayL', 'AP_StayR'],
  'close-service-flap': ['AP_Key', 'AP_Latch', 'AP_Flap', 'AP_StayL', 'AP_StayR', 'AP_RecordShutter', 'AP_ServicePapers', 'AP_RepairCover'],
  test: ['AP_Button', 'AP_Finger', 'AP_Rod', 'AP_Pawl', 'AP_Wheel', 'AP_RecordShutter'],
  'examine-key': ['AP_Key', 'AP_Latch'],
  'read-service-papers': ['AP_ServicePapers'],
  'lift-repair-cover': ['AP_RepairCover', 'AP_TinPacking'],
  'lift-phone': ['AP_PhoneRest', 'AP_PhoneSleeve', 'AP_PhoneButton', 'AP_Phone'],
  'read-correspondence': ['AP_PhoneRest', 'AP_PhoneSleeve'],
  'set-phone-down': ['AP_PhoneRest', 'AP_PhoneSleeve'],
  'read-bill': ['AP_BillLeaf', 'AP_BillClip'],
  'lift-cup': ['AP_Cup', 'AP_CupCradle', 'AP_SaucerNote'],
  'turn-saucer': ['AP_SaucerCarrier', 'AP_SaucerTilt', 'AP_Saucer'],
  'reread-saucer': ['AP_SaucerCarrier', 'AP_SaucerTilt', 'AP_Saucer'],
  'set-cup-down': ['AP_Cup', 'AP_CupCradle', 'AP_SaucerNote', 'AP_SaucerCarrier', 'AP_SaucerTilt'],
  'turn-magnet': ['AP_Magnet', 'AP_ListLeaf', 'AP_ListCarbon'],
  'lift-cushion': ['AP_Cushion', 'AP_SeamFlap', 'AP_Patch'],
  'replace-cushion': ['AP_Cushion', 'AP_SeamFlap'],
  'read-plate': ['AP_TablePlate'],
  'read-service-tag': ['AP_ServiceTag'],
  leave: ['AP_DoorLatch', 'AP_DoorLeaf'],
};

const VERB_CUES: Record<VerbId, readonly ApartmentAudioCueId[]> = {
  'open-service-flap': ['brass-scrape', 'hinge-stop'], 'close-service-flap': ['hinge', 'latch-click'],
  test: ['ratchet-click', 'padded-knock'], 'examine-key': ['brass-tick'], 'read-service-papers': ['paper-flick'],
  'lift-repair-cover': ['tin-tick'], 'lift-phone': ['case-click', 'paper'], 'read-correspondence': ['case-tick'],
  'set-phone-down': ['case-tap'], 'read-bill': ['paper-rustle'], 'lift-cup': ['ceramic-tick', 'paper'],
  'turn-saucer': ['ceramic-scrape'], 'reread-saucer': ['ceramic-tick'], 'set-cup-down': ['ceramic-tick'],
  'turn-magnet': ['magnet-snap', 'paper'], 'lift-cushion': ['cloth-brush'], 'replace-cushion': ['cloth-sigh'],
  'read-plate': ['brass-tick'], 'read-service-tag': ['metal-tick'], leave: ['latch', 'door'],
};

function isRepeatAgainstStop(state: ApartmentState, verb: VerbId): boolean {
  const s = state.snapshot;
  switch (verb) {
    case 'open-service-flap': return s.flapOpen;
    case 'close-service-flap': return !s.flapOpen;
    case 'test': return s.shutterOpen;
    case 'read-service-papers': return s.servicePapersOpen;
    case 'lift-repair-cover': return s.repairCoverOpen;
    case 'lift-phone': return s.phoneUp;
    case 'read-correspondence': return state.feedback?.verbId === 'read-correspondence';
    case 'set-phone-down': return !s.phoneUp;
    case 'read-bill': return s.billOpen;
    case 'lift-cup': return s.cupPose !== 'seated';
    case 'reread-saucer': return state.feedback?.verbId === 'reread-saucer';
    case 'set-cup-down': return s.cupPose === 'seated';
    case 'turn-magnet': return s.listOpen;
    case 'lift-cushion': return s.cushionUp;
    case 'replace-cushion': return !s.cushionUp;
    case 'read-plate': return s.tablePlateRaised;
    case 'read-service-tag': return s.serviceTagTurned;
    default: return false;
  }
}

function makeFeedback(
  state: ApartmentState,
  verbId: VerbId,
  occurrence: ApartmentFeedback['occurrence'],
  motionRecipeId: ApartmentMotionRecipeId = occurrence === 'repeat-stop' ? 'repeat-contact' : verbId,
  audioCueIds: readonly ApartmentAudioCueId[] = occurrence === 'repeat-stop' ? repeatCueFor(verbId) : VERB_CUES[verbId],
): ApartmentFeedback {
  if (occurrence === 'repeat-stop' && verbId === 'test' && motionRecipeId === 'repeat-contact') motionRecipeId = 'test.repeat-shutter-stop';
  if (occurrence === 'first' && verbId === 'set-cup-down' && state.snapshot.cupPose === 'turned') {
    motionRecipeId = 'set-cup-down-turned';
    audioCueIds = ['ceramic-scrape', 'ceramic-tick'];
  }
  return {
    serial: state.contactSerial + 1, verbId, nodeIds: feedbackNodesFor(verbId, occurrence), motionRecipeId, audioCueIds,
    occurrence, priorSettledPose: state.snapshot,
  };
}

function leaveApartment(state: ApartmentState): ApartmentStep {
  const contactSerial = state.contactSerial + 1;
  return {
    state: {
      ...state, press: null, sheet: null, sheetEpoch: state.sheetEpoch + 1,
      callout: COPY.action.leave, readerItems: [], failedRecords: [], contact: 'released', contactSerial,
      feedback: makeFeedback(state, 'leave', 'first'),
    },
    effects: [{ type: 'leave' }],
  };
}

function repeatCueFor(verb: VerbId): readonly ApartmentAudioCueId[] {
  switch (verb) {
    case 'open-service-flap': case 'examine-key': case 'read-plate': return ['brass-tick'];
    case 'close-service-flap': return ['hinge-stop'];
    case 'test': return ['ratchet-click', 'padded-knock'];
    case 'read-service-papers': case 'read-bill': case 'turn-magnet': return ['paper-tick'];
    case 'lift-repair-cover': return ['tin-tick'];
    case 'lift-phone': case 'read-correspondence': case 'set-phone-down': return ['case-tick'];
    case 'lift-cup': case 'turn-saucer': case 'reread-saucer': case 'set-cup-down': return ['ceramic-tick'];
    case 'lift-cushion': case 'replace-cushion': return ['cloth-brush'];
    case 'read-service-tag': return ['metal-tick'];
    case 'leave': return ['door'];
  }
}

function feedbackNodesFor(verb: VerbId, occurrence: ApartmentFeedback['occurrence']): readonly ApartmentModelNode[] {
  if (occurrence === 'guard') {
    if (verb === 'turn-saucer') return ['AP_CupCradle'];
    if (verb === 'read-correspondence') return ['AP_PhoneRest'];
    return ['AP_Key'];
  }
  if (occurrence === 'repeat-stop') {
    if (verb === 'test') return VERB_NODES.test;
    switch (verb) {
      case 'open-service-flap': case 'examine-key': return ['AP_Key'];
      case 'close-service-flap': return ['AP_Latch'];
      case 'read-correspondence': case 'lift-phone': case 'set-phone-down': return ['AP_PhoneRest'];
      case 'lift-cup': case 'set-cup-down': return ['AP_CupCradle'];
      case 'turn-saucer': case 'reread-saucer': return ['AP_SaucerCarrier'];
      case 'lift-cushion': case 'replace-cushion': return ['AP_Cushion'];
      case 'read-bill': return ['AP_BillLeaf'];
      case 'read-service-papers': return ['AP_ServicePapers'];
      case 'lift-repair-cover': return ['AP_RepairCover'];
      case 'turn-magnet': return ['AP_Magnet'];
      case 'read-plate': return ['AP_TablePlate'];
      case 'read-service-tag': return ['AP_ServiceTag'];
      default: return VERB_NODES[verb];
    }
  }
  return VERB_NODES[verb];
}

function hintSignature(row: HintRow, snapshot: ApartmentSnapshotV1, comparisonMade: boolean): string {
  const has = (id: ApartmentRecordId) => snapshot.found.includes(id);
  switch (row) {
    case 'main-shut': case 'main-open': return JSON.stringify([snapshot.flapOpen, snapshot.tested]);
    case 'tested-phone-unread': return JSON.stringify([snapshot.tested, has('phone-message')]);
    case 'compare-shut': case 'compare-open': return JSON.stringify([snapshot.flapOpen, has('phone-message'), comparisonMade]);
    case 'cup-seated': case 'cup-raised': case 'cup-turned': return JSON.stringify([snapshot.cupPose]);
    case 'repair-shut': case 'repair-open': return JSON.stringify([snapshot.flapOpen]);
    case 'repair-found': return JSON.stringify([snapshot.flapOpen, has('apartment-tin-packing')]);
    case 'papers-shut': case 'papers-open': case 'tag-shut': case 'tag-open': return JSON.stringify([snapshot.flapOpen]);
    case 'key': case 'door': return '[]';
    case 'bill': return JSON.stringify([snapshot.billOpen]);
    case 'list': return JSON.stringify([snapshot.listOpen]);
    case 'cushion-down': case 'cushion-up': return JSON.stringify([snapshot.cushionUp]);
    case 'plate': return JSON.stringify([snapshot.tablePlateRaised]);
    case 'general-saucer': return JSON.stringify([snapshot.cupPose, has('saucer-inscription')]);
    case 'general-tin': return JSON.stringify([snapshot.flapOpen, has('apartment-tin-packing')]);
    case 'general-both': return JSON.stringify([has('saucer-inscription'), has('apartment-tin-packing')]);
  }
}

function retainHintIfRelevant(state: ApartmentState): ApartmentState['hint'] {
  const hint = state.hint;
  if (hint === null) return null;
  const row = hintRowFor(state.snapshot, state.object, state.explicitlySelected, state.comparisonMade);
  const target = hintTargetFor(row, state.object);
  return row === hint.row && target === hint.target && hintSignature(row, state.snapshot, state.comparisonMade) === hint.signature ? hint : null;
}

function hintRowFor(s: ApartmentSnapshotV1, object: ObjectId, explicit: boolean, comparisonMade: boolean): HintRow {
  if (explicit) {
    if (object === 'cup-saucer') return s.cupPose === 'seated' ? 'cup-seated' : s.cupPose === 'raised' ? 'cup-raised' : 'cup-turned';
    if (object === 'repair-cover') return !s.flapOpen ? 'repair-shut' : s.found.includes('apartment-tin-packing') ? 'repair-found' : 'repair-open';
    if (object === 'service-papers') return s.flapOpen ? 'papers-open' : 'papers-shut';
    if (object === 'bent-key') return 'key';
    if (object === 'bill') return 'bill';
    if (object === 'shopping-list') return 'list';
    if (object === 'cushion') return s.cushionUp ? 'cushion-up' : 'cushion-down';
    if (object === 'table-plate') return 'plate';
    if (object === 'service-tag') return s.flapOpen ? 'tag-open' : 'tag-shut';
    if (object === 'door') return 'door';
  }
  if (!s.tested) return s.flapOpen ? 'main-open' : 'main-shut';
  if (!s.found.includes('phone-message')) return 'tested-phone-unread';
  if (!comparisonMade) return s.flapOpen ? 'compare-open' : 'compare-shut';
  const saucerFound = s.found.includes('saucer-inscription');
  const tinFound = s.found.includes('apartment-tin-packing');
  if (!saucerFound && s.cupPose !== 'seated') return s.cupPose === 'raised' ? 'cup-raised' : 'cup-turned';
  return !saucerFound ? 'general-saucer' : !tinFound ? 'general-tin' : 'general-both';
}

function hintTargetFor(row: HintRow, fallback: ObjectId): HintTarget {
  switch (row) {
    case 'main-shut': case 'main-open': case 'compare-shut': case 'compare-open': return 'transmitter';
    case 'tested-phone-unread': return 'phone';
    case 'cup-seated': case 'cup-raised': case 'cup-turned': case 'general-saucer': return 'cup-saucer';
    case 'repair-shut': case 'repair-open': case 'repair-found': case 'general-tin': return 'repair-cover';
    case 'papers-shut': case 'papers-open': return 'service-papers';
    case 'key': return 'bent-key';
    case 'bill': return 'bill';
    case 'list': return 'shopping-list';
    case 'cushion-down': case 'cushion-up': return 'cushion';
    case 'plate': return 'table-plate';
    case 'tag-shut': case 'tag-open': return 'service-tag';
    case 'door': return 'door';
    case 'general-both': return 'objects';
    default: return fallback;
  }
}

export function stepApartment(state: ApartmentState, action: ApartmentAction): ApartmentStep {
  const no = { state, effects: [] } as const;
  if (action.type === 'press-down') return { state: { ...state, press: action.press, contact: 'pressed' }, effects: [] };
  if (action.type === 'cancel-press') return { state: { ...state, press: null, contact: 'rest' }, effects: [] };
  if (action.type === 'look') return { state: { ...state, yaw: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, action.yaw)), callout: null }, effects: [] };
  if (action.type === 'select-station') {
    const entry = STATIONS.find((station) => station.id === action.id);
    if (!entry) return no;
    const next = { ...state, station: action.id, object: entry.defaultObject, explicitlySelected: false, frame: action.id, sheet: null, sheetEpoch: state.sheetEpoch + 1, callout: null };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  if (action.type === 'select-object') {
    const entry = ENTRY_BY_ID.get(action.id);
    if (!entry) return no;
    const next: ApartmentState = { ...state, station: entry.station, object: action.id, explicitlySelected: true, frame: `fit-${action.id}`, sheet: null, sheetEpoch: state.sheetEpoch + 1, callout: null };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  if (action.type === 'open-objects' || action.type === 'open-archive') {
    const sheet: Sheet = { kind: action.type === 'open-objects' ? 'objects' : 'archive' };
    return { state: { ...state, sheet, sheetEpoch: state.sheetEpoch + 1, press: null, callout: null, readerItems: [], failedRecords: [] }, effects: [] };
  }
  if (action.type === 'close-sheet' || action.type === 'escape') {
    return { state: { ...state, sheet: null, sheetEpoch: state.sheetEpoch + 1, press: null, callout: null, frame: action.type === 'escape' && state.sheet === null ? state.station : state.frame, readerItems: [], failedRecords: [] }, effects: [] };
  }
  if (action.type === 'hint') {
    const row = hintRowFor(state.snapshot, state.object, state.explicitlySelected, state.comparisonMade);
    const target = hintTargetFor(row, state.object);
    const signature = hintSignature(row, state.snapshot, state.comparisonMade);
    const priorRung = state.hint?.row === row && state.hint.target === target && state.hint.signature === signature ? state.hint.rung : 0;
    const rung = Math.min(3, priorRung + 1) as 1 | 2 | 3;
    return { state: { ...state, sheet: { kind: 'hint', row, target, rung }, sheetEpoch: state.sheetEpoch + 1, hint: { row, target, rung, signature }, frame: target === 'objects' ? state.frame : `fit-${target}`, press: null }, effects: [] };
  }
  if (action.type === 'graphics-lost' || action.type === 'graphics-failed') return { state: { ...state, graphics: 'text' }, effects: [] };
  if (action.type === 'graphics-ready') return { state: { ...state, graphics: 'ready' }, effects: [] };
  if (action.type === 'retry-3d') return { state: { ...state, graphics: 'retrying' }, effects: [] };
  if (action.type === 'leave') return leaveApartment(state);
  if (action.type === 'archive-replaced') {
    const snapshot = normalizeApartmentSnapshot(action.snapshot, action.findings);
    return { state: initialApartmentState(snapshot, { archiveEpoch: action.archiveEpoch, visit: state.visit + 1, receipt: state.receipt }) , effects: [] };
  }
  if (action.type === 'write-result') return action.result === 'stale-epoch' ? no : { state: { ...state, receipt: action.result }, effects: [] };
  if (action.type === 'reader-resolved' || action.type === 'reader-failed') {
    if (action.request !== state.request || state.sheet?.kind !== 'reader' || action.visit !== state.visit
      || action.archiveEpoch !== state.archiveEpoch || action.sheetEpoch !== state.sheetEpoch) return no;
    if (action.type === 'reader-failed' || action.item === null) {
      return { state: { ...state, failedRecords: state.failedRecords.includes(action.id) ? state.failedRecords : [...state.failedRecords, action.id] }, effects: [] };
    }
    const requestedIds = new Set<string>(state.sheet.ids);
    const byId = new Map(state.readerItems.filter((item) => requestedIds.has(item.id)).map((item) => [item.id, item]));
    byId.set(action.id, action.item);
    const readerItems = state.sheet.ids.flatMap((id) => {
      const item = byId.get(id);
      return item === undefined ? [] : [item];
    });
    return { state: { ...state, readerItems }, effects: [] };
  }
  if (action.type === 'retry-record') {
    if (state.sheet?.kind !== 'reader' || !state.failedRecords.includes(action.id)) return no;
    const request = state.request + 1;
    const sheetEpoch = state.sheetEpoch + 1;
    const ids = state.sheet.ids.filter((id) => !state.readerItems.some((item) => item.id === id));
    return {
      state: { ...state, request, sheetEpoch, failedRecords: [], sheet: { ...state.sheet, request } },
      effects: [{ type: 'open-records', ids, request, visit: state.visit, sheetEpoch, archiveEpoch: state.archiveEpoch }],
    };
  }
  if (action.type === 'open-found') {
    if (!state.snapshot.found.includes(action.id)) return no;
    const request = state.request + 1;
    const sheetEpoch = state.sheetEpoch + 1;
    return { state: { ...state, sheet: { kind: 'reader', ids: [action.id], request }, request, sheetEpoch, readerItems: [], failedRecords: [] }, effects: [{ type: 'open-records', ids: [action.id], request, visit: state.visit, sheetEpoch, archiveEpoch: state.archiveEpoch }] };
  }

  const captured = action.type === 'activate'
    ? action.captured ?? (action.control === 'leave' ? undefined : state.press ?? undefined)
    : undefined;
  if (captured !== undefined && (captured.visit !== state.visit || captured.sheetEpoch !== state.sheetEpoch || captured.archiveEpoch !== state.archiveEpoch)) return no;
  if (typeof action === 'object' && 'visit' in action && action.visit !== undefined && action.visit !== state.visit) return no;
  if (typeof action === 'object' && 'sheetEpoch' in action && action.sheetEpoch !== undefined && action.sheetEpoch !== state.sheetEpoch) return no;
  if (typeof action === 'object' && 'archiveEpoch' in action && action.archiveEpoch !== undefined && action.archiveEpoch !== state.archiveEpoch) return no;
  if (captured?.intent === 'select' && captured.control.startsWith('object-')) {
    const id = captured.control.slice('object-'.length) as ObjectId;
    const entry = ENTRY_BY_ID.get(id);
    if (!entry) return no;
    const next: ApartmentState = { ...state, station: entry.station, object: id, explicitlySelected: true, frame: `fit-${id}`, sheet: null, sheetEpoch: state.sheetEpoch + 1, press: null, callout: objectLabel(id, state.snapshot) };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  const activation = action.type === 'activate-fitting'
    ? { control: projectFittingCommand(state, action.object, action.part), object: action.object, part: action.part }
    : action.type === 'activate'
      ? { control: captured?.control ?? action.control, object: captured?.object && captured.object !== 'room' ? captured.object : state.object, part: captured?.part ?? action.part }
      : null;
  if (activation === null) return no;
  if (activation.control === null) return no;
  const command = activation.control;
  if (command === 'objects' || command === 'archive' || command === 'hint') {
    return stepApartment(state, { type: command === 'objects' ? 'open-objects' : command === 'archive' ? 'open-archive' : command });
  }
  if (!VERB_SET.has(command as VerbId)) return no;
  let verb = command as VerbId;
  const permanentLeave = action.type === 'activate' && command === 'leave';
  if (verb === 'turn-saucer' && state.snapshot.cupPose === 'turned') verb = 'reread-saucer';
  if (verb === 'reread-saucer' && state.snapshot.cupPose !== 'turned') return no;
  const targetStation = OBJECT_STATION[activation.object];
  if (targetStation !== state.station) {
    if (permanentLeave) return leaveApartment(state);
    const next = { ...state, station: targetStation, object: activation.object, explicitlySelected: true, frame: targetStation, sheet: null, sheetEpoch: state.sheetEpoch + 1, callout: objectLabel(activation.object, state.snapshot), press: null };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  if (permanentLeave) return leaveApartment(state);
  if (state.sheet !== null) return no;
  if (verb === 'leave') return leaveApartment(state);
  const stopCaption = verb === 'open-service-flap' && state.snapshot.flapOpen ? COPY.stop['flap-open']
    : verb === 'close-service-flap' && !state.snapshot.flapOpen ? COPY.stop['flap-closed']
      : verb === 'set-phone-down' && !state.snapshot.phoneUp ? COPY.stop['phone-down']
        : verb === 'set-cup-down' && state.snapshot.cupPose === 'seated' ? COPY.stop['cup-down']
          : verb === 'replace-cushion' && !state.snapshot.cushionUp ? COPY.stop['cushion-down'] : null;
  if (stopCaption !== null) {
    const motionRecipeId: ApartmentMotionRecipeId = verb === 'open-service-flap' ? 'stop.flap-open'
      : verb === 'close-service-flap' ? 'stop.flap-closed' : verb === 'set-phone-down' ? 'stop.phone-down'
        : verb === 'set-cup-down' ? 'stop.cup-down' : 'stop.cushion-down';
    const audioCueIds: readonly ApartmentAudioCueId[] = verb === 'open-service-flap' ? ['brass-tick']
      : verb === 'close-service-flap' ? ['hinge-stop'] : verb === 'set-phone-down' ? ['case-tick']
        : verb === 'set-cup-down' ? ['ceramic-tick'] : ['cloth-brush'];
    const contactSerial = state.contactSerial + 1;
    const next = { ...state, contact: 'stop' as const, contactSerial, feedback: makeFeedback(state, verb, 'repeat-stop', motionRecipeId, audioCueIds), callout: stopCaption, press: null };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  const transition = transitionSnapshot(state.snapshot, verb);
  if (transition.guard) {
    const caption = transition.guard === 'open-first' ? COPY.guard['open-first']
      : transition.guard === 'lift-first' ? COPY.guard['lift-first'] : COPY.stop['phone-down'];
    const contactSerial = state.contactSerial + 1;
    const motionRecipeId: ApartmentMotionRecipeId = transition.guard === 'open-first' ? 'guard.open-first' : transition.guard === 'lift-first' ? 'guard.lift-first' : 'guard.phone-down';
    const audioCueIds: readonly ApartmentAudioCueId[] = transition.guard === 'open-first' ? ['brass-tick'] : transition.guard === 'lift-first' ? ['ceramic-tick'] : ['case-tick'];
    const next = { ...state, contact: 'stop' as const, contactSerial, feedback: makeFeedback(state, verb, 'guard', motionRecipeId, audioCueIds), callout: caption, press: null };
    return { state: { ...next, hint: retainHintIfRelevant(next) }, effects: [] };
  }
  const newlyFound = recordIdsFor(verb, state.snapshot.found);
  const snapshot = { ...transition.snapshot, found: appendFound(transition.snapshot.found, ...newlyFound) };
  const filing = newlyFound.filter((id) => !state.snapshot.found.includes(id));
  const resultCaption = captionFor(verb, state.snapshot.cupPose);
  const opens = readerFor(verb);
  const request = opens.length > 0 ? state.request + 1 : state.request;
  const openIds = opens.filter((id) => snapshot.found.includes(id));
  const sheet: Sheet | null = verb === 'read-plate' || verb === 'read-service-tag'
    ? { kind: 'transcription', object: verb === 'read-plate' ? 'table-plate' : 'service-tag' }
    : openIds.length ? { kind: 'reader', ids: openIds, request } : null;
  const resultingObject = verb === 'open-service-flap' ? 'transmitter' : activation.object;
  const resultingComparison = verb === 'test' && snapshot.found.includes('phone-message') ? true : state.comparisonMade;
  const retainedHint = retainHintIfRelevant({ ...state, snapshot, object: resultingObject, explicitlySelected: true, comparisonMade: resultingComparison });
  const nextState: ApartmentState = {
    ...state,
    snapshot,
    object: resultingObject,
    explicitlySelected: true,
    frame: verb === 'test' ? 'transmitter-reveal' : verb === 'turn-saucer' || verb === 'reread-saucer' ? 'saucer-reveal' : `fit-${activation.object}`,
    sheet,
    sheetEpoch: state.sheetEpoch + (sheet ? 1 : 0),
    request,
    press: null,
    contact: 'released',
    contactSerial: state.contactSerial + 1,
    feedback: makeFeedback(state, verb, isRepeatAgainstStop(state, verb) ? 'repeat-stop' : 'first'),
    caption: snapshot.tested ? COPY.persistent.result : state.caption,
    callout: verb === 'test' ? null : resultCaption,
    comparisonMade: resultingComparison,
    hint: retainedHint,
    newFindings: filing,
    readerItems: sheet?.kind === 'reader' ? [] : state.readerItems,
    failedRecords: sheet?.kind === 'reader' ? [] : state.failedRecords,
  };
  const effects: ApartmentEffect[] = [{ type: 'commit', snapshot, expectedArchiveEpoch: state.archiveEpoch }];
  if (openIds.length) effects.push({ type: 'open-records', ids: openIds, request, visit: state.visit, sheetEpoch: nextState.sheetEpoch, archiveEpoch: state.archiveEpoch });
  return { state: nextState, effects };
}

const VERB_SET = new Set<string>(['open-service-flap','close-service-flap','test','examine-key','read-service-papers','lift-repair-cover','lift-phone','read-correspondence','set-phone-down','read-bill','lift-cup','turn-saucer','reread-saucer','set-cup-down','turn-magnet','lift-cushion','replace-cushion','read-plate','read-service-tag','leave']);

function primaryVerb(state: ApartmentState, object: ObjectId, part: NonNullable<CapturedPress['part']>): VerbId {
  if (object === 'transmitter' && state.snapshot.flapOpen) return 'test';
  if (object === 'cup-saucer') {
    if (state.snapshot.cupPose === 'seated') return 'lift-cup';
    if (part === 'cup') return 'lift-cup';
    return state.snapshot.cupPose === 'turned' ? 'reread-saucer' : 'turn-saucer';
  }
  if (object === 'cushion' && state.snapshot.cushionUp) return 'lift-cushion';
  if (object === 'door') return 'leave';
  return availableVerbs({ ...state, object }).find((verb) => verb !== 'close-service-flap' && verb !== 'set-phone-down' && verb !== 'set-cup-down' && verb !== 'replace-cushion') ?? 'open-service-flap';
}

function transitionSnapshot(snapshot: ApartmentSnapshotV1, verb: VerbId): { snapshot: ApartmentSnapshotV1; guard?: 'open-first' | 'lift-first' | 'phone-down' } {
  switch (verb) {
    case 'open-service-flap': return { snapshot: snapshot.flapOpen ? snapshot : { ...snapshot, flapOpen: true } };
    case 'close-service-flap': return { snapshot: snapshot.flapOpen ? { ...snapshot, flapOpen: false, shutterOpen: false, repairCoverOpen: false, servicePapersOpen: false, serviceTagTurned: false } : snapshot };
    case 'test': return !snapshot.flapOpen ? { snapshot, guard: 'open-first' } : { snapshot: { ...snapshot, tested: true, wheelAngle: (snapshot.wheelAngle + 15) % 360, shutterOpen: true } };
    case 'examine-key': return { snapshot };
    case 'read-service-papers': return !snapshot.flapOpen ? { snapshot, guard: 'open-first' } : { snapshot: { ...snapshot, servicePapersOpen: true } };
    case 'lift-repair-cover': return !snapshot.flapOpen ? { snapshot, guard: 'open-first' } : { snapshot: { ...snapshot, repairCoverOpen: true } };
    case 'lift-phone': return { snapshot: { ...snapshot, phoneUp: true } };
    case 'read-correspondence': return snapshot.phoneUp ? { snapshot } : { snapshot, guard: 'phone-down' };
    case 'set-phone-down': return { snapshot: { ...snapshot, phoneUp: false } };
    case 'read-bill': return { snapshot: { ...snapshot, billOpen: true } };
    case 'lift-cup': return snapshot.cupPose === 'seated' ? { snapshot: { ...snapshot, cupPose: 'raised', saucerNoteOpen: true } } : { snapshot };
    case 'turn-saucer': return snapshot.cupPose === 'seated' ? { snapshot, guard: 'lift-first' } : snapshot.cupPose === 'raised' ? { snapshot: { ...snapshot, cupPose: 'turned', saucerNoteOpen: true } } : { snapshot };
    case 'reread-saucer': return { snapshot };
    case 'set-cup-down': return { snapshot: { ...snapshot, cupPose: 'seated', saucerNoteOpen: false } };
    case 'turn-magnet': return { snapshot: { ...snapshot, listOpen: true } };
    case 'lift-cushion': return { snapshot: { ...snapshot, cushionUp: true } };
    case 'replace-cushion': return { snapshot: { ...snapshot, cushionUp: false } };
    case 'read-plate': return { snapshot: { ...snapshot, tablePlateRaised: true } };
    case 'read-service-tag': return !snapshot.flapOpen ? { snapshot, guard: 'open-first' } : { snapshot: { ...snapshot, serviceTagTurned: true } };
    case 'leave': return { snapshot };
  }
}

function captionFor(verb: VerbId, cupPose: ApartmentSnapshotV1['cupPose']): string {
  if (verb === 'set-cup-down') return cupPose === 'turned' ? COPY.action['set-cup-down-turned'] : COPY.action['set-cup-down-raised'];
  return COPY.action[verb];
}

export function apartmentView(state: ApartmentState) {
  const verbs = availableVerbs(state).slice(0, 2);
  const found = APARTMENT_RECORDS.filter(({ id }) => state.snapshot.found.includes(id));
  const hintCopy = state.sheet?.kind === 'hint' ? COPY.hint[state.sheet.row] : null;
  const bindings = state.sheet !== null ? [] : HIT_BINDINGS.filter(({ object, part }) => {
    if (object === 'transmitter') return state.snapshot.flapOpen || part === 'flap';
    if ((object === 'service-papers' || object === 'repair-cover' || object === 'service-tag') && !state.snapshot.flapOpen) return false;
    return true;
  }).map((binding) => ({
    ...binding,
    command: projectFittingCommand(state, binding.object, binding.part),
    testId: `ap-hit-${binding.part}`,
  }));
  return {
    station: state.station,
    object: state.object,
    frame: state.frame,
    verbs: verbs.map((id) => ({ id, label: COPY.verb[id], testId: `ap-action-${id}` })),
    stations: STATIONS.map(({ id }) => ({ id, label: COPY.station[id], selected: id === state.station, testId: `ap-station-${id}` })),
    objects: OBJECTS.map(({ id, station }) => ({ id, station, label: objectLabel(id, state.snapshot), selected: id === state.object, testId: `ap-object-${id}` })),
    sceneBindings: bindings,
    diagramBindings: bindings,
    caption: state.caption,
    callout: state.callout,
    sheet: state.sheet,
    hint: state.sheet?.kind === 'hint' && hintCopy ? hintCopy[['nudge', 'pointer', 'direct'][state.sheet.rung - 1] as 'nudge' | 'pointer' | 'direct'] : null,
    hintTarget: state.sheet?.kind === 'hint' ? state.sheet.target : null,
    archive: { records: found.map((record) => ({ ...record, testId: `ap-found-${record.id}` })), emptyText: found.length ? null : COPY.archive.empty },
    reader: state.sheet?.kind === 'reader' ? {
      items: state.readerItems.map((item) => ({ ...item, testId: `ap-reader-${item.id}` })),
      failed: state.failedRecords.map((id) => ({ id, testId: `ap-retry-record-${id}`, label: COPY.archive.retry })),
    } : null,
    newFindings: state.newFindings.map((id) => {
      const record = APARTMENT_RECORDS.find((entry) => entry.id === id);
      return record ? { ...record, testId: `ap-filing-${id}` } : null;
    }).filter((record) => record !== null),
    receipt: state.receipt === 'unattempted' ? null : {
      text: state.receipt === 'device' ? COPY.archive.added : COPY.archive.visit,
      testId: 'ap-receipt',
    },
    sheetTestId: state.sheet === null ? null : 'ap-sheet',
    sheetContentTestId: state.sheet === null ? null : `ap-${state.sheet.kind}`,
    retry3dTestId: state.graphics === 'text' ? 'ap-retry-3d' : null,
    contact: state.contact,
    contactSerial: state.contactSerial,
    graphics: state.graphics,
    diagramDescription: COPY.diagram[state.station] + (state.snapshot.tested ? ` ${COPY.diagram['test-proof']}${state.snapshot.found.includes('phone-message') ? COPY.diagram.comparison : ''}` : ''),
    controls: { root: 'ap-room', scene: 'ap-scene', diagram: 'ap-diagram', selection: 'ap-selection', contact: 'ap-contact', caption: 'ap-caption', callout: 'ap-callout' },
  };
}

export function objectLabel(id: ObjectId, snapshot: ApartmentSnapshotV1): string {
  if (id === 'transmitter') return snapshot.flapOpen ? COPY.object.transmitter.open : COPY.object.transmitter.shut;
  return COPY.object[id] as string;
}

export function projectFittingCommand(state: ApartmentState, object: ObjectId, part: NonNullable<CapturedPress['part']>): ControlId | null {
  if ((object === 'service-papers' || object === 'repair-cover' || object === 'service-tag') && !state.snapshot.flapOpen) return null;
  if (object === 'transmitter' && !state.snapshot.flapOpen && part !== 'flap') return null;
  if (object === 'transmitter' && state.snapshot.flapOpen && !['flap', 'button', 'wheel', 'linkage', 'shutter'].includes(part)) return null;
  return primaryVerb(state, object, part);
}
