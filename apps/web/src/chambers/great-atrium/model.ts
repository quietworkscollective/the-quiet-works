import {
  normalizeGreatAtriumSnapshot,
  type GreatAtriumSnapshotV1,
} from '@tqw/engine';
import { tokenForRecord } from './sealed.ts';
import { atriumViewId, type AtriumViewId } from './views.ts';
import type { Finding as StoreFinding } from '@tqw/engine';
import {
  ARCHIVE_RECORDS,
  MODEL_ANCHORS,
  OBJECTS,
  STATIONS,
  type AtriumSealedItem,
  type ActionFeedback,
  type AtriumAction,
  type CapturedPress,
  type ControlId,
  type Destination,
  type FrameTarget,
  type HintRung,
  type ObjectId,
  type Phase,
  type RecordId,
  type SaveReceipt,
  type SquareRef,
  type StationId,
  type VerbId,
} from './contract.ts';

export type AtriumReaderItem = AtriumSealedItem;
export type AtriumReaderId = RecordId | 'memo-001' | 'dispatch-ticket';

export type ModelAction = AtriumAction
  | { readonly type: 'retry-reader'; readonly id: AtriumReaderId; readonly request: number; readonly visit: number };

export type AtriumEffect =
  | { readonly type: 'commit'; readonly snapshot: GreatAtriumSnapshotV1; readonly expectedArchiveEpoch: number }
  | { readonly type: 'open-record'; readonly id: RecordId; readonly token: string; readonly request: number; readonly opener: ControlId }
  | { readonly type: 'open-reference'; readonly source: 'memo-001' | 'dispatch-ticket'; readonly request: number }
  | { readonly type: 'leave' }
  | { readonly type: 'focus'; readonly target: string };

export interface AtriumState {
  readonly phase: Phase;
  readonly circuitTraced: boolean;
  readonly bracketTurned: boolean;
  readonly armTilted: boolean;
  readonly leatherExposed: boolean;
  readonly tagLifted: boolean;
  readonly spareTurned: boolean;
  readonly found: readonly RecordId[];
  readonly officeSourceFound: boolean;
  readonly tomorrowSourceFound: boolean;
  readonly officeCopyOpen: boolean;
  readonly tomorrowCopyOpen: boolean;
  readonly station: StationId;
  readonly object: ObjectId;
  readonly square: SquareRef | null;
  readonly panel: 'objects' | 'archive' | 'overflow' | 'reader' | null;
  readonly panelOpener: ControlId | null;
  readonly overflowOpen: boolean;
  readonly hintRung: HintRung;
  readonly hintText: string | null;
  readonly hintTarget: string | null;
  readonly highlightedDestination: Destination | null;
  readonly sourceReview: 1 | 2 | 3 | null;
  readonly lastQuotation: string | null;
  readonly caption: string;
  readonly observation: string;
  readonly contact: ActionFeedback | null;
  readonly contactSerial: number;
  readonly activePress: CapturedPress | null;
  readonly saveReceipt: SaveReceipt;
  readonly archiveEpoch: number;
  readonly visit: number;
  readonly sheet: number;
  readonly request: number;
  readonly readerId: AtriumReaderId | null;
  readonly readerStatus: 'closed' | 'loading' | 'ready' | 'failed';
  readonly readerItem: AtriumReaderItem | null;
  readonly graphics: 'visual' | 'text' | 'loading';
  readonly focusTarget: string | null;
  readonly newlyFiled: RecordId | null;
}

export interface AvailableAction {
  readonly objectId: ObjectId | 'room';
  readonly controlId: ControlId;
  readonly label: string;
  readonly intent: CapturedPress['intent'];
}

export interface AtriumView {
  readonly phase: Phase;
  readonly stations: readonly { readonly id: StationId; readonly label: string; readonly selected: boolean }[];
  readonly objects: readonly { readonly id: ObjectId; readonly label: string; readonly selected: boolean; readonly clue: string }[];
  readonly selectedObject: ObjectId;
  readonly controls: readonly AvailableAction[];
  readonly overflow: readonly AvailableAction[];
  readonly hint: { readonly rung: HintRung; readonly text: string; readonly target: string | null } | null;
  readonly hintUnderlineTarget: string | null;
  readonly currentSource: { readonly id: string | null; readonly holder: string | null; readonly text: string | null };
  readonly lastQuotation: string | null;
  readonly caption: string;
  readonly observation: string;
  readonly highlightedDestination: Destination | null;
  readonly addressMark: { readonly destination: Destination; readonly text: string; readonly border: true; readonly underline: true } | null;
  readonly feedback: ActionFeedback | null;
  readonly contactSerial: number;
  readonly panel: AtriumState['panel'];
  readonly panelOpener: ControlId | null;
  readonly reader: { readonly id: AtriumReaderId; readonly status: AtriumState['readerStatus']; readonly item: AtriumReaderItem | null } | null;
  readonly readerFailure: string | null;
  readonly readerActions: readonly {
    readonly objectId: ObjectId | 'room';
    readonly controlId: ControlId;
    readonly label: string;
    readonly action: 'activate' | 'open-found' | 'retry-reader' | 'control';
    readonly id?: AtriumReaderId;
    readonly request?: number;
    readonly visit?: number;
  }[];
  readonly archive: { readonly records: readonly (typeof ARCHIVE_RECORDS)[number][]; readonly emptyText: string | null };
  readonly receipt: { readonly value: Exclude<SaveReceipt, 'unattempted'>; readonly text: string } | null;
  readonly archiveReceipt: { readonly value: Exclude<SaveReceipt, 'unattempted'>; readonly text: string } | null;
  readonly filingTitle: string | null;
  readonly filing: { readonly id: RecordId; readonly title: string; readonly text: string } | null;
  readonly result: readonly string[] | null;
  readonly exit: { readonly label: 'Leave'; readonly destination: 'Return to the corridor'; readonly margin: 'WAY OUT: CORRIDOR' };
  readonly lineControls: readonly { readonly leg: 1 | 2 | 3; readonly controlId: VerbId; readonly label: string; readonly enabled: boolean }[];
  readonly scene: {
    readonly frame: FrameTarget;
    readonly selectedObject: ObjectId;
    readonly square: SquareRef | null;
    readonly contact: ActionFeedback | null;
    readonly contactSerial: number;
    readonly lines: readonly (1 | 2 | 3)[];
    readonly poses: {
      readonly cover: 'shut' | 'open';
      readonly bracket: 'rest' | 'turned';
      readonly arm: 'rest' | 'tilted';
      readonly leather: 'folded' | 'exposed';
      readonly tag: 'down' | 'lifted';
      readonly spare: 'sewn' | 'turned';
      readonly officeCopy: 'closed' | 'open';
      readonly tomorrowCopy: 'closed' | 'open';
      readonly reveal: null | {
        readonly drawnBearing: 'A_DrawnBearing';
        readonly realShimEdge: 'A_RealShimEdge';
        readonly repairIndex: 'A_RepairIndex';
      };
    };
    readonly modelAnchors: typeof MODEL_ANCHORS;
  };
  readonly textDrawing: {
    readonly heading: 'GREAT ATRIUM - ROUTING AND SUPPORT SECTION';
    readonly lines: readonly (1 | 2 | 3)[];
    readonly margin: 'WAY OUT: CORRIDOR';
    readonly supports: readonly string[];
  };
  readonly focusTarget: string | null;
  readonly graphics: AtriumState['graphics'];
}

