import { ARCHIVE_RECORDS } from './contract.ts';
import type {
  BenchAction,
  SceneCue,
  BenchControlView,
  BenchEffect,
  BenchObjectView,
  BenchState,
  BenchView,
  Finding,
  ItemId,
  PoseV2,
  OutlineViewId,
  SealedItem,
  ViewContext,
} from './contract.ts';
import { sceneFor, viewFor } from './scene.ts';

export const GUIDE_SHOE_TOKEN = 'annex-codex/v2/service-shoe/0af53d5a3b44ce11';
export const BOAT_UNDERSIDE_TOKEN = 'annex-codex/v2/boat/9347afd026e46ca9';

const LEGACY_TOKENS = {
  shoe: 'annex-codex/v1/service-shoe/traced',
  boat: 'annex-codex/v1/boat/underside-read',
} as const;

export const STATIONS = [
  { id: 'pantograph', label: 'Pantograph' },
  { id: 'specimen-hood', label: 'Specimen hood' },
  { id: 'service-drawer', label: 'Service drawer' },
] as const;

export const OBJECTS = [
  { id: 'tin-a', label: 'Tin A', station: 'pantograph', anchor: 'tin-a', description: 'A closed specimen tin with a rolled rim.' },
  { id: 'tin-b', label: 'Tin B', station: 'pantograph', anchor: 'tin-b', description: 'A closed specimen tin with a rolled rim.' },
  { id: 'lid-handle', label: 'Lid handle', station: 'pantograph', anchor: 'lid-handle', description: 'The pin and handle shared by both lids.' },
  { id: 'wing-nut', label: 'Wing nut', station: 'pantograph', anchor: 'wing-nut', description: 'A fastener held in the clamp.' },
  { id: 'pencil-rest', label: 'Pencil rest', station: 'pantograph', anchor: 'pencil-rest', description: 'The ivory rest that carries the short cable.' },
  { id: 'eraser', label: 'Eraser', station: 'pantograph', anchor: 'eraser', description: 'Felt for either glass pane.' },
  { id: 'ratio-plate', label: 'Ratio plate', station: 'pantograph', anchor: 'ratio-plate', description: 'The fixed-ratio inscription.' },
  { id: 'portrait-plate', label: 'Portrait plate', station: 'pantograph', anchor: 'portrait-plate', description: 'A small plate beside the clamp.' },
  { id: 'hood-plate', label: 'Hood plate', station: 'specimen-hood', anchor: 'hood-plate', description: 'The evidence heading on the hood.' },
  { id: 'inner-rail', label: 'Inner rail', station: 'specimen-hood', anchor: 'inner-rail', description: 'The conclusion shown when the hood is raised.' },
  { id: 'service-drawer', label: 'Service drawer', station: 'service-drawer', anchor: 'service-drawer', description: 'A drawer below the tins.' },
  { id: 'trial-record', label: 'Trial record', station: 'service-drawer', anchor: 'trial-record', description: 'A sheet held under a metal clip.' },
  { id: 'guide-shoe', label: 'Guide shoe', station: 'service-drawer', anchor: 'guide-shoe', description: 'The removable brass part on the arm.' },
  { id: 'wooden-boat', label: 'Wooden boat', station: 'specimen-hood', anchor: 'wooden-boat', description: 'A wooden boat in tin A.' },
  { id: 'bowl-and-cotton', label: 'Bowl and cotton', station: 'specimen-hood', anchor: 'bowl-and-cotton', description: 'A blue bowl packed in cotton in tin B.' },
  { id: 'maker-plate', label: 'Maker plate', station: 'pantograph', anchor: 'maker-plate', description: 'A short mark on the bench apron.' },
  { id: 'workshop-bay', label: 'Workshop bay', station: 'pantograph', anchor: 'workshop-bay', description: 'Lime plaster at the edge of the lamplight.' },
  { id: 'oak-workbench', label: 'Oak workbench', station: 'pantograph', anchor: 'oak-workbench', description: 'The worn work surface.' },
  { id: 'bench-base', label: 'Bench base', station: 'pantograph', anchor: 'bench-base', description: 'The feet beneath the workbench.' },
  { id: 'bench-light', label: 'Bench light', station: 'pantograph', anchor: 'bench-light', description: 'A lamp above the specimen ledge.' },
  { id: 'glass-guide-rail', label: 'Glass guide rail', station: 'pantograph', anchor: 'glass-guide-rail', description: 'A rail bolted behind the ledge.' },
] as const satisfies readonly (BenchObjectView & { readonly station: string; readonly description: string })[];

export type StationId = (typeof STATIONS)[number]['id'];
export type ObjectId = (typeof OBJECTS)[number]['id'];
export type PaneMark = 'clear' | 'a' | 'wing' | 'b' | 'shoe';
export type PanelId = 'objects' | 'archive' | 'overflow' | 'reader' | null;
export type FrameId = 'wide' | 'boat-close' | 'shoe-close' | 'plate-close';

export interface BenchStateInternal extends BenchState {
  readonly selectedObject: ObjectId;
  readonly station: StationId;
  readonly frame: FrameId;
  readonly left: 'clear' | 'a' | 'wing';
  readonly right: 'clear' | 'b';
  readonly service: 'clear' | 'shoe';
  readonly catch: 'held' | 'free';
  readonly panesTogether: boolean;
  readonly lids: 'shut' | 'open';
  readonly revealed: boolean;
  readonly grip: 'engaged' | 'parked';
  readonly shoe: 'arm' | 'socket';
  readonly drawer: 'shut' | 'open';
  readonly boat: 'seated' | 'cradled' | 'turned';
  readonly mast: 'folded' | 'raised';
  readonly cloth: 'tucked' | 'lifted';
  readonly eligible: { readonly shoe: boolean; readonly boat: boolean };
  readonly found: readonly ItemId[];
  readonly trialRead: boolean;
  readonly revealCuePending: boolean;
  readonly cueDismissOnNextInput: boolean;
  readonly caption: string;
  readonly observation: string | null;
  readonly deliberatePriority: ObjectId | null;
  readonly obstruction: { readonly objectId: ObjectId; readonly controlId: string } | null;
  readonly hintRung: 0 | 1 | 2 | 3;
  readonly hintTarget: string | null;
  readonly focusTarget: string | null;
  readonly overflowOpen: boolean;
  readonly panel: PanelId;
  readonly reader: SealedItem | null;
  readonly readerOpener: string | null;
  readonly pending: { readonly id: ItemId; readonly requestId: string; readonly token: string } | null;
  readonly requestSerial: number;
  readonly actionSerial: number;
  /** The last request's answer in the scene. Presentation only: it is never saved or restored. */
  readonly cue: SceneCue | null;
  /** The close view an inspection holds until the visitor leaves it. Presentation only: never saved. */
  readonly inspect: OutlineViewId | null;
}

type MutableBenchState = { -readonly [Key in keyof BenchStateInternal]: BenchStateInternal[Key] };

const RESULT = 'Matching outlines. Different contents.';
const CONTENTS = 'A holds a wooden boat. B holds a blue bowl in cotton.';
const REGISTER = 'Both rims fit the same register marks.';
const RAIL = [
  'Matching outlines establish matching outlines.',
  'Certification filed the rim shape. Its record has no box for the contents.',
] as const;
const TRIAL_RECORD: SealedItem = {
  id: 'trial-record',
  kind: 'memo',
  title: 'Trial record',
  body: [
    'The trial record has one box, marked OUTLINE. Both drawings fit it, down to the rounded corners. A replacement lid could be ordered from either drawing. To check what was packed, the tins had to be opened.',
    'EVIDENCE NOTES: APARTMENT \u2014 TABLE TRANSMITTER',
  ],
};
const MATCHING_RECORD: SealedItem = {
  id: 'matching-outlines',
  kind: 'payoff',
  title: 'Matching outlines, different contents',
  body: [RESULT, CONTENTS, ...RAIL],
};

