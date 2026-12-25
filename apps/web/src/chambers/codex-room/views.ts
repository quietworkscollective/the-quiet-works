import { CODEX_ROOM_RECORDS, HIT_BINDINGS, OBJECTS, STATIONS, type ObjectId, type RecordId, type StationId, type VerbId } from './contract.ts';
import { COPY } from './copy.ts';
import { availableActions, hintTarget, phaseFor, type CodexRoomState } from './model.ts';

export interface CodexRoomView {
  readonly phase: ReturnType<typeof phaseFor>;
  readonly purpose: string;
  readonly stations: readonly { readonly id: StationId; readonly label: string; readonly selected: boolean }[];
  readonly objects: readonly { readonly id: ObjectId; readonly label: string; readonly selected: boolean; readonly verbs: readonly VerbId[] }[];
  readonly controls: readonly { readonly id: string; readonly label: string }[];
  readonly archive: readonly { readonly id: RecordId; readonly title: string }[];
  readonly sheet: null | { readonly kind: 'objects' | 'archive' | 'hint' | 'reader'; readonly title: string; readonly hint: string | null; readonly linkedIds: readonly RecordId[]; readonly reader: readonly ({ readonly id: RecordId; readonly item: unknown; readonly failed: boolean })[] };
  readonly caption: string;
  readonly captionNote: string | null;
  readonly diagram: readonly string[];
  readonly selection: { readonly object: ObjectId; readonly station: StationId; readonly frame: string };
  readonly hitBindings: readonly typeof HIT_BINDINGS[number][];
  readonly receipt: string | null;
  readonly filing: readonly { readonly id: RecordId; readonly title: string }[];
  readonly graphics: { readonly state: CodexRoomState['graphics']; readonly retryLabel: string };
}

const PHASE_PURPOSE = {
  S0: 'Read index', S1: 'Open dispatch register', S2: 'Expose the earliest required amendment',
  S3: 'Compare the corrected copy', S3R: 'Read evidence again', S4: 'Recover the first missing record', S5: 'Archive',
} as const;

function diagram(state: CodexRoomState): readonly string[] {
  const s = state.snapshot;
  return [
    'Index lectern, amendment binder, and copying frame.',
    s.indexRaised ? 'Index board raised.' : 'Index board at rest.',
    !s.registerOpen ? 'Dispatch register shut.' : `Dispatch register open at ${s.leaf ?? 'no leaf'}.`,
    s.duplicateDown ? 'Duplicate lowered over the back leaf.' : 'Duplicate raised.',
    s.guardLifted ? 'Cloth guard lifted.' : 'Cloth guard down.',
  ];
}

export function view(state: CodexRoomState): CodexRoomView {
  const phase = phaseFor(state);
  const currentHint = state.sheet?.kind === 'hint' ? state.sheet : null;
  const rows = currentHint ? COPY.hint[currentHint.row] : null;
  const titleById = new Map(CODEX_ROOM_RECORDS.map(({ id }) => [id, COPY.recordTitle[id as RecordId]]));
  const archive = state.snapshot.found.map((id) => ({ id, title: titleById.get(id) ?? COPY.recordTitle[id] }));
  const selectedVerbs = availableActions(state);
  const objects = OBJECTS.filter((object) => object.station === state.station || object.station === 'all').map(({ id }) => ({
    id,
    label: COPY.object[id],
    selected: id === state.object,
    verbs: id === state.object ? selectedVerbs : [],
  }));
  const firstReaderId = state.sheet?.kind === 'reader' ? state.sheet.ids[0] : undefined;
  const sheet = state.sheet === null ? null : {
    kind: state.sheet.kind,
    title: state.sheet.kind === 'reader' ? (firstReaderId ? titleById.get(firstReaderId) ?? COPY.recordTitle[firstReaderId] : '') : state.sheet.kind === 'hint' ? 'Hint' : state.sheet.kind === 'archive' ? 'Archive' : 'Choose an object.',
    hint: state.sheet.kind === 'hint' ? rows?.[state.sheet.rung - 1] ?? null : null,
    linkedIds: state.sheet.kind === 'reader' ? state.sheet.linkedIds ?? [] : [],
    reader: state.sheet.kind === 'reader' ? state.sheet.ids.map((id, index) => ({ id, item: state.readerItems[index] ?? null, failed: state.failedRecords.includes(id) })) : [],
  };
  const relevantNew = state.filingsConsumed ? [] : state.sheet?.kind === 'archive'
    ? state.newFindings
    : state.sheet?.kind === 'reader' ? state.newFindings.filter((id) => state.sheet?.kind === 'reader' && state.sheet.ids.includes(id)) : [];
  const receipts = relevantNew.length === 0 ? null : state.receipt === 'device' ? COPY.receipt.device : state.receipt === 'visit' ? COPY.receipt.visit : null;
  return {
    phase,
    purpose: PHASE_PURPOSE[phase],
    stations: STATIONS.map(({ id }) => ({ id, label: COPY.station[id], selected: state.station === id })),
    objects,
    controls: [
      { id: 'leave', label: 'Leave' },
      { id: 'objects', label: COPY.utility.objects },
      { id: 'hint', label: COPY.utility.hint },
      { id: 'archive', label: COPY.utility.archive },
      ...selectedVerbs.map((id) => ({ id, label: COPY.verb[id] })),
    ],
    archive,
    sheet,
    caption: state.caption,
    captionNote: state.captionNote,
    diagram: diagram(state),
    selection: { object: state.object, station: state.station, frame: state.frame },
    hitBindings: HIT_BINDINGS.filter(({ station }) => station === 'all' || station === state.station),
    receipt: receipts,
    filing: relevantNew.map((id) => ({ id, title: titleById.get(id) ?? COPY.recordTitle[id] })),
    graphics: { state: state.graphics, retryLabel: COPY.graphics.retry },
  };
}

export function selectHintTarget(state: CodexRoomState): ReturnType<typeof hintTarget> {
  return hintTarget(state);
}