export interface AtriumViewContext {
  readonly found?: readonly StoreFinding[];
  readonly archiveEpoch?: number;
}

export interface AtriumRuntime {
  restore(snapshot: unknown, visit: AtriumState | null, found: readonly StoreFinding[], archiveEpoch?: number): AtriumState;
  step(state: AtriumState, action: ModelAction): { readonly state: AtriumState; readonly effects: readonly AtriumEffect[] };
  view(state: AtriumState, context?: AtriumViewContext): AtriumView;
  snapshot(state: AtriumState): GreatAtriumSnapshotV1;
  withWriteResult(state: AtriumState, result: 'device' | 'visit'): AtriumState;
  withWriteResult(state: AtriumState, result: 'stale-epoch', currentStore: AtriumCurrentStore): AtriumState;
}

export interface AtriumCurrentStore {
  readonly snapshot: unknown;
  readonly found: readonly StoreFinding[];
  readonly archiveEpoch: number;
}

const DESTINATIONS: readonly Destination[] = ['exchange', 'tomorrow', 'office-return'];
const DESTINATION_CONTROL: Readonly<Record<Destination, VerbId>> = {
  exchange: 'dest-exchange',
  tomorrow: 'dest-tomorrow',
  'office-return': 'dest-office-return',
};
const DESTINATION_LABEL: Readonly<Record<Destination, string>> = {
  exchange: 'THE EXCHANGE',
  tomorrow: 'TOMORROW ENGINE',
  'office-return': 'CERTIFICATION OFFICE - ROUTING TRAY',
};
const PHASE_DESTINATION: Readonly<Partial<Record<Phase, Destination>>> = {
  office: 'exchange',
  exchange: 'tomorrow',
  tomorrow: 'office-return',
};
const LINE_QUOTATIONS: Readonly<Record<1 | 2 | 3, string>> = {
  1: 'Onward enquiries: THE EXCHANGE. Connection: CERTIFICATION.',
  2: 'INBOUND RECORD: THE EXCHANGE / CERTIFICATION enquiries forwarded here. Routing only; no approval issued.',
  3: 'RETURN ENQUIRY TO: CERTIFICATION OFFICE - ROUTING TRAY.',
};
const LINE_SOURCES: Readonly<Record<1 | 2 | 3, string>> = {
  1: 'memo-onward',
  2: 'ticket-inbound',
  3: 'ticket-return',
};
const LINE_DESTINATIONS: Readonly<Record<1 | 2 | 3, Destination>> = {
  1: 'exchange',
  2: 'tomorrow',
  3: 'office-return',
};
const SURFACE_OBSERVATIONS: Readonly<Record<'square' | 'strap' | 'perimeter-beam' | 'column' | 'floor', string>> = {
  square: 'The square is fixed to the strap.',
  strap: 'The strap hangs from the outer frame.',
  'perimeter-beam': 'The beam rests on the columns.',
  column: 'The column bears on its bolted foot.',
  floor: 'The foot is bolted to the floor.',
};
const RESULT = [
  'Enquiry returned to the Office routing tray.',
  'Outer bearings and recorded repairs carry the structure.',
] as const;
const SUPPORT_SECTION_INSCRIPTION = 'Central gap: reserved capacity. Loads carried by outer bearings.';
const READER_FAILURE = 'Unable to open this record.';

const HINTS: Readonly<Record<Phase, Readonly<Record<1 | 2 | 3, string>>>> = {
  parked: {
    1: 'The memo is clipped beside the pencil rest.',
    2: 'Its last line gives the first address. The pencil starts beside the Office form.',
    3: 'Press Trace return.',
  },
  office: {
    1: 'Who took the enquiry first?',
    2: 'Read Onward enquiries on the clipped memo.',
    3: 'Press THE EXCHANGE.',
  },
  exchange: {
    1: 'Who received the forwarded enquiry?',
    2: 'Read the holder name above the inbound record.',
    3: 'Press TOMORROW ENGINE.',
  },
  tomorrow: {
    1: 'Where did the ticket send it back?',
    2: 'Read RETURN ENQUIRY TO on the ticket.',
    3: 'Press CERTIFICATION OFFICE - ROUTING TRAY.',
  },
  returned: {
    1: 'The drawing marks the way out.',
    2: 'Find WAY OUT: CORRIDOR in the drawing margin and beside Leave.',
    3: 'Press Leave.',
  },
};

const OBJECT_ACTIONS: Readonly<Record<ObjectId, readonly VerbId[]>> = {
  drawing: [],
  'office-inspection': ['open-reference-copy'],
  'tomorrow-dispatch': ['open-reference-copy'],
  'desk-plate': ['read-plate'],
  'exchange-connection-card': ['read-connection-card'],
  'hinged-cover': ['inspect-cover'],
  bracket: ['turn-bracket'],
  'low-arm': ['tilt-arm'],
  'repair-tag': ['lift-repair-tag'],
  'bench-note': ['read-bench-note'],
  square: ['examine-surface'],
  strap: ['examine-surface'],
  'perimeter-beam': ['examine-surface'],
  column: ['examine-surface'],
  floor: ['examine-surface'],
  'interior-door': [],
};

const VERB_LABELS: Readonly<Record<VerbId, string>> = {
  'dest-exchange': 'THE EXCHANGE',
  'dest-tomorrow': 'TOMORROW ENGINE',
  'dest-office-return': 'CERTIFICATION OFFICE - ROUTING TRAY',
  'trace-return': 'Trace return',
  'read-line-1': 'Read line 1 to THE EXCHANGE',
  'read-line-2': 'Read line 2 to TOMORROW ENGINE',
  'read-line-3': 'Read line 3 to CERTIFICATION OFFICE - ROUTING TRAY',
  'trace-again': 'Trace again',
  'open-reference-copy': 'Open reference copy',
  'read-plate': 'Read plate',
  'read-connection-card': 'Read connection card',
  'inspect-cover': 'Inspect cover',
  'turn-bracket': 'Turn bracket',
  'read-support-section': 'Read support section',
  'examine-open-bracket': 'Examine Open Bracket',
  'tilt-arm': 'Tilt arm',
  'rub-leather': 'Rub leather',
  'read-ledger': 'Read ledger',
  'lift-repair-tag': 'Lift repair tag',
  'read-repair-note': 'Read repair note',
  'examine-packing-shim': 'Examine Packing Shim',
  'turn-spare': 'Turn spare',
  'read-bench-note': 'Read bench note',
  'examine-surface': 'Examine surface',
};

function idsFromFound(findings: readonly StoreFinding[]): RecordId[] {
  const ids = new Set(findings.map((finding) => finding.id));
  return ARCHIVE_RECORDS.filter((record) => ids.has(record.id)).map((record) => record.id);
}