const LABELS: Readonly<Record<string, string>> = {
  'trace-tin-a': 'Trace tin A',
  'trace-tin-b': 'Trace tin B',
  'trace-wing-nut': 'Trace wing nut',
  'inspect-left-line': 'Inspect line',
  'inspect-right-line': 'Inspect line',
  'inspect-service-line': 'Inspect line',
  'wipe-left': 'Wipe left pane',
  'wipe-right': 'Wipe right pane',
  'inspect-rims': 'Inspect rims',
  'lift-catch': 'Lift catch',
  'open-lids': 'Open lids',
  'close-lids': 'Close lids',
  'compare-outlines': 'Compare outlines',
  'separate-panes': 'Separate panes',
  'park-pencil': 'Park the pencil',
  'resume-tracing': 'Resume tracing',
  'open-drawer': 'Open service drawer',
  'close-drawer': 'Close service drawer',
  'read-trial-record': 'Read trial record',
  'trace-shoe': 'Trace the shoe',
  'return-shoe': 'Return shoe',
  'read-shoe-note': 'Read shoe note',
  'lift-boat': 'Lift boat',
  'replace-boat': 'Replace boat',
  'inspect-underside': 'Inspect underside',
  'raise-mast': 'Raise mast',
  'fold-mast': 'Fold mast',
  'read-boat-note': 'Read boat note',
  'lift-cloth': 'Lift cloth edge',
  'replace-cloth': 'Replace cloth',
  'read-plate': 'Read plate',
  'examine-surface': 'Examine surface',
};