function initialState(visit: number, archiveEpoch: number): AtriumState {
  return {
    phase: 'parked', circuitTraced: false, bracketTurned: false, armTilted: false,
    leatherExposed: false, tagLifted: false, spareTurned: false, found: [],
    officeSourceFound: false, tomorrowSourceFound: false, officeCopyOpen: false, tomorrowCopyOpen: false,
    station: 'inspection-table', object: 'drawing', square: null, panel: null, panelOpener: null,
    overflowOpen: false, hintRung: 0, hintText: null, hintTarget: null, highlightedDestination: null,
    sourceReview: null, lastQuotation: null, caption: 'Where did the request for a signature go?',
    observation: '', contact: null, contactSerial: 0, activePress: null, saveReceipt: 'unattempted', archiveEpoch,
    visit, sheet: 1, request: 0, readerId: null, readerStatus: 'closed', readerItem: null,
    graphics: 'visual', focusTarget: null, newlyFiled: null,
  };
}

function hasFound(state: AtriumState, id: RecordId): boolean {
  return state.found.includes(id);
}

function archiveRecord(id: RecordId): (typeof ARCHIVE_RECORDS)[number] {
  const record = ARCHIVE_RECORDS.find((entry) => entry.id === id);
  if (record === undefined) throw new Error('Unknown Great Atrium record id');
  return record;
}

function sourceFlags(findings: readonly StoreFinding[]) {
  return {
    office: findings.some((finding) => finding.id === 'memo-001'),
    tomorrow: findings.some((finding) => finding.id === 'dispatch-ticket'),
  };
}

export function restore(
  snapshot: unknown,
  visit: AtriumState | null,
  findings: readonly StoreFinding[] = [],
  archiveEpoch = 0,
): AtriumState {
  const localFound = idsFromFound(findings);
  const durable = normalizeGreatAtriumSnapshot(snapshot, localFound);
  const flags = sourceFlags(findings);
  const nextVisit = (visit?.visit ?? 0) + 1;
  const restored = { ...initialState(nextVisit, archiveEpoch), ...durable };
  return {
    ...restored,
    found: durable.found,
    leatherExposed: durable.found.includes('the-belt-stop'),
    officeSourceFound: flags.office,
    tomorrowSourceFound: flags.tomorrow,
    officeCopyOpen: flags.office || durable.found.includes('office-inspection'),
    tomorrowCopyOpen: flags.tomorrow || durable.found.includes('tomorrow-dispatch'),
    observation: durable.phase === 'office' ? 'The pencil is seated at the Office mark.'
      : durable.phase === 'exchange' ? 'The inbound record is under TOMORROW ENGINE.'
        : durable.phase === 'tomorrow' ? 'The ticket return address is at the front of the holder.'
          : durable.phase === 'returned' ? 'The supports are exposed.' : '',
    caption: currentPhaseCaption(restored),
    lastQuotation: durable.phase === 'exchange' ? LINE_QUOTATIONS[1]
      : durable.phase === 'tomorrow' ? LINE_QUOTATIONS[2]
        : durable.phase === 'returned' ? LINE_QUOTATIONS[3] : null,
    sheet: (visit?.sheet ?? 0) + 1,
    request: (visit?.request ?? 0) + 1,
  };
}

export function snapshot(state: AtriumState): GreatAtriumSnapshotV1 {
  return {
    version: 1,
    phase: state.phase,
    circuitTraced: state.circuitTraced,
    bracketTurned: state.bracketTurned,
    armTilted: state.armTilted,
    tagLifted: state.tagLifted,
    spareTurned: state.spareTurned,
    found: state.found,
  };
}

export function withWriteResult(state: AtriumState, result: 'device' | 'visit'): AtriumState;
export function withWriteResult(state: AtriumState, result: 'stale-epoch', currentStore: AtriumCurrentStore): AtriumState;
export function withWriteResult(
  state: AtriumState,
  result: 'device' | 'visit' | 'stale-epoch',
  currentStore?: AtriumCurrentStore,
): AtriumState {
  if (result === 'stale-epoch') {
    if (currentStore === undefined) throw new Error('Current store state is required after a stale Archive epoch.');
    return restore(currentStore.snapshot, state, currentStore.found, currentStore.archiveEpoch);
  }
  return { ...state, saveReceipt: result };
}

function recordFound(state: AtriumState, id: RecordId): AtriumState {
  if (state.found.includes(id)) return state;
  const next = ARCHIVE_RECORDS.filter((record) => state.found.includes(record.id) || record.id === id).map((record) => record.id);
  return { ...state, found: next };
}

function stateSnapshotEqual(a: AtriumState, b: AtriumState): boolean {
  return JSON.stringify(snapshot(a)) === JSON.stringify(snapshot(b));
}

function commitEffect(state: AtriumState): AtriumEffect {
  return { type: 'commit', snapshot: snapshot(state), expectedArchiveEpoch: state.archiveEpoch };
}

function output(before: AtriumState, next: AtriumState, effects: readonly AtriumEffect[] = []) {
  const all = [...effects];
  if (!stateSnapshotEqual(before, next)) all.push(commitEffect(next));
  return { state: next, effects: all };
}

function actionFeedback(
  state: AtriumState,
  caption: string,
  contact: ActionFeedback['contact'] = 'released',
  destination: Destination | null = null,
  quotation: string | null = null,
): AtriumState {
  return {
    ...state,
    caption,
    contact: { caption, contact, destination, quotation },
    contactSerial: state.contactSerial + 1,
    newlyFiled: null,
  };
}

function closeReader(state: AtriumState): Pick<AtriumState, 'readerId' | 'readerStatus' | 'readerItem' | 'request'> {
  return {
    readerId: null,
    readerStatus: 'closed',
    readerItem: null,
    request: state.panel === 'reader' ? state.request + 1 : state.request,
  };
}

function focusForOpener(opener: ControlId | null): string {
  if (opener === null) return 'ga-object-heading';
  if (opener === 'more-actions') return 'ga-more-actions';
  if (opener === 'objects' || opener === 'archive') return `ga-${opener}`;
  if (opener.startsWith('found-')) return `ga-${opener}`;
  return `ga-action-${opener}`;
}

function currentPhaseCaption(state: AtriumState): string {
  switch (state.phase) {
    case 'parked': return 'Where did the request for a signature go?';
    case 'office': return 'Pencil at the Office.';
    case 'exchange': return 'Line drawn to THE EXCHANGE.';
    case 'tomorrow': return 'Line drawn to TOMORROW ENGINE.';
    case 'returned': return 'Circuit traced';
  }
}

function expectedDestination(state: AtriumState): Destination | null {
  return PHASE_DESTINATION[state.phase] ?? null;
}

function phaseForLeg(leg: 1 | 2 | 3): Phase {
  return leg === 1 ? 'exchange' : leg === 2 ? 'tomorrow' : 'returned';
}

function lineControl(leg: 1 | 2 | 3): VerbId {
  return `read-line-${leg}` as VerbId;
}

function availableObjectActions(state: AtriumState): VerbId[] {
  const base = [...OBJECT_ACTIONS[state.object]];
  switch (state.object) {
    case 'drawing': {
      const phaseAction: VerbId = state.phase === 'parked' || state.phase === 'office'
        ? 'trace-return'
        : state.phase === 'exchange' ? 'read-line-1'
          : state.phase === 'tomorrow' ? 'read-line-1'
            : 'trace-again';
      const verbs = state.phase === 'tomorrow'
        ? [...DESTINATIONS.map((destination) => DESTINATION_CONTROL[destination]), 'read-line-1' as const, 'read-line-2' as const]
        : [phaseAction, ...DESTINATIONS.map((destination) => DESTINATION_CONTROL[destination])];
      return verbs;
    }
    case 'bracket':
      if (state.bracketTurned) base.push('read-support-section', 'examine-open-bracket');
      return base;
    case 'low-arm':
      if (state.armTilted) base.push('rub-leather', 'read-ledger');
      return base;
    case 'repair-tag':
      if (state.tagLifted) base.push('read-repair-note', 'examine-packing-shim', 'turn-spare');
      return base;
    default:
      return base;
  }
}

export function availableActions(state: AtriumState): readonly AvailableAction[] {
  const actions = availableObjectActions(state).map((controlId) => ({
    objectId: state.object,
    controlId,
    label: VERB_LABELS[controlId],
    intent: controlId === 'trace-again' ? 'restart' : controlId.startsWith('read-line-') ? 'review' : 'act',
  } as const));
  const utilities: AvailableAction[] = [
    { objectId: 'room', controlId: 'leave', label: 'Leave', intent: 'act' },
    { objectId: 'room', controlId: 'objects', label: 'Objects', intent: 'review' },
    { objectId: 'room', controlId: 'hint', label: 'Hint', intent: 'review' },
    { objectId: 'room', controlId: 'archive', label: 'Archive', intent: 'review' },
  ];
  if (state.station !== 'inspection-table' || state.object !== 'drawing' || state.panel !== null) {
    utilities.push({ objectId: 'room', controlId: 'back-to-table', label: 'Back to table', intent: 'review' });
  }
  if (state.panel !== null) utilities.push({ objectId: 'room', controlId: 'close', label: 'Close', intent: 'review' });
  if (state.graphics === 'text') utilities.push({ objectId: 'room', controlId: 'retry-3d', label: 'Retry 3D', intent: 'review' });
  return [...actions, ...utilities];
}

function openRecord(
  state: AtriumState,
  id: RecordId,
  opener: ControlId,
  caption = `Archive open: ${archiveRecord(id).title}.`,
): { state: AtriumState; effects: AtriumEffect[] } {
  const request = state.request + 1;
  const feedback = actionFeedback(state, caption);
  return {
    state: {
      ...feedback,
      panel: 'reader', panelOpener: opener, request,
      readerId: id, readerStatus: 'loading', readerItem: null,
      focusTarget: 'ga-reader',
    },
    effects: [{ type: 'open-record', id, token: tokenForRecord(id), request, opener }],
  };
}

function openReference(state: AtriumState, source: 'memo-001' | 'dispatch-ticket', opener: ControlId, caption: string) {
  const request = state.request + 1;
  const feedback = actionFeedback(state, caption);
  return {
    state: {
      ...feedback,
      panel: 'reader' as const, panelOpener: opener, request,
      readerId: source, readerStatus: 'loading' as const, readerItem: null,
      officeCopyOpen: source === 'memo-001' || state.officeCopyOpen,
      tomorrowCopyOpen: source === 'dispatch-ticket' || state.tomorrowCopyOpen,
      focusTarget: 'ga-reader',
    },
    effects: [{ type: 'open-reference' as const, source, request }],
  };
}

function lineReview(state: AtriumState, leg: 1 | 2 | 3): AtriumState {
  const drawn = state.phase === 'parked' || state.phase === 'office' ? 0
    : state.phase === 'exchange' ? 1 : state.phase === 'tomorrow' ? 2 : 3;
  if (leg > drawn) return actionFeedback(state, 'No line has been drawn there yet.', 'stop');
  const quote = LINE_QUOTATIONS[leg];
  return {
    ...actionFeedback(state, `Source shown for ${DESTINATION_LABEL[LINE_DESTINATIONS[leg]]}.`, 'released', null, quote),
    sourceReview: leg,
    lastQuotation: quote,
    station: 'inspection-table', object: 'drawing', square: null,
    panel: null, panelOpener: null, overflowOpen: false,
    observation: quote,
  };
}

function destinationPress(state: AtriumState, destination: Destination): { state: AtriumState; effects: AtriumEffect[] } {
  if (state.phase === 'parked') {
    return { state: actionFeedback(state, 'Press Trace return to start.', 'stop', destination), effects: [] };
  }
  if (state.phase === 'returned') {
    const leg = DESTINATIONS.indexOf(destination) + 1 as 1 | 2 | 3;
    return { state: lineReview(state, leg), effects: [] };
  }

  const target = expectedDestination(state);
  if (target !== destination) {
    const sourceTarget = target;
    const caption = 'Wrong stop. The enquiry line names a different address.';
    return {
      state: {
        ...actionFeedback(state, caption, 'stop', destination),
        highlightedDestination: sourceTarget,
        sourceReview: state.phase === 'office' ? 1 : state.phase === 'exchange' ? 2 : 3,
        observation: sourceTarget === null ? state.observation : `Current printed destination: ${DESTINATION_LABEL[sourceTarget]}.`,
      },
      effects: [],
    };
  }

  const leg: 1 | 2 | 3 = state.phase === 'office' ? 1 : state.phase === 'exchange' ? 2 : 3;
  const phase = phaseForLeg(leg);
  const quote = LINE_QUOTATIONS[leg];
  let next: AtriumState = {
    ...state,
    phase,
    sheet: state.sheet + 1,
    highlightedDestination: null,
    sourceReview: null,
    lastQuotation: quote,
    station: 'inspection-table', object: 'drawing', square: null,
    panel: null, panelOpener: null, overflowOpen: false,
    hintRung: 0, hintText: null, hintTarget: null,
    observation: leg === 1 ? 'The inbound record is under TOMORROW ENGINE.'
      : leg === 2 ? 'The ticket return address is at the front of the holder.'
        : 'The supports are exposed.',
  };
  const caption = leg === 3 ? 'Circuit traced' : `Line drawn to ${DESTINATION_LABEL[destination]}.`;
  next = actionFeedback(next, caption, 'released', destination, quote);
  const effects: AtriumEffect[] = [];
  if (leg === 3) {
    next = { ...next, circuitTraced: true, newlyFiled: hasFound(next, 'operating-diagram-return-circuit') ? null : 'operating-diagram-return-circuit' };
    next = recordFound(next, 'operating-diagram-return-circuit');
  }
  return { state: next, effects };
}

function startTrace(state: AtriumState): AtriumState {
  if (state.phase === 'parked') {
    return {
      ...actionFeedback(state, 'Pencil at the Office.'),
      phase: 'office', sheet: state.sheet + 1,
      hintRung: 0, hintText: null, hintTarget: null,
      observation: 'The pencil is seated at the Office mark.',
    };
  }
  if (state.phase === 'office') return actionFeedback(state, 'Pencil at the Office.');
  return actionFeedback(state, state.phase === 'returned' ? 'Circuit traced' : 'Pencil already on the route.', 'stop');
}