function freshState(): BenchStateInternal {
  return {
    selectedObject: 'tin-a', station: 'pantograph', frame: 'wide',
    left: 'clear', right: 'clear', service: 'clear', catch: 'held', panesTogether: false,
    lids: 'shut', revealed: false, grip: 'engaged', shoe: 'arm', drawer: 'shut',
    boat: 'seated', mast: 'folded', cloth: 'tucked', eligible: { shoe: false, boat: false },
    found: [], trialRead: false, revealCuePending: false, cueDismissOnNextInput: false,
    caption: 'Can the drawings tell these tins apart?', observation: null,
    deliberatePriority: null, obstruction: null, hintRung: 0, hintTarget: null,
    focusTarget: null, overflowOpen: false, panel: null, reader: null, readerOpener: null, pending: null,
    requestSerial: 0, actionSerial: 0, cue: null, inspect: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validState(value: unknown): value is BenchStateInternal {
  if (!isRecord(value)) return false;
  return value['selectedObject'] === 'tin-a' || value['selectedObject'] === 'tin-b'
    || value['selectedObject'] === 'lid-handle' || OBJECTS.some((object) => object.id === value['selectedObject']);
}

function validPoseData(value: unknown): value is Partial<BenchStateInternal> {
  if (!isRecord(value)) return false;
  const required = [
    'selectedObject', 'station', 'frame', 'left', 'right', 'service', 'catch', 'panesTogether',
    'lids', 'revealed', 'grip', 'shoe', 'drawer', 'boat', 'mast', 'cloth', 'eligible',
    'found', 'trialRead', 'revealCuePending', 'cueDismissOnNextInput', 'caption',
    'observation', 'deliberatePriority', 'obstruction', 'actionSerial',
  ];
  if (!required.every((key) => Object.hasOwn(value, key))) return false;
  const eligible = value['eligible'];
  const obstruction = value['obstruction'];
  const found = value['found'];
  const stationIds: readonly string[] = STATIONS.map((station) => station.id);
  const frames: readonly string[] = ['wide', 'boat-close', 'shoe-close', 'plate-close'];
  const objects: readonly string[] = OBJECTS.map((object) => object.id);
  return objects.includes(String(value['selectedObject']))
    && stationIds.includes(String(value['station']))
    && frames.includes(String(value['frame']))
    && ['clear', 'a', 'wing'].includes(String(value['left']))
    && ['clear', 'b'].includes(String(value['right']))
    && ['clear', 'shoe'].includes(String(value['service']))
    && ['held', 'free'].includes(String(value['catch']))
    && typeof value['panesTogether'] === 'boolean'
    && ['shut', 'open'].includes(String(value['lids']))
    && typeof value['revealed'] === 'boolean'
    && ['engaged', 'parked'].includes(String(value['grip']))
    && ['arm', 'socket'].includes(String(value['shoe']))
    && ['shut', 'open'].includes(String(value['drawer']))
    && ['seated', 'cradled', 'turned'].includes(String(value['boat']))
    && ['folded', 'raised'].includes(String(value['mast']))
    && ['tucked', 'lifted'].includes(String(value['cloth']))
    && isRecord(eligible) && typeof eligible['shoe'] === 'boolean' && typeof eligible['boat'] === 'boolean'
    && Array.isArray(found) && found.every((id) => typeof id === 'string' && isItemId(id))
    && typeof value['trialRead'] === 'boolean'
    && typeof value['revealCuePending'] === 'boolean'
    && typeof value['cueDismissOnNextInput'] === 'boolean'
    && typeof value['caption'] === 'string' && value['caption'].length <= 320
    && (value['observation'] === null || typeof value['observation'] === 'string')
    && (value['deliberatePriority'] === null || objects.includes(String(value['deliberatePriority'])))
    && (obstruction === null || (isRecord(obstruction) && objects.includes(String(obstruction['objectId'])) && typeof obstruction['controlId'] === 'string'))
    && Number.isSafeInteger(value['actionSerial']) && Number(value['actionSerial']) >= 0;
}

function isItemId(id: string): id is ItemId {
  return ARCHIVE_RECORDS.some((record) => record.id === id);
}

function readControlFor(id: ItemId): string {
  return id === 'service-shoe-note' ? 'read-shoe-note' : id === 'boat-hinge-note' ? 'read-boat-note' : `open-found-${id}`;
}

function findIds(found: readonly Finding[]): ItemId[] {
  return ARCHIVE_RECORDS.filter((record) => found.some((item) => item.id === record.id)).map((record) => record.id);
}

function cleanFound(ids: readonly unknown[]): ItemId[] {
  return ARCHIVE_RECORDS.filter((record) => ids.includes(record.id)).map((record) => record.id as ItemId);
}

export function initialState(): BenchStateInternal {
  return freshState();
}

export function restore(snapshot: unknown, visit: BenchState | null, found: readonly Finding[]): BenchStateInternal {
  const recognized = findIds(found);
  let restored: BenchStateInternal | null = null;
  let usablePose = false;
  if (isRecord(snapshot) && snapshot['version'] === 2 && isRecord(snapshot['data'])) {
    const data = snapshot['data'];
    if (validPoseData(data)) {
      const candidate = { ...freshState(), ...data };
      if (!validState(candidate)) return freshState();
      restored = {
        ...candidate,
        found: cleanFound(candidate.found),
        reader: null,
        readerOpener: null,
        pending: null,
        panel: null,
        focusTarget: null,
        cue: null,
        inspect: null,
        hintTarget: null,
        hintRung: 0,
        overflowOpen: false,
      };
      usablePose = true;
    }
  }

  if (!usablePose && validState(visit)) {
    restored = {
      ...visit,
      cue: null,
      inspect: null,
      reader: null,
      readerOpener: null,
      pending: null,
      panel: null,
      focusTarget: null,
      found: cleanFound([...visit.found, ...recognized]),
      eligible: {
        shoe: visit.eligible?.shoe === true || recognized.includes('service-shoe-note'),
        boat: visit.eligible?.boat === true || recognized.includes('boat-hinge-note'),
      },
    };
    usablePose = true;
  }

  if (restored === null && isRecord(snapshot)) {
    const rawTokens = Array.isArray(snapshot['discoveryTokens']) ? snapshot['discoveryTokens'] : [];
    const migrated = freshState();
    const legacyRevealed = snapshot['comparisonRevealed'] === true || snapshot['hoodOpen'] === true;
    const legacyEligibility = {
      shoe: rawTokens.includes(LEGACY_TOKENS.shoe) || recognized.includes('service-shoe-note'),
      boat: snapshot['boatUndersideRead'] === true || rawTokens.includes(LEGACY_TOKENS.boat) || recognized.includes('boat-hinge-note'),
    };
    restored = {
      ...migrated,
      found: recognized,
      eligible: legacyEligibility,
      revealed: legacyRevealed || recognized.includes('matching-outlines'),
      lids: legacyRevealed || recognized.includes('matching-outlines') ? 'open' : 'shut',
      catch: legacyRevealed || recognized.includes('matching-outlines') ? 'free' : 'held',
      drawer: snapshot['serviceDrawerOpen'] === true ? 'open' : 'shut',
      grip: snapshot['followerParked'] === true ? 'parked' : 'engaged',
      left: snapshot['lines'] && isRecord(snapshot['lines']) && snapshot['lines']['tinA'] === 'full' ? 'a' : 'clear',
      right: snapshot['lines'] && isRecord(snapshot['lines']) && snapshot['lines']['tinB'] === 'full' ? 'b' : 'clear',
      // Partial strokes and timed-reveal state are deliberately discarded.
      caption: legacyRevealed ? RESULT : migrated.caption,
      revealCuePending: legacyRevealed || recognized.includes('matching-outlines'),
    };
  }

  restored ??= freshState();
  const mergedFound = cleanFound([...restored.found, ...recognized]);
  const completedOnly = !usablePose && mergedFound.includes('matching-outlines') && !restored.revealed;
  return {
    ...restored,
    found: mergedFound,
    eligible: {
      shoe: restored.eligible.shoe || mergedFound.includes('service-shoe-note'),
      boat: restored.eligible.boat || mergedFound.includes('boat-hinge-note'),
    },
    ...(completedOnly ? {
      revealed: true,
      lids: 'open' as const,
      catch: 'free' as const,
      station: 'specimen-hood' as const,
      selectedObject: 'lid-handle' as const,
      revealCuePending: true,
      caption: RESULT,
    } : {}),
  };
}

function addFound(state: BenchStateInternal, id: ItemId): BenchStateInternal {
  return state.found.includes(id) ? state : { ...state, found: cleanFound([...state.found, id]) };
}

function control(objectId: string, controlId: string): BenchControlView {
  const label = LABELS[controlId] ?? controlId;
  return { objectId, controlId, label, verb: label };
}

export function availableControls(state: BenchStateInternal): BenchControlView[] {
  const id = state.selectedObject;
  const controls: string[] = [];
  switch (id) {
    case 'tin-a':
      controls.push('trace-tin-a');
      if (state.lids === 'open') controls.push(state.boat === 'seated' ? 'lift-boat' : 'replace-boat');
      controls.push('inspect-left-line', 'wipe-left', 'inspect-rims');
      break;
    case 'tin-b':
      controls.push('trace-tin-b');
      if (state.lids === 'open') controls.push(state.cloth === 'tucked' ? 'lift-cloth' : 'replace-cloth');
      controls.push('inspect-right-line', 'wipe-right', 'inspect-rims');
      break;
    case 'lid-handle':
      controls.push(state.lids === 'shut' ? 'open-lids' : 'close-lids');
      if (state.catch === 'held') controls.push('lift-catch');
      controls.push(state.panesTogether ? 'separate-panes' : 'compare-outlines', 'inspect-rims');
      break;
    case 'wing-nut': controls.push('trace-wing-nut', 'read-plate'); break;
    case 'pencil-rest': controls.push(state.grip === 'engaged' ? 'park-pencil' : 'resume-tracing'); break;
    case 'eraser': controls.push('wipe-left', 'wipe-right'); break;
    case 'service-drawer':
      if (state.drawer === 'shut') controls.push('open-drawer');
      else controls.push('read-trial-record', 'close-drawer');
      break;
    case 'trial-record': controls.push('read-trial-record', 'close-drawer'); break;
    case 'guide-shoe':
      if (state.drawer === 'shut') controls.push('open-drawer');
      else {
        if (state.grip === 'engaged') controls.push('park-pencil');
        controls.push('trace-shoe');
        if (state.eligible.shoe || state.found.includes('service-shoe-note')) controls.push('read-shoe-note');
        if (state.shoe === 'socket') controls.push('return-shoe');
        controls.push('inspect-service-line');
      }
      break;
    case 'wooden-boat':
      if (state.lids === 'open') {
        controls.push(state.boat === 'seated' ? 'lift-boat' : 'replace-boat');
        if (state.boat !== 'seated') controls.push('inspect-underside');
        controls.push(state.mast === 'folded' ? 'raise-mast' : 'fold-mast');
        if (state.eligible.boat || state.found.includes('boat-hinge-note')) controls.push('read-boat-note');
      }
      break;
    case 'bowl-and-cotton': if (state.lids === 'open') controls.push(state.cloth === 'tucked' ? 'lift-cloth' : 'replace-cloth'); break;
    case 'ratio-plate':
    case 'portrait-plate':
    case 'hood-plate':
    case 'inner-rail':
    case 'maker-plate': controls.push('read-plate'); break;
    case 'workshop-bay':
    case 'oak-workbench':
    case 'bench-base':
    case 'bench-light':
    case 'glass-guide-rail': controls.push('examine-surface'); break;
  }
  const all = controls.map((controlId) => control(id, controlId));
  return all.length >= 5 ? all.slice(0, 3) : all;
}

export function overflowControls(state: BenchStateInternal): BenchControlView[] {
  const all = fullControls(state);
  return all.length >= 5 ? all.slice(3) : [];
}

function fullControls(state: BenchStateInternal): BenchControlView[] {
  const id = state.selectedObject;
  const shown = availableControls(state);
  if (shown.length < 3) return shown;
  // Recreate the full list only when the phone overflow rule applies.
  const controls = allControlIds(state);
  return controls.map((controlId) => control(id, controlId));
}

function allControlIds(state: BenchStateInternal): string[] {
  const id = state.selectedObject;
  if (id === 'tin-a' && state.lids === 'open' && state.boat === 'seated') return ['trace-tin-a', 'lift-boat', 'inspect-left-line', 'wipe-left', 'inspect-rims'];
  if (id === 'tin-a' && state.lids === 'open') return ['trace-tin-a', state.boat === 'seated' ? 'lift-boat' : 'replace-boat', 'inspect-left-line', 'wipe-left', 'inspect-rims'];
  if (id === 'tin-b' && state.lids === 'open') return ['trace-tin-b', state.cloth === 'tucked' ? 'lift-cloth' : 'replace-cloth', 'inspect-right-line', 'wipe-right', 'inspect-rims'];
  if (id === 'guide-shoe' && state.drawer === 'open') {
    return [
      ...(state.grip === 'engaged' ? ['park-pencil'] : []), 'trace-shoe',
      ...(state.eligible.shoe || state.found.includes('service-shoe-note') ? ['read-shoe-note'] : []),
      ...(state.shoe === 'socket' ? ['return-shoe'] : []), 'inspect-service-line',
    ];
  }
  return availableControls(state).map((item) => item.controlId);
}

function currentHintTarget(state: BenchStateInternal): { readonly id: string; readonly label: string; readonly nudge: string; readonly pointer: string } | null {
  const interrupted = state.obstruction;
  if (interrupted) {
    const natural = currentHintTarget({ ...state, obstruction: null });
    if (natural?.id === interrupted.controlId) return natural;
    const label = LABELS[interrupted.controlId] ?? interrupted.controlId;
    return { id: interrupted.controlId, label, nudge: `${label} is the next clear step.`, pointer: `Use ${label.toLowerCase()}.` };
  }
  const priority = state.deliberatePriority;
  const shoeTarget = () => {
    if (state.drawer === 'shut') return { id: 'open-drawer', label: 'Open service drawer', nudge: 'The shoe has a second mounting.', pointer: 'Its socket is inside the service drawer.' };
    if (!state.eligible.shoe && state.grip === 'engaged') return { id: 'park-pencil', label: 'Park the pencil', nudge: 'The grip bears on the shoe.', pointer: 'The ivory rest takes the weight and lifts shut lids.' };
    if (!state.eligible.shoe) return { id: 'trace-shoe', label: 'Trace the shoe', nudge: 'The shoe is free to lift.', pointer: 'The socket and spare tracing pin are side by side.' };
    return { id: 'read-shoe-note', label: 'Read shoe note', nudge: 'A paper edge shows beside the wax.', pointer: 'The note is clipped beside the small glass.' };
  };
  const boatTarget = () => {
    if (state.lids === 'shut' && state.catch === 'held') return { id: 'lift-catch', label: 'Lift catch', nudge: 'The handle is pinned.', pointer: 'Lift the pin above the handle.' };
    if (state.lids === 'shut') return { id: 'open-lids', label: 'Open lids', nudge: 'The handle is free.', pointer: 'Both lids share the handle.' };
    if (state.eligible.boat) return { id: 'read-boat-note', label: 'Read boat note', nudge: 'A note is clipped to the cradle.', pointer: 'Its edge is beside the hinge screws.' };
    if (state.boat === 'seated') return { id: 'lift-boat', label: 'Lift boat', nudge: 'The hull fits the felt.', pointer: 'Tip the hull onto the felt.' };
    return { id: 'inspect-underside', label: 'Inspect underside', nudge: 'The cradle pivots.', pointer: 'Turn the cradle to its stop.' };
  };
  if (priority === 'guide-shoe') return shoeTarget();
  if (priority === 'wooden-boat') return boatTarget();
  if (priority === 'pencil-rest' && state.grip === 'engaged') return { id: 'park-pencil', label: 'Park the pencil', nudge: 'The rest carries a cable.', pointer: 'Set the grip on the ivory saddle.' };
  if (priority === 'lid-handle' && state.catch === 'held') return { id: 'lift-catch', label: 'Lift catch', nudge: 'The handle is pinned.', pointer: 'Lift the brass catch just above it.' };
  if (priority === 'service-drawer' && !state.trialRead) {
    return state.drawer === 'shut'
      ? { id: 'open-drawer', label: 'Open service drawer', nudge: 'There is a pull below the ledge.', pointer: 'Pull the drawer towards you.' }
      : { id: 'read-trial-record', label: 'Read trial record', nudge: 'There is one sheet on the left.', pointer: 'The metal clip holds the trial record.' };
  }
  if (!state.revealed) {
    if (state.catch === 'held') {
      if (state.left !== 'a') return { id: 'trace-tin-a', label: 'Trace tin A', nudge: 'One ivory tab stands up.', pointer: 'A feeds the left pane.' };
      return { id: 'trace-tin-b', label: 'Trace tin B', nudge: 'The other tab has risen.', pointer: 'B feeds the right pane.' };
    }
    return { id: 'open-lids', label: 'Open lids', nudge: 'The pin is clear.', pointer: 'Pull the handle between the tins.' };
  }
  if (!state.trialRead) {
    return state.drawer === 'shut'
      ? { id: 'open-drawer', label: 'Open service drawer', nudge: 'The service drawer has a raised tab.', pointer: 'Pull the brass handle below the tins.' }
      : { id: 'read-trial-record', label: 'Read trial record', nudge: 'The service drawer holds the trial record.', pointer: 'Lift the sheet under the metal clip.' };
  }
  if (!state.found.includes('service-shoe-note')) return shoeTarget();
  if (!state.found.includes('boat-hinge-note')) return boatTarget();
  return { id: 'leave', label: 'Leave', nudge: 'The bench can be left as it is.', pointer: 'The exit stays at the top.' };
}

function setCaption(state: BenchStateInternal, caption: string, effects: BenchEffect[] = []): { state: BenchStateInternal; effects: BenchEffect[] } {
  const result = { ...state, caption, actionSerial: state.actionSerial + 1 };
  const oldHint = state.hintTarget;
  const newHint = currentHintTarget(result)?.id ?? null;
  if (oldHint !== newHint) {
    result.hintTarget = newHint;
    result.hintRung = 0;
  }
  return { state: result, effects: [...effects, { type: 'caption', text: caption }] };
}

function clearCue(state: BenchStateInternal): BenchStateInternal {
  if (!state.cueDismissOnNextInput) return state;
  return { ...state, revealCuePending: false, cueDismissOnNextInput: false };
}

function firstOpen(state: BenchStateInternal): { state: BenchStateInternal; effects: BenchEffect[] } {
  const effects: BenchEffect[] = [];
  const found = state.found.includes('matching-outlines');
  if (!state.revealed && !found) {
    effects.push({ type: 'record', finding: { id: 'matching-outlines', kind: 'payoff', title: 'Matching outlines, different contents' } });
  }
  const next = {
    ...state,
    lids: 'open' as const,
    catch: 'free' as const,
    revealed: true,
    station: 'specimen-hood' as const,
    frame: 'wide' as const,
    selectedObject: state.drawer === 'open' && state.selectedObject === 'guide-shoe' ? 'guide-shoe' as const : 'lid-handle' as const,
    deliberatePriority: null,
    revealCuePending: true,
    cueDismissOnNextInput: state.trialRead,
  };
  return { state: addFound(next, 'matching-outlines'), effects };
}

function objectCaptionPrefix(state: BenchStateInternal, target: BenchStateInternal): string[] {
  const prefix: string[] = [];
  if (state.shoe === 'socket' && target.shoe === 'arm') prefix.push('Shoe back on the arm.');
  if (state.grip === 'parked' && target.grip === 'engaged') prefix.push('Pencil back on track.');
  if (state.left === 'a' && target.left === 'wing') prefix.push('Tin A wiped.');
  if (state.left === 'wing' && target.left === 'a') prefix.push('Wing nut wiped.');
  return prefix;
}

function refusal(state: BenchStateInternal, objectId: ObjectId, controlId: string, caption: string, recoveryControl: string): { state: BenchStateInternal; effects: BenchEffect[] } {
  const overflowOpen = allControlIds({ ...state, selectedObject: objectId }).includes(recoveryControl)
    && overflowControls({ ...state, selectedObject: objectId }).some((item) => item.controlId === recoveryControl);
  const next = {
    ...state,
    selectedObject: objectId,
    obstruction: { objectId, controlId: recoveryControl },
    focusTarget: recoveryControl,
    overflowOpen,
    panel: overflowOpen ? 'overflow' as const : null,
    // The fitting that was asked for rattles; the rail names what frees it.
    cue: { kind: 'nudge' as const, target: controlId, serial: state.actionSerial + 1 },
  };
  return setCaption(next, caption, [{ type: 'focus', controlId: recoveryControl }]);
}

function verificationRequest(state: BenchStateInternal, id: ItemId, token: string, caption: string): { state: BenchStateInternal; effects: BenchEffect[] } {
  if (state.pending?.id === id) return setCaption(state, state.caption);
  const requestId = `annex-${state.actionSerial + 1}-${state.requestSerial + 1}`;
  const next = {
    ...state,
    pending: { id, requestId, token },
    requestSerial: state.requestSerial + 1,
    panel: 'reader' as const,
    reader: null,
    readerOpener: id === 'service-shoe-note' ? 'read-shoe-note' : 'read-boat-note',
    focusTarget: 'reader-status',
  };
  return setCaption(next, caption, [{ type: 'verify', id, token, requestId }, { type: 'focus', controlId: 'reader-status' }]);
}

function activate(state: BenchStateInternal, objectId: ObjectId, controlId: string): { state: BenchStateInternal; effects: BenchEffect[] } {
  const current: BenchStateInternal = { ...clearCue(state), obstruction: null, panel: null, overflowOpen: false, inspect: null };
  const effects: BenchEffect[] = [];
  let caption = '';
  let target: MutableBenchState = { ...current };
  let prefixesHandledByCaption = false;
  let repeated = false;
  const repeat = (value: string) => { caption = value; repeated = true; };

  switch (controlId) {
    case 'trace-tin-a': {
      if (current.shoe === 'socket') target.shoe = 'arm';
      if (current.grip === 'parked') target.grip = 'engaged';
      if (current.left === 'a') repeat('Tin A traced again. Line replaced.');
      target.left = 'a';
      target.panesTogether = false;
      target.selectedObject = 'tin-b';
      target.station = 'pantograph';
      target.frame = 'wide';
      if (!caption) caption = 'Tin A traced on the left.';
      break;
    }
    case 'trace-tin-b': {
      if (current.catch === 'held' && current.left !== 'a') return refusal(current, 'tin-a', controlId, 'Trace tin A first.', 'trace-tin-a');
      if (current.shoe === 'socket') target.shoe = 'arm';
      if (current.grip === 'parked') target.grip = 'engaged';
      if (current.right === 'b') repeat('Tin B traced again. Line replaced.');
      target.right = 'b';
      target.panesTogether = false;
      target.selectedObject = 'lid-handle';
      target.station = 'pantograph';
      target.frame = 'wide';
      if (current.catch === 'held') {
        target.catch = 'free';
        caption = 'Tin B traced on the right. Lid handle unlocked. Open lids.';
      } else if (!caption) caption = 'Tin B traced on the right.';
      break;
    }
    case 'trace-wing-nut':
      if (current.shoe === 'socket') target.shoe = 'arm';
      if (current.grip === 'parked') target.grip = 'engaged';
      if (current.left === 'wing') repeat('Wing nut traced again.');
      target.left = 'wing';
      target.panesTogether = false;
      target.selectedObject = 'wing-nut';
      if (!caption) caption = 'Wing nut traced at eight times its size.';
      break;
    case 'lift-catch':
      if (current.catch === 'free') repeat('Lid handle already unlocked.');
      else { target.catch = 'free'; target.selectedObject = 'lid-handle'; caption = 'Lid handle unlocked. Open lids.'; }
      break;
    case 'open-lids':
      if (current.lids === 'open') repeat('Both lids already open.');
      else if (current.catch === 'held') return refusal(current, 'lid-handle', controlId, 'Handle caught. Lift catch.', 'lift-catch');
      else {
        const opened = firstOpen(current);
        target = opened.state;
        effects.push(...opened.effects);
        caption = RESULT;
      }
      break;
    case 'close-lids':
      if (current.lids === 'shut') repeat('Both lids already shut.');
      else if (current.boat !== 'seated') return refusal(current, 'wooden-boat', controlId, 'Replace boat first.', 'replace-boat');
      else if (current.mast !== 'folded') return refusal(current, 'wooden-boat', controlId, 'Fold mast first.', 'fold-mast');
      else if (current.cloth !== 'tucked') return refusal(current, 'bowl-and-cotton', controlId, 'Replace cloth first.', 'replace-cloth');
      else { target.lids = 'shut'; target.station = 'specimen-hood'; target.frame = 'wide'; caption = 'Both lids shut.'; }
      break;
    case 'compare-outlines':
      if (current.left !== 'a') return refusal(current, 'tin-a', controlId, 'Trace tin A first.', 'trace-tin-a');
      if (current.right !== 'b') return refusal(current, 'tin-b', controlId, 'Trace tin B first.', 'trace-tin-b');
      if (current.panesTogether) repeat('The lines already coincide.');
      else { target.panesTogether = true; caption = 'The lines fit exactly.'; }
      break;
    case 'separate-panes':
      if (!current.panesTogether) repeat('The panes are already apart.');
      else { target.panesTogether = false; caption = 'One line on each pane.'; }
      break;
    case 'inspect-rims':
      if (current.lids === 'shut') caption = 'The guide touches only the rolled rim.';
      else caption = 'The guide touches only the rolled rim.';
      target.observation = 'rims';
      break;
    case 'inspect-left-line':
      target.observation = 'left';
      caption = current.left === 'clear' ? 'Left glass clear.' : current.left === 'a' ? 'Tin A in wax.' : 'Two wings in wax.';
      break;
    case 'inspect-right-line':
      target.observation = 'right';
      caption = current.right === 'clear' ? 'Right glass clear.' : 'Tin B in wax.';
      break;
    case 'inspect-service-line':
      target.observation = 'service';
      caption = current.service === 'clear' ? 'Drawer glass clear.' : 'Guide shoe in wax.';
      break;
    case 'wipe-left':
      if (current.left === 'clear') repeat('Left glass already clear.');
      else {
        caption = current.left === 'a' ? 'Tin A glass clear.' : 'Left glass clear.';
        target.left = 'clear'; target.panesTogether = false; target.observation = null;
      }
      break;
    case 'wipe-right':
      if (current.right === 'clear') repeat('Right glass already clear.');
      else { target.right = 'clear'; target.panesTogether = false; target.observation = null; caption = 'Tin B glass clear.'; }
      break;
    case 'park-pencil':
      if (current.grip === 'parked') repeat('Pencil already parked.');
      else {
        target.grip = 'parked'; target.catch = 'free';
        if (current.lids === 'shut') {
          const opened = firstOpen({ ...current, grip: 'parked', catch: 'free' });
          target = { ...opened.state, grip: 'parked' };
          effects.push(...opened.effects);
          caption = 'Pencil parked. Both lids open.';
        } else caption = 'Pencil parked.';
      }
      break;
    case 'resume-tracing':
      if (current.grip === 'engaged') repeat('Pencil already on track.');
      else {
        target.grip = 'engaged';
        if (current.shoe === 'socket') target.shoe = 'arm';
        prefixesHandledByCaption = true;
      }
      break;
    case 'open-drawer':
      if (current.drawer === 'open') repeat('Service drawer already open.');
      else { target.drawer = 'open'; target.selectedObject = 'trial-record'; target.station = 'service-drawer'; target.frame = 'wide'; caption = 'Trial record under the metal clip.'; }
      break;
    case 'close-drawer':
      if (current.drawer === 'shut') repeat('Service drawer already shut.');
      else {
        if (current.shoe === 'socket') target.shoe = 'arm';
        target.drawer = 'shut'; target.selectedObject = 'service-drawer'; target.frame = 'wide';
        caption = 'Service drawer shut.';
      }
      break;
    case 'read-trial-record':
      if (current.drawer === 'shut') return refusal(current, 'service-drawer', controlId, 'Open service drawer first.', 'open-drawer');
      target.trialRead = true; target.reader = TRIAL_RECORD; target.readerOpener = 'read-trial-record'; target.panel = 'reader'; target.selectedObject = 'trial-record';
      target.focusTarget = 'reader-close'; target.cueDismissOnNextInput = current.revealed;
      target = addFound(target, 'trial-record');
      if (!current.found.includes('trial-record')) effects.push({ type: 'record', finding: { id: 'trial-record', kind: 'memo', title: 'Trial record' } });
      caption = 'Trial record open. Only the outlines are on file.';
      break;
    case 'trace-shoe':
      if (current.drawer === 'shut') return refusal(current, 'service-drawer', controlId, 'Open service drawer first.', 'open-drawer');
      if (current.grip === 'engaged') return refusal(current, 'pencil-rest', controlId, 'Park the pencil first.', 'park-pencil');
      if (current.shoe === 'socket') repeat('Shoe traced again.');
      else {
        target.shoe = 'socket'; target.service = 'shoe'; target.eligible = { ...target.eligible, shoe: true };
        target.selectedObject = 'guide-shoe'; target.station = 'service-drawer'; target.frame = 'shoe-close';
        caption = 'Shoe in socket. Spare pin traced it.';
      }
      break;
    case 'return-shoe':
      if (current.shoe === 'arm') repeat('Shoe already on the arm.');
      else { target.shoe = 'arm'; caption = 'Shoe back on the arm.'; prefixesHandledByCaption = true; }
      break;
    case 'read-shoe-note':
      if (current.drawer === 'shut') return refusal(current, 'service-drawer', controlId, 'Open service drawer first.', 'open-drawer');
      if (!current.eligible.shoe && !current.found.includes('service-shoe-note')) {
        if (current.grip === 'engaged') return refusal(current, 'pencil-rest', controlId, 'Park the pencil first.', 'park-pencil');
        return refusal(current, 'guide-shoe', controlId, 'Trace the shoe first.', 'trace-shoe');
      }
      if (current.pending?.id === 'service-shoe-note') return setCaption(current, 'Opening shoe note.');
      return verificationRequest(current, 'service-shoe-note', GUIDE_SHOE_TOKEN, 'Opening shoe note.');
    case 'lift-boat':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (current.boat !== 'seated') repeat('Boat already in the cradle.');
      else { target.boat = 'cradled'; target.selectedObject = 'wooden-boat'; target.frame = 'boat-close'; caption = 'Boat in the cradle.'; }
      break;
    case 'replace-boat':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (current.boat === 'seated') repeat('Boat already in tin A.');
      else { target.boat = 'seated'; target.selectedObject = 'wooden-boat'; target.frame = 'wide'; caption = 'Boat back in tin A.'; }
      break;
    case 'inspect-underside':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (current.boat === 'seated') return refusal(current, 'wooden-boat', controlId, 'Lift boat first.', 'lift-boat');
      target.boat = 'turned'; target.eligible = { ...target.eligible, boat: true }; target.selectedObject = 'wooden-boat'; target.frame = 'boat-close';
      caption = 'Two screws hold the hinge. A note is clipped to the cradle.';
      break;
    case 'read-boat-note':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (!current.eligible.boat && !current.found.includes('boat-hinge-note')) {
        if (current.boat === 'seated') return refusal(current, 'wooden-boat', controlId, 'Lift boat first.', 'lift-boat');
        return refusal(current, 'wooden-boat', controlId, 'Inspect underside first.', 'inspect-underside');
      }
      if (current.pending?.id === 'boat-hinge-note') return setCaption(current, 'Opening boat note.');
      return verificationRequest(current, 'boat-hinge-note', BOAT_UNDERSIDE_TOKEN, 'Opening boat note.');
    case 'raise-mast':
    case 'fold-mast':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (controlId === 'raise-mast' && current.mast === 'raised') repeat('Mast already upright.');
      else if (controlId === 'fold-mast' && current.mast === 'folded') repeat('Mast already folded.');
      else { target.mast = controlId === 'raise-mast' ? 'raised' : 'folded'; caption = target.mast === 'raised' ? 'Boat mast upright.' : 'Boat mast folded.'; }
      break;
    case 'lift-cloth':
    case 'replace-cloth':
      if (current.lids === 'shut') return refusal(current, 'lid-handle', controlId, current.catch === 'held' ? 'Handle caught. Lift catch.' : 'Open lids first.', current.catch === 'held' ? 'lift-catch' : 'open-lids');
      if (controlId === 'lift-cloth' && current.cloth === 'lifted') repeat('Cloth already lifted.');
      else if (controlId === 'replace-cloth' && current.cloth === 'tucked') repeat('Cloth already tucked.');
      else { target.cloth = controlId === 'lift-cloth' ? 'lifted' : 'tucked'; caption = target.cloth === 'lifted' ? 'Cotton cushions the bowl.' : 'Cotton tucked around the bowl.'; }
      break;
    case 'read-plate':
      target.observation = objectId;
      if (objectId === 'ratio-plate') caption = 'PANTOGRAPH / FIXED RATIO';
      else if (objectId === 'portrait-plate') caption = 'PORTRAIT OF A FASTENER\nPLEASE DO NOT FLATTER THE SPECIMEN.';
      else if (objectId === 'hood-plate') caption = 'EVIDENCE NOTES: OUTLINE ROOM \u2014 CERTIFICATION PROFILE SPECIMENS';
      else if (objectId === 'inner-rail') caption = RAIL.join('\n');
      else if (objectId === 'wing-nut') caption = 'PORTRAIT OF A FASTENER\nPLEASE DO NOT FLATTER THE SPECIMEN.';
      else caption = 'Machine-made · Codex / OpenAI.';
      break;
    case 'examine-surface':
      target.observation = objectId;
      caption = objectId === 'workshop-bay' ? 'Lime plaster shows at the edge of the lamplight.'
        : objectId === 'oak-workbench' ? 'The oak is worn smooth below the grip.'
          : objectId === 'bench-base' ? 'The bench feet bear on the floor.'
            : objectId === 'bench-light' ? 'The lamp lights the specimen ledge.'
              : 'The glass runs in a rail bolted to the ledge.';
      break;
    default:
      return setCaption(current, 'That control is not available.');
  }

  const addedPrefixes = objectCaptionPrefix(current, target);
  if (prefixesHandledByCaption) caption = addedPrefixes.join(' ');
  else if (addedPrefixes.length > 0) caption = [...addedPrefixes, caption].filter(Boolean).join(' ');
  target.actionSerial = current.actionSerial;
  target.focusTarget = target.panel === 'reader' ? 'reader-close'
    : availableControls(target).some((item) => item.controlId === controlId) ? controlId
      : overflowControls(target).some((item) => item.controlId === controlId) ? 'more-actions' : target.selectedObject;
  target.obstruction = null;
  target.cue = cueFor(current, controlId, repeated);
  target.inspect = inspectionFor(objectId, controlId);
  const committed = setCaption(target, caption, effects);
  const focus = { type: 'focus', controlId } as const;
  committed.effects.push(focus);
  return committed;
}

const INSPECT_BY_CONTROL: Readonly<Record<string, OutlineViewId>> = {
  'inspect-left-line': 'pane-left', 'inspect-right-line': 'pane-right', 'inspect-rims': 'rims', 'inspect-service-line': 'shoe',
};
const INSPECT_BY_OBJECT: Readonly<Record<string, OutlineViewId>> = {
  'ratio-plate': 'plate-ratio', 'portrait-plate': 'plate-portrait', 'hood-plate': 'plate-hood', 'inner-rail': 'plate-rail',
  'maker-plate': 'plate-maker', 'wing-nut': 'wing-nut', 'workshop-bay': 'wall', 'oak-workbench': 'bench-top',
  'bench-base': 'bench-base', 'bench-light': 'lamp', 'glass-guide-rail': 'glass-rail',
};

/** The close view an inspecting verb takes the camera to. It is held until the visitor leaves it. */
function inspectionFor(objectId: ObjectId, controlId: string): OutlineViewId | null {
  return INSPECT_BY_CONTROL[controlId]
    ?? (controlId === 'read-plate' || controlId === 'examine-surface' ? INSPECT_BY_OBJECT[objectId] ?? null : null);
}

/** What a repeated request shows in the room: a trace is drawn again, anything else rattles. */
function cueFor(state: BenchStateInternal, controlId: string, repeated: boolean): SceneCue | null {
  if (!repeated) return null;
  const serial = state.actionSerial + 1;
  return controlId.startsWith('trace-') ? { kind: 'replay', target: controlId, serial } : { kind: 'nudge', target: controlId, serial };
}

const PLATES: readonly string[] = ['ratio-plate', 'portrait-plate', 'hood-plate', 'inner-rail', 'maker-plate'];

/** The verb a tap on a fitting carries out. Fittings with no verb of their own are not listed. */
function primaryControl(state: BenchStateInternal, id: string): { readonly objectId: ObjectId; readonly controlId: string } | null {
  switch (id) {
    case 'tin-a': return { objectId: 'tin-a', controlId: state.left !== 'a' ? 'trace-tin-a' : 'inspect-rims' };
    case 'tin-b': return { objectId: 'tin-b', controlId: state.right !== 'b' ? 'trace-tin-b' : 'inspect-rims' };
    case 'pane-left': return { objectId: 'tin-a', controlId: 'inspect-left-line' };
    case 'pane-right': return { objectId: 'tin-b', controlId: 'inspect-right-line' };
    case 'lid-handle': return { objectId: 'lid-handle', controlId: state.lids === 'open' ? 'close-lids' : state.catch === 'held' ? 'lift-catch' : 'open-lids' };
    case 'wing-nut': return { objectId: 'wing-nut', controlId: 'trace-wing-nut' };
    case 'pencil-rest': return { objectId: 'pencil-rest', controlId: state.grip === 'engaged' ? 'park-pencil' : 'resume-tracing' };
    case 'eraser': return { objectId: 'eraser', controlId: state.left === 'clear' && state.right !== 'clear' ? 'wipe-right' : 'wipe-left' };
    case 'service-drawer': return { objectId: 'service-drawer', controlId: state.drawer === 'shut' ? 'open-drawer' : 'close-drawer' };
    case 'trial-record': return { objectId: 'trial-record', controlId: 'read-trial-record' };
    case 'guide-shoe': return { objectId: 'guide-shoe', controlId: state.drawer === 'shut' ? 'open-drawer' : state.shoe === 'socket' ? 'return-shoe' : 'trace-shoe' };
    case 'wooden-boat': return { objectId: 'wooden-boat', controlId: state.boat === 'seated' ? 'lift-boat' : state.boat === 'cradled' ? 'inspect-underside' : 'replace-boat' };
    case 'boat-mast': return { objectId: 'wooden-boat', controlId: state.mast === 'folded' ? 'raise-mast' : 'fold-mast' };
    case 'bowl-and-cotton': return { objectId: 'bowl-and-cotton', controlId: state.cloth === 'tucked' ? 'lift-cloth' : 'replace-cloth' };
    default: return PLATES.includes(id) ? { objectId: id as ObjectId, controlId: 'read-plate' } : null;
  }
}

/** The fittings that answer a tap in the scene now. Walls, the bench and the lamp are only looked at. */
export function sceneHotspots(state: BenchStateInternal): string[] {
  const open = state.lids === 'open';
  return [
    'tin-a', 'tin-b', 'pane-left', 'pane-right', 'lid-handle', 'wing-nut', 'pencil-rest', 'eraser', 'service-drawer',
    ...(state.drawer === 'open' ? ['trial-record', 'guide-shoe'] : []),
    ...(open ? ['wooden-boat', 'boat-mast', 'bowl-and-cotton', 'inner-rail'] : []),
    'ratio-plate', 'portrait-plate', 'hood-plate', 'maker-plate',
  ];
}

/**
 * What a tap on a fitting in the scene does, as the same actions the rail dispatches. A fitting at
 * another station is travelled to first, and its verbs shown; a fitting already in view carries out
 * its primary verb. A tap never only changes the rail.
 */
export function hotspotActions(stateInput: BenchState, id: string): BenchAction[] {
  const state = stateInput as BenchStateInternal;
  if (!sceneHotspots(state).includes(id)) return [];
  const primary = primaryControl(state, id);
  if (!primary) return [];
  const select: BenchAction = { type: 'selectObject', id: primary.objectId };
  const act: BenchAction = { type: 'activate', objectId: primary.objectId, controlId: primary.controlId };
  if (PLATES.includes(id)) return [select, act];
  const selected = step(state, select).state;
  const travels = viewFor(selected) !== viewFor(state);
  if (travels) return [select];
  return state.selectedObject === primary.objectId ? [act] : [select, act];
}

function objectDescription(object: (typeof OBJECTS)[number], state: BenchStateInternal): string {
  if (object.id === 'tin-a') return state.lids === 'open' ? 'Tin A holds a wooden boat.' : 'A closed specimen tin with a rolled rim.';
  if (object.id === 'tin-b') return state.lids === 'open' ? 'Tin B holds a blue bowl in cotton.' : 'A closed specimen tin with a rolled rim.';
  return object.description;
}

function exposedObjects(state: BenchStateInternal): BenchObjectView[] {
  return OBJECTS.filter((object) => {
    if (object.station !== state.station) return false;
    if (object.id === 'trial-record') return state.drawer === 'open';
    if (object.id === 'wooden-boat' || object.id === 'bowl-and-cotton') return state.lids === 'open';
    if (object.id === 'inner-rail') return state.lids === 'open';
    return true;
  }).map((object) => ({ id: object.id, label: object.label, anchor: object.anchor, description: objectDescription(object, state) }));
}

export function objectCatalog(state: BenchStateInternal): { readonly id: StationId; readonly label: string; readonly objects: BenchObjectView[] }[] {
  return STATIONS.map((station) => ({
    id: station.id,
    label: station.label,
    objects: OBJECTS.filter((object) => {
      if (object.station !== station.id) return false;
      if (object.id === 'trial-record') return state.drawer === 'open';
      if (object.id === 'wooden-boat' || object.id === 'bowl-and-cotton') return state.lids === 'open';
      if (object.id === 'inner-rail') return state.lids === 'open';
      return true;
    }).map((object) => ({ id: object.id, label: object.label, anchor: object.anchor, description: objectDescription(object, state) })),
  }));
}

export function view(stateInput: BenchState, context: ViewContext): BenchView {
  const state = stateInput as BenchStateInternal;
  const target = currentHintTarget(state);
  let hint: string | null = null;
  if (target && state.hintRung > 0) {
    hint = state.hintRung === 1 ? target.nudge : state.hintRung === 2 ? target.pointer : `Press ${target.label}.`;
  }
  const found = cleanFound([...state.found, ...findIds(context.found)]);
  const foundTitles = ARCHIVE_RECORDS.filter((record) => found.includes(record.id as ItemId)).map((record) => {
    const actual = context.found.find((finding) => finding.id === record.id);
    return { id: record.id, kind: record.kind, title: actual?.title ?? record.title };
  });
  const drawerCue = state.revealed && (!state.trialRead || state.revealCuePending) ? 'Trial record in the service drawer.' : null;
  const controls = availableControls(state);
  return {
    stations: STATIONS.map(({ id, label }) => ({ id, label })),
    objects: exposedObjects(state),
    fixedSelectors: ['tin-a', 'tin-b', 'lid-handle'],
    controls,
    overflow: overflowControls(state),
    focusTarget: state.focusTarget,
    caption: state.caption,
    result: state.revealed ? [RESULT, CONTENTS, ...(state.left !== 'a' || state.right !== 'b' ? [REGISTER] : [])].join('\n') : null,
    rail: state.revealed && state.lids === 'open' ? RAIL.join('\n') : null,
    drawerCue,
    hint,
    reader: state.reader,
    foundTitles,
    acknowledgement: null,
    scene: sceneFor(state),
  };
}

function snapshotData(state: BenchStateInternal): Record<string, unknown> {
  return {
    selectedObject: state.selectedObject, station: state.station, frame: state.frame,
    left: state.left, right: state.right, service: state.service, catch: state.catch,
    panesTogether: state.panesTogether, lids: state.lids, revealed: state.revealed,
    grip: state.grip, shoe: state.shoe, drawer: state.drawer, boat: state.boat,
    mast: state.mast, cloth: state.cloth, eligible: state.eligible, found: state.found,
    trialRead: state.trialRead, revealCuePending: state.revealCuePending,
    cueDismissOnNextInput: state.cueDismissOnNextInput, caption: state.caption,
    observation: state.observation, deliberatePriority: state.deliberatePriority,
    obstruction: state.obstruction, actionSerial: state.actionSerial,
  };
}

export function snapshot(stateInput: BenchState): PoseV2 {
  return { version: 2, data: snapshotData(stateInput as BenchStateInternal) as PoseV2['data'] };
}

function archiveRead(state: BenchStateInternal, id: ItemId): { state: BenchStateInternal; effects: BenchEffect[] } {
  if (id === 'matching-outlines') {
    return setCaption({ ...state, reader: MATCHING_RECORD, readerOpener: 'open-found-matching-outlines', panel: 'reader', focusTarget: 'reader-close' }, 'Matching outlines. Different contents.', [{ type: 'focus', controlId: 'reader-close' }]);
  }
  if (id === 'trial-record') {
    return setCaption({ ...state, reader: TRIAL_RECORD, readerOpener: 'open-found-trial-record', panel: 'reader', focusTarget: 'reader-close', trialRead: true }, 'Trial record open. Only the outlines are on file.', [{ type: 'focus', controlId: 'reader-close' }]);
  }
  const token = id === 'service-shoe-note' ? GUIDE_SHOE_TOKEN : BOAT_UNDERSIDE_TOKEN;
  const eligible = {
    shoe: state.eligible.shoe || id === 'service-shoe-note',
    boat: state.eligible.boat || id === 'boat-hinge-note',
  };
  const started = verificationRequest({ ...state, eligible }, id, token, id === 'service-shoe-note' ? 'Opening shoe note.' : 'Opening boat note.');
  return { ...started, state: { ...started.state, readerOpener: `open-found-${id}` } };
}

export function step(stateInput: BenchState, action: BenchAction): { state: BenchStateInternal; effects: readonly BenchEffect[] } {
  const state = stateInput as BenchStateInternal;
  if (action.type === 'verificationFinished') {
    if (!state.pending || state.pending.requestId !== action.requestId) return { state, effects: [] };
    const pending = state.pending;
    if (action.result === null || action.result.id !== pending.id) {
      const readControl = readControlFor(pending.id);
      const next = { ...state, pending: null, reader: null, readerOpener: null, panel: null, focusTarget: readControl };
      const done = setCaption(next, 'Note stayed shut. Try again.', [{ type: 'focus', controlId: readControl }]);
      return { state: done.state, effects: done.effects };
    }
    const newlyFound = !state.found.includes(pending.id);
    const next = { ...state, pending: null, reader: action.result, panel: 'reader' as const, focusTarget: 'reader-close' };
    const found = addFound(next, pending.id);
    const effects: BenchEffect[] = [{ type: 'focus', controlId: 'reader-close' }];
    if (newlyFound) effects.push({ type: 'record', finding: { id: pending.id, kind: 'secret', ...(action.result.title ? { title: action.result.title } : {}) } });
    const done = setCaption(found, action.result.title ?? 'Note opened.', effects);
    return { state: done.state, effects: done.effects };
  }

  if (action.type === 'presentationLost') {
    const done = setCaption({ ...clearCue(state), reader: state.reader, panel: state.panel }, 'Text view open.');
    return { state: done.state, effects: done.effects };
  }
  if (action.type === 'retry3d') {
    const done = setCaption(state, 'Opening bench view.');
    return { state: done.state, effects: done.effects };
  }
  if (action.type === 'selectStation') {
    const station = STATIONS.find((item) => item.id === action.id);
    if (!station) return { state, effects: [] };
    const selected = station.id === 'pantograph'
      ? state.left !== 'a' ? 'tin-a' : state.right !== 'b' ? 'tin-b' : 'tin-a'
      : station.id === 'specimen-hood' ? 'lid-handle' : state.drawer === 'open' ? 'trial-record' : 'service-drawer';
    const next = { ...clearCue(state), inspect: null, station: station.id, frame: 'wide' as const, selectedObject: selected as ObjectId, deliberatePriority: null, obstruction: null, panel: null, overflowOpen: false };
    const done = setCaption(next, station.label);
    return { state: done.state, effects: done.effects };
  }
  if (action.type === 'selectObject') {
    const object = OBJECTS.find((item) => item.id === action.id);
    if (!object) return { state, effects: [] };
    const frame: FrameId = object.id === 'wooden-boat' ? 'boat-close' : object.id === 'guide-shoe' ? 'shoe-close'
      : ['ratio-plate', 'portrait-plate', 'hood-plate', 'inner-rail', 'maker-plate'].includes(object.id) ? 'plate-close' : 'wide';
    const next = {
      ...clearCue(state), inspect: null, selectedObject: object.id, station: object.station as StationId, frame,
      deliberatePriority: object.id === 'guide-shoe' || object.id === 'wooden-boat' || object.id === 'pencil-rest' || object.id === 'lid-handle' || object.id === 'service-drawer' ? object.id : state.deliberatePriority,
      obstruction: null, panel: null, overflowOpen: false,
    };
    const done = setCaption(next, object.label);
    return { state: done.state, effects: done.effects };
  }
  if (action.type === 'activate') {
    if (action.controlId === 'leave') {
      const done = setCaption(state, 'Back in the corridor.', [{ type: 'leave' }]);
      return { state: done.state, effects: done.effects };
    }
    if (action.controlId === 'hint') {
      const target = currentHintTarget(clearCue(state));
      if (!target) return { state, effects: [] };
      const rung = state.hintTarget === target.id ? Math.min(3, state.hintRung + 1) : 1;
      const targetInOverflow = overflowControls(state).some((item) => item.controlId === target.id);
      const next = {
        ...clearCue(state), hintTarget: target.id, hintRung: rung as 0 | 1 | 2 | 3,
        focusTarget: target.id, overflowOpen: targetInOverflow, panel: targetInOverflow ? 'overflow' as const : null,
      };
      const focus = { type: 'focus', controlId: target.id } as const;
      const done = setCaption(next, rung === 3 ? `Press ${target.label}.` : rung === 2 ? target.pointer : target.nudge, [focus]);
      return { state: done.state, effects: done.effects };
    }
    if (action.controlId === 'objects' || action.controlId === 'archive' || action.controlId === 'more-actions') {
      const panel: PanelId = action.controlId === 'objects' ? 'objects' : action.controlId === 'archive' ? 'archive' : 'overflow';
      const next = { ...clearCue(state), panel, overflowOpen: panel === 'overflow', focusTarget: `${panel}-close` };
      const label = panel === 'objects' ? 'Choose an object.' : panel === 'archive' ? 'Archive open.' : 'More actions.';
      const done = setCaption(next, label, [{ type: 'focus', controlId: `${panel}-close` }]);
      return { state: done.state, effects: done.effects };
    }
    const objectId = OBJECTS.some((object) => object.id === action.objectId) ? action.objectId as ObjectId : state.selectedObject;
    return activate(state, objectId, action.controlId);
  }
  if (action.type === 'openFound') {
    if (!isItemId(action.id)) return { state, effects: [] };
    return archiveRead(clearCue(state), action.id);
  }
  if (action.type === 'panelNavigation') {
    if (action.direction === 'close' || action.direction === 'back') {
      const currentPanel = state.panel;
      const closeReader = currentPanel === 'reader';
      const next = {
        ...clearCue(state), panel: null, reader: null, readerOpener: null, pending: null, overflowOpen: false,
        focusTarget: closeReader ? state.readerOpener ?? state.selectedObject
          : currentPanel === 'overflow' ? 'more-actions'
            : currentPanel === 'archive' ? 'archive'
              : currentPanel === 'objects' ? 'objects' : state.selectedObject,
      };
      const done = setCaption(next, 'Panel closed.', [{ type: 'focus', controlId: next.focusTarget ?? state.selectedObject }]);
      return { state: done.state, effects: done.effects };
    }
    const validPanels: readonly string[] = ['objects', 'archive', 'overflow'];
    if (!validPanels.includes(action.panel)) return { state, effects: [] };
    const panel = action.panel as Exclude<PanelId, null>;
    const next = { ...clearCue(state), panel, overflowOpen: panel === 'overflow' };
    const done = setCaption(next, panel === 'objects' ? 'Choose an object.' : panel === 'archive' ? 'Archive open.' : 'More actions.');
    return { state: done.state, effects: done.effects };
  }
  return { state, effects: [] };
}

export function hasFound(state: BenchState, id: string): boolean {
  return (state as BenchStateInternal).found.includes(id as ItemId);
}

export function recordResult(state: BenchState, id: string): BenchStateInternal {
  return isItemId(id) ? addFound(state as BenchStateInternal, id) : state as BenchStateInternal;
}

export function labelForControl(controlId: string): string {
  return LABELS[controlId] ?? controlId;
}