function restartTrace(state: AtriumState): AtriumState {
  if (state.phase !== 'returned') return actionFeedback(state, currentPhaseCaption(state), 'stop');
  return {
    ...actionFeedback(state, 'Fresh sheet. Pencil at the Office.'),
    phase: 'office', sheet: state.sheet + 1,
    station: 'inspection-table', object: 'drawing', square: null,
    panel: null, panelOpener: null, overflowOpen: false,
    officeCopyOpen: state.officeSourceFound || hasFound(state, 'office-inspection'),
    tomorrowCopyOpen: state.tomorrowSourceFound || hasFound(state, 'tomorrow-dispatch'),
    hintRung: 0, hintText: null, hintTarget: null,
    highlightedDestination: null, sourceReview: null, lastQuotation: LINE_QUOTATIONS[1],
    observation: 'A clean working sheet is ready.', newlyFiled: null,
  };
}

function addRecord(
  state: AtriumState,
  id: RecordId,
  opener: ControlId,
  actionCaption?: string,
): { state: AtriumState; effects: AtriumEffect[] } {
  const alreadyFound = hasFound(state, id);
  const next = recordFound(state, id);
  const title = archiveRecord(id).title;
  const caption = actionCaption ?? (alreadyFound ? `Archive open: ${title}.` : `Filed in Archive: ${title}.`);
  const opened = openRecord(next, id, opener, caption);
  return {
    state: {
      ...opened.state,
      newlyFiled: alreadyFound ? null : id,
    },
    effects: opened.effects,
  };
}

function triggerObjectAction(state: AtriumState, control: VerbId): { state: AtriumState; effects: AtriumEffect[] } {
  switch (control) {
    case 'dest-exchange': return destinationPress(state, 'exchange');
    case 'dest-tomorrow': return destinationPress(state, 'tomorrow');
    case 'dest-office-return': return destinationPress(state, 'office-return');
    case 'trace-return': return { state: startTrace(state), effects: [] };
    case 'trace-again': return { state: restartTrace(state), effects: [] };
    case 'read-line-1': return { state: lineReview(state, 1), effects: [] };
    case 'read-line-2': return { state: lineReview(state, 2), effects: [] };
    case 'read-line-3': return { state: lineReview(state, 3), effects: [] };
    case 'open-reference-copy': {
      const source = state.object === 'office-inspection' ? 'memo-001' : 'dispatch-ticket';
      const record = source === 'memo-001' ? 'office-inspection' : 'tomorrow-dispatch';
      const newlyFound = !hasFound(state, record);
      const next = newlyFound ? recordFound(state, record) : state;
      const title = archiveRecord(record).title;
      const caption = newlyFound ? `Filed in Archive: ${title}.`
        : source === 'memo-001' ? 'Office inspection open.' : 'Tomorrow dispatch open.';
      const opened = openReference(next, source, control, caption);
      return {
        state: {
          ...opened.state,
          newlyFiled: newlyFound ? record : null,
        },
        effects: opened.effects,
      };
    }
    case 'read-plate':
      return { state: { ...actionFeedback(state, 'GREAT ATRIUM - ROUTING AND SUPPORT SECTION'), observation: 'GREAT ATRIUM - ROUTING AND SUPPORT SECTION.' }, effects: [] };
    case 'read-connection-card':
      return { state: { ...actionFeedback(state, 'THE EXCHANGE - CERTIFICATION'), observation: 'THE EXCHANGE - CERTIFICATION.' }, effects: [] };
    case 'inspect-cover':
      return { state: actionFeedback(state, state.phase === 'returned' ? 'Cover open. Bearing in view.' : 'Cover held by the pencil slide.'), effects: [] };
    case 'turn-bracket': {
      if (state.bracketTurned) return { state: actionFeedback(state, 'Bracket turned. Section exposed.', 'stop'), effects: [] };
      return { state: actionFeedback({ ...state, bracketTurned: true, observation: 'There is a sheet behind the pin.' }, 'Bracket turned. Section exposed.'), effects: [] };
    }
    case 'read-support-section':
      if (!state.bracketTurned) return { state: actionFeedback(state, 'Turn the bracket to expose the section.', 'stop'), effects: [] };
      return addRecord({ ...state, observation: SUPPORT_SECTION_INSCRIPTION }, 'unfinished-section', control, SUPPORT_SECTION_INSCRIPTION);
    case 'examine-open-bracket':
      if (!state.bracketTurned) return { state: actionFeedback(state, 'Turn the bracket to expose the pin.', 'stop'), effects: [] };
      return addRecord({ ...state, observation: 'Open bracket in view.' }, 'open-bracket', control);
    case 'tilt-arm':
      if (state.armTilted) return { state: actionFeedback(state, 'Arm tilted. Leather stop in view.', 'stop'), effects: [] };
      return { state: actionFeedback({ ...state, armTilted: true, observation: 'The short arm rests against the leather stop.' }, 'Arm tilted. Leather stop in view.'), effects: [] };
    case 'rub-leather':
      if (!state.armTilted) return { state: actionFeedback(state, 'Tilt the arm to reach the leather stop.', 'stop'), effects: [] };
      return addRecord({ ...state, leatherExposed: true, observation: 'Leather folded back. Two buckle holes show.' }, 'the-belt-stop', control);
    case 'read-ledger':
      if (!state.armTilted) return { state: actionFeedback(state, 'Tilt the arm to open the ledger.', 'stop'), effects: [] };
      return addRecord({ ...state, observation: 'Assembly ledger open.' }, 'assembly-ledger', control);
    case 'lift-repair-tag':
      if (state.tagLifted) return { state: actionFeedback(state, 'Tag lifted. Spare shim exposed.', 'stop'), effects: [] };
      return { state: actionFeedback({ ...state, tagLifted: true, observation: 'The blue thread goes through the card.' }, 'Tag lifted. Spare shim exposed.') , effects: [] };
    case 'read-repair-note':
      if (!state.tagLifted) return { state: actionFeedback(state, 'Lift the repair tag to read the note.', 'stop'), effects: [] };
      return addRecord({ ...state, observation: 'Repair note open.' }, 'repair-thread', control);
    case 'examine-packing-shim':
      if (!state.tagLifted) return { state: actionFeedback(state, 'Lift the repair tag to expose the spare.', 'stop'), effects: [] };
      return addRecord({ ...state, observation: 'Packing Shim examined.' }, 'packing-shim', control);
    case 'turn-spare':
      if (!state.tagLifted) return { state: actionFeedback(state, 'Lift the repair tag to reach the spare.', 'stop'), effects: [] };
      if (state.spareTurned) return addRecord({ ...state, observation: 'Both halves make a 6.' }, 'a-ruler-under-the-foot', control);
      return addRecord({ ...state, spareTurned: true, observation: 'Both halves make a 6.' }, 'a-ruler-under-the-foot', control);
    case 'read-bench-note':
      return addRecord({ ...state, observation: 'Bench note open.' }, 'space-left-quiet', control);
    case 'examine-surface': {
      const observation = SURFACE_OBSERVATIONS[state.object as keyof typeof SURFACE_OBSERVATIONS];
      return { state: actionFeedback({ ...state, observation }, observation), effects: [] };
    }
  }
}

function actionByControl(state: AtriumState, press: CapturedPress): { state: AtriumState; effects: AtriumEffect[] } {
  const control = press.control;
  const roomControls: readonly ControlId[] = ['leave', 'back-to-table', 'objects', 'hint', 'archive', 'close', 'retry-3d'];
  const drawingControls: readonly ControlId[] = [
    'dest-exchange', 'dest-tomorrow', 'dest-office-return', 'read-line-1', 'read-line-2', 'read-line-3',
  ];
  if (roomControls.includes(control) && press.object !== 'room'
    && !(control === 'leave' && press.object === 'interior-door')) {
    return { state: actionFeedback(state, 'The control is not available here.', 'stop'), effects: [] };
  }
  if (drawingControls.includes(control) && press.object !== 'drawing') {
    return { state: actionFeedback(state, 'The control is not available here.', 'stop'), effects: [] };
  }
  if (!roomControls.includes(control) && !drawingControls.includes(control)
    && control !== 'more-actions' && !control.startsWith('found-') && press.object !== state.object) {
    return { state: actionFeedback(state, 'Select the fitting before using it.', 'stop'), effects: [] };
  }
  if (control === 'leave') return {
    state: { ...actionFeedback(state, 'Back in the corridor.'), panel: null, ...closeReader(state) },
    effects: [{ type: 'leave' }],
  };
  if (control === 'back-to-table') {
    return {
      state: { ...actionFeedback(state, 'Back at the table.'), station: 'inspection-table', object: 'drawing', square: null, panel: null, panelOpener: null, overflowOpen: false, focusTarget: null, ...closeReader(state) },
      effects: [],
    };
  }
  if (control === 'objects') return { state: { ...actionFeedback(state, 'Choose an object.'), panel: 'objects', panelOpener: control, overflowOpen: false, ...closeReader(state) }, effects: [] };
  if (control === 'archive') return { state: { ...actionFeedback(state, 'Archive open.'), panel: 'archive', panelOpener: control, overflowOpen: false, ...closeReader(state) }, effects: [] };
  if (control === 'more-actions') return { state: { ...actionFeedback(state, 'More actions.'), panel: 'overflow', panelOpener: control, overflowOpen: true }, effects: [] };
  if (control === 'hint') {
    const rung: 1 | 2 | 3 = state.hintRung === 0 ? 1 : state.hintRung === 1 ? 2 : 3;
    const target = state.phase === 'office' ? 'A_MemoAddress'
      : state.phase === 'exchange' ? 'A_HolderName'
        : state.phase === 'tomorrow' ? 'A_ReturnAddress'
          : state.phase === 'returned' ? 'A_ExitMargin' : 'A_MemoAddress';
    const text = HINTS[state.phase][rung];
    return {
      state: {
        ...actionFeedback(state, text), station: 'inspection-table', object: 'drawing', square: null,
        panel: null, panelOpener: null, overflowOpen: false, hintRung: rung,
        hintText: text, hintTarget: target, focusTarget: 'ga-hint', sourceReview: null,
        readerId: null, readerStatus: 'closed', readerItem: null,
        request: state.panel === 'reader' ? state.request + 1 : state.request,
      },
      effects: [],
    };
  }
  if (control === 'close') {
    const target = focusForOpener(state.panelOpener);
    return {
      state: { ...actionFeedback(state, 'Panel closed.'), panel: null, panelOpener: null, overflowOpen: false, ...closeReader(state), focusTarget: target },
      effects: [{ type: 'focus', target }],
    };
  }
  if (control === 'retry-3d') return { state: { ...actionFeedback({ ...state, graphics: 'loading' }, 'Opening room view.'), graphics: 'loading' }, effects: [] };
  if (control.startsWith('found-')) {
    const id = control.slice('found-'.length) as RecordId;
    if (ARCHIVE_RECORDS.some((record) => record.id === id) && hasFound(state, id)) return openRecord(state, id, control);
  }
  if (control in VERB_LABELS) return triggerObjectAction(state, control as VerbId);
  return { state: actionFeedback(state, 'The control is not available here.', 'stop'), effects: [] };
}

function captureIsCurrent(state: AtriumState, press: CapturedPress): boolean {
  return press.visit === state.visit && press.sheet === state.sheet;
}

export function step(state: AtriumState, action: ModelAction): { readonly state: AtriumState; readonly effects: readonly AtriumEffect[] } {
  const before = state;
  let next = state;
  let effects: AtriumEffect[] = [];

  switch (action.type) {
    case 'select-station': {
      const station = STATIONS.find((item) => item.id === action.id);
      if (!station) return output(before, actionFeedback(state, 'Choose a station.', 'stop'));
      next = {
        ...actionFeedback(state, `${station.label} selected.`), station: station.id,
        object: station.defaultObject, square: null, panel: null, panelOpener: null,
        overflowOpen: false, sourceReview: null, ...closeReader(state),
      };
      break;
    }
    case 'select-object': {
      const object = OBJECTS.find((item) => item.id === action.id);
      if (!object) return output(before, actionFeedback(state, 'Choose an object.', 'stop'));
      next = {
        ...actionFeedback(state, object.label), station: object.station,
        object: object.id, square: action.id === 'square' ? action.square ?? null : null,
        panel: null, panelOpener: null, overflowOpen: false, sourceReview: null,
        observation: object.id in SURFACE_OBSERVATIONS ? SURFACE_OBSERVATIONS[object.id as keyof typeof SURFACE_OBSERVATIONS] : object.label,
        ...closeReader(state),
      };
      if (object.id in SURFACE_OBSERVATIONS) next = actionFeedback(next, SURFACE_OBSERVATIONS[object.id as keyof typeof SURFACE_OBSERVATIONS]);
      break;
    }
    case 'press-down':
      next = {
        ...state,
        activePress: action.press,
        contact: { caption: state.caption, contact: 'pressed', destination: null, quotation: null },
        contactSerial: state.contactSerial + 1,
      };
      break;
    case 'cancel-press':
      next = {
        ...state,
        activePress: null,
        contact: state.contact ? { ...state.contact, contact: 'released' } : null,
        contactSerial: state.contactSerial + 1,
      };
      break;
    case 'activate': {
      const captured = state.activePress ?? action.press;
      if (!captureIsCurrent(state, captured)) {
        next = actionFeedback(state, currentPhaseCaption(state), 'stop');
        break;
      }
      const activated = actionByControl(state, captured);
      next = { ...activated.state, activePress: null };
      effects = activated.effects;
      break;
    }
    case 'open-found': {
      if (!hasFound(state, action.id)) {
        next = actionFeedback(state, 'Found records appear here.', 'stop');
        break;
      }
      const opened = openRecord(state, action.id, `found-${action.id}`);
      next = opened.state;
      effects = opened.effects;
      break;
    }
    case 'escape':
      if (state.panel !== null) {
        const target = focusForOpener(state.panelOpener);
        next = { ...actionFeedback(state, 'Panel closed.'), panel: null, panelOpener: null, overflowOpen: false, ...closeReader(state), focusTarget: target };
        effects = [{ type: 'focus', target }];
      } else if (state.station !== 'inspection-table' || state.object !== 'drawing') {
        next = { ...actionFeedback(state, 'Back at the table.'), station: 'inspection-table', object: 'drawing', square: null };
      }
      break;
    case 'graphics-lost':
      next = { ...actionFeedback({ ...state, graphics: 'text' }, 'Text view open.'), graphics: 'text' };
      break;
    case 'retry-3d':
      next = { ...actionFeedback({ ...state, graphics: 'loading' }, 'Opening room view.'), graphics: 'loading' };
      break;
    case 'graphics-ready':
      next = { ...actionFeedback({ ...state, graphics: 'visual' }, 'Room view open.'), graphics: 'visual' };
      break;
    case 'reader-resolved':
      if (action.request !== state.request || state.panel !== 'reader' || state.readerStatus !== 'loading' || state.readerId === null) break;
      if (action.item === null || action.item.id !== state.readerId) {
        next = { ...actionFeedback(state, READER_FAILURE), readerStatus: 'failed', readerItem: null };
      } else {
        next = { ...state, readerStatus: 'ready', readerItem: action.item };
      }
      break;
    case 'retry-reader':
      if (action.visit !== state.visit || action.request !== state.request
        || state.readerStatus !== 'failed' || action.id !== state.readerId) break;
      if (action.id === 'memo-001' || action.id === 'dispatch-ticket') {
        const opened = openReference(state, action.id, 'open-reference-copy', 'Retrying this record.');
        next = opened.state;
        effects = opened.effects;
      } else {
        const opened = openRecord(state, action.id, `found-${action.id}`, 'Retrying this record.');
        next = opened.state;
        effects = opened.effects;
      }
      break;
  }

  return output(before, next, effects);
}

function sourceFor(state: AtriumState) {
  if (state.sourceReview !== null) {
    const leg = state.sourceReview;
    return { id: LINE_SOURCES[leg], holder: leg === 2 ? 'TOMORROW ENGINE' : null, text: LINE_QUOTATIONS[leg] };
  }
  if (state.phase === 'exchange') return { id: 'ticket-inbound', holder: 'TOMORROW ENGINE', text: LINE_QUOTATIONS[2] };
  if (state.phase === 'tomorrow' || state.phase === 'returned') return { id: 'ticket-return', holder: 'TOMORROW ENGINE', text: LINE_QUOTATIONS[3] };
  return { id: 'memo-onward', holder: null, text: LINE_QUOTATIONS[1] };
}

function observationForObject(state: AtriumState): string {
  if (state.observation !== '') return state.observation;
  const object = OBJECTS.find((entry) => entry.id === state.object);
  return object?.label ?? '';
}

function projectControls(state: AtriumState): { controls: AvailableAction[]; overflow: AvailableAction[] } {
  const controls = availableActions(state);
  const verbs = controls.filter((control) => control.objectId !== 'room');
  const utilities = controls.filter((control) => control.objectId === 'room');
  const moreActions: AvailableAction = {
    objectId: state.object, controlId: 'more-actions', label: 'More actions', intent: 'review',
  };
  const tomorrowDrawing = state.phase === 'tomorrow' && state.object === 'drawing' && verbs.length >= 5;
  const visibleVerbs = tomorrowDrawing
    ? [moreActions, ...verbs.slice(0, 3)]
    : verbs.length >= 5 ? [...verbs.slice(0, 3), moreActions] : verbs;
  const overflow = state.phase === 'tomorrow' && state.object === 'drawing'
    ? verbs.filter((control) => control.controlId === 'read-line-1' || control.controlId === 'read-line-2')
    : verbs.length >= 5 ? verbs.slice(3) : [];
  return { controls: [...visibleVerbs, ...utilities], overflow };
}

function clueFor(state: AtriumState, id: ObjectId): string {
  switch (id) {
    case 'bracket': return state.bracketTurned ? 'There is a sheet behind the pin.' : 'The sample turns on one pin.';
    case 'low-arm': return state.armTilted ? 'The folded leather has two dimples. The ledger is open at that edge.' : 'The short arm can rock against its stop.';
    case 'repair-tag': return state.tagLifted ? 'The spare can turn far enough for the cut edges to touch.' : 'The blue thread goes through the card.';
    case 'bench-note': return state.found.includes('space-left-quiet') ? 'The note opens towards the doorway.' : 'A clip holds paper under the seat rail.';
    case 'office-inspection': return state.officeCopyOpen ? 'The inspection copy is open.' : 'Evidence not yet read: Office inspection.';
    case 'tomorrow-dispatch': return state.tomorrowCopyOpen ? 'The dispatch copy is open.' : 'Evidence not yet read: Tomorrow dispatch.';
    case 'square': return SURFACE_OBSERVATIONS.square;
    case 'strap': return SURFACE_OBSERVATIONS.strap;
    case 'perimeter-beam': return SURFACE_OBSERVATIONS['perimeter-beam'];
    case 'column': return SURFACE_OBSERVATIONS.column;
    case 'floor': return SURFACE_OBSERVATIONS.floor;
    default: return OBJECTS.find((object) => object.id === id)?.label ?? '';
  }
}

export function view(state: AtriumState, context: AtriumViewContext = {}): AtriumView {
  const localFound = new Set([...state.found, ...idsFromFound(context.found ?? [])]);
  const archiveRecords = ARCHIVE_RECORDS.filter((record) => localFound.has(record.id));
  const { controls, overflow } = projectControls(state);
  const drawnLines = state.phase === 'office' || state.phase === 'parked' ? []
    : state.phase === 'exchange' ? [1]
      : state.phase === 'tomorrow' ? [1, 2] : [1, 2, 3];
  const readerFailure = state.panel === 'reader' && state.readerStatus === 'failed' ? READER_FAILURE : null;
  const receipt = state.saveReceipt === 'unattempted' ? null : {
    value: state.saveReceipt,
    text: state.saveReceipt === 'device' ? 'This trace stays on this device.' : 'This trace lasts for this visit.',
  };
  const filingRecord = state.newlyFiled === null ? null : ARCHIVE_RECORDS.find((record) => record.id === state.newlyFiled) ?? null;
  return {
    phase: state.phase,
    stations: STATIONS.map((station) => ({ ...station, selected: station.id === state.station })),
    objects: OBJECTS.filter((object) => object.station === state.station).map((object) => ({
      id: object.id,
      label: object.label,
      selected: object.id === state.object,
      clue: clueFor(state, object.id),
    })),
    selectedObject: state.object,
    controls,
    overflow,
    hint: state.hintText === null ? null : { rung: state.hintRung, text: state.hintText, target: state.hintTarget },
    hintUnderlineTarget: state.hintRung === 2 ? state.hintTarget : null,
    currentSource: sourceFor(state),
    lastQuotation: state.lastQuotation,
    caption: state.caption,
    observation: observationForObject(state),
    highlightedDestination: state.highlightedDestination,
    addressMark: state.highlightedDestination === null ? null : {
      destination: state.highlightedDestination,
      text: DESTINATION_LABEL[state.highlightedDestination],
      border: true,
      underline: true,
    },
    feedback: state.contact,
    contactSerial: state.contactSerial,
    panel: state.panel,
    panelOpener: state.panelOpener,
    reader: state.panel !== 'reader' || state.readerId === null || state.readerStatus === 'closed'
      ? null : { id: state.readerId, status: state.readerStatus, item: state.readerItem },
    readerFailure,
    readerActions: state.panel !== 'reader' || state.readerId === null || state.readerStatus === 'closed' ? [] : [
      ...(state.readerStatus === 'failed'
        ? [state.readerId === 'memo-001' || state.readerId === 'dispatch-ticket'
          ? { objectId: 'room' as const, controlId: 'open-reference-copy' as const, label: 'Retry', action: 'retry-reader' as const, id: state.readerId, request: state.request, visit: state.visit }
          : { objectId: 'room' as const, controlId: `found-${state.readerId}` as ControlId, label: 'Retry', action: 'retry-reader' as const, id: state.readerId, request: state.request, visit: state.visit }]
        : []),
      { objectId: 'room', controlId: 'close', label: 'Close', action: 'control' },
      { objectId: 'room', controlId: 'leave', label: 'Leave', action: 'control' },
    ],
    archive: { records: archiveRecords, emptyText: state.panel === 'archive' && archiveRecords.length === 0 ? 'Found records appear here.' : null },
    receipt,
    archiveReceipt: receipt,
    filingTitle: filingRecord?.title
      ?? (state.circuitTraced ? archiveRecord('operating-diagram-return-circuit').title : null),
    filing: filingRecord === null ? null : {
      id: filingRecord.id,
      title: filingRecord.title,
      text: `Filed in Archive: ${filingRecord.title}.`,
    },
    result: state.circuitTraced ? RESULT : null,
    exit: { label: 'Leave', destination: 'Return to the corridor', margin: 'WAY OUT: CORRIDOR' },
    lineControls: [1, 2, 3].map((leg) => ({
      leg: leg as 1 | 2 | 3,
      controlId: lineControl(leg as 1 | 2 | 3),
      label: VERB_LABELS[lineControl(leg as 1 | 2 | 3)],
      enabled: drawnLines.includes(leg as 1 | 2 | 3),
    })),
    scene: {
      frame: { station: state.station, object: state.object === 'drawing' ? null : state.object },
      selectedObject: state.object,
      square: state.square,
      contact: state.contact,
      contactSerial: state.contactSerial,
      lines: drawnLines as (1 | 2 | 3)[],
      poses: {
        cover: state.phase === 'returned' ? 'open' : 'shut',
        bracket: state.bracketTurned ? 'turned' : 'rest',
        arm: state.armTilted ? 'tilted' : 'rest',
        leather: state.leatherExposed ? 'exposed' : 'folded',
        tag: state.tagLifted ? 'lifted' : 'down',
        spare: state.spareTurned ? 'turned' : 'sewn',
        officeCopy: state.officeCopyOpen ? 'open' : 'closed',
        tomorrowCopy: state.tomorrowCopyOpen ? 'open' : 'closed',
        reveal: state.phase === 'returned' ? {
          drawnBearing: 'A_DrawnBearing',
          realShimEdge: 'A_RealShimEdge',
          repairIndex: 'A_RepairIndex',
        } : null,
      },
      modelAnchors: MODEL_ANCHORS,
    },
    textDrawing: {
      heading: 'GREAT ATRIUM - ROUTING AND SUPPORT SECTION',
      lines: drawnLines as (1 | 2 | 3)[],
      margin: 'WAY OUT: CORRIDOR',
      supports: state.phase === 'returned' ? ['perimeter beam', 'strap', 'column', 'bolted foot'] : [],
    },
    focusTarget: state.focusTarget,
    graphics: state.graphics,
  };
}

/** A fitting touched in the scene: the object it belongs to, and the control or verb that part stands for. */
export interface SceneHit {
  readonly objectId: ObjectId;
  readonly controlId?: VerbId | 'leave';
  readonly square?: SquareRef;
  readonly prefer?: VerbId;
}

function restingView(state: AtriumState): AtriumViewId {
  return atriumViewId(
    { station: state.station, object: state.object === 'drawing' ? null : state.object },
    { leather: state.leatherExposed ? 'exposed' : 'folded', spare: state.spareTurned ? 'turned' : 'sewn' },
  );
}

/**
 * The verb a tap on the selected fitting carries out: the part's own verb when the room allows it,
 * otherwise the fitting's next step. A fitting that has been turned, tilted or lifted moves on to
 * what that exposed.
 */
function primaryVerb(state: AtriumState, prefer: VerbId | undefined): VerbId | null {
  const verbs = availableObjectActions(state);
  if (prefer && verbs.includes(prefer)) return prefer;
  switch (state.object) {
    case 'bracket': return state.bracketTurned ? 'read-support-section' : 'turn-bracket';
    case 'low-arm': return !state.armTilted ? 'tilt-arm' : !state.leatherExposed ? 'rub-leather' : 'read-ledger';
    case 'repair-tag': return !state.tagLifted ? 'lift-repair-tag' : !state.spareTurned ? 'turn-spare' : 'read-repair-note';
    default: return verbs[0] ?? null;
  }
}

function pressFor(state: AtriumState, object: ObjectId, control: VerbId | 'leave'): ModelAction {
  const intent: CapturedPress['intent'] = control === 'trace-again' ? 'restart' : control.startsWith('read-line-') ? 'review' : 'act';
  return { type: 'activate', press: { object, control, intent, visit: state.visit, sheet: state.sheet } };
}

/**
 * What a tap on a fitting in the scene does, as the same actions the rail dispatches. A key, the
 * pencil, a drawn line or the door carries out its control. A fitting seen from another view is
 * travelled to first, and its verbs shown; a fitting already in view carries out its primary verb.
 * A roof square is selected, which draws its support path. A tap never only changes the rail.
 */
export function hotspotActions(state: AtriumState, hit: SceneHit): readonly ModelAction[] {
  if (state.panel === 'objects' || state.panel === 'archive' || state.panel === 'reader') return [];
  if (hit.controlId === 'leave') return [pressFor(state, 'interior-door', 'leave')];
  if (hit.controlId) {
    const act = pressFor(state, 'drawing', hit.controlId);
    const needsDrawing = (hit.controlId === 'trace-return' || hit.controlId === 'trace-again') && state.object !== 'drawing';
    return needsDrawing ? [{ type: 'select-object', id: 'drawing' }, act] : [act];
  }
  if (hit.objectId === 'square') return hit.square ? [{ type: 'select-object', id: 'square', square: hit.square }] : [];
  if (!OBJECTS.some((object) => object.id === hit.objectId)) return [];
  const select: ModelAction = { type: 'select-object', id: hit.objectId };
  const selected = state.object === hit.objectId ? state : step(state, select).state;
  if (restingView(selected) !== restingView(state)) return [select];
  const verb = primaryVerb(selected, hit.prefer);
  if (!verb) return state.object === hit.objectId ? [] : [select];
  const act = pressFor(selected, hit.objectId, verb);
  return state.object === hit.objectId ? [act] : [select, act];
}

export const greatAtriumRuntime: AtriumRuntime = { restore, step, view, snapshot, withWriteResult };

export function capturedPress(state: AtriumState, action: AvailableAction): CapturedPress {
  return {
    object: action.objectId,
    control: action.controlId,
    intent: action.intent,
    visit: state.visit,
    sheet: state.sheet,
  };
}
