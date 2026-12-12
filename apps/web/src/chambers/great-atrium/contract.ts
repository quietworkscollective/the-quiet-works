import type { SealedItem } from '@tqw/engine';

export type { GreatAtriumSnapshotV1 as AtriumSnapshotV1 } from '@tqw/engine';

export type AtriumSealedItem = Omit<SealedItem, 'kind'> & {
  readonly kind: SealedItem['kind'] | 'specimen';
};

export const GREAT_ATRIUM_ID = 'great-atrium' as const;
export const GREAT_ATRIUM_ABI = 1 as const;

export const STATIONS = [
  { id: 'inspection-table', label: 'Table', defaultObject: 'drawing' },
  { id: 'low-arm', label: 'Low arm', defaultObject: 'low-arm' },
  { id: 'repair-anchor', label: 'Repair', defaultObject: 'repair-tag' },
  { id: 'bench', label: 'Bench', defaultObject: 'bench-note' },
] as const;

export type StationId = (typeof STATIONS)[number]['id'];

export const OBJECTS = [
  { id: 'drawing', label: 'Drawing', station: 'inspection-table', target: 'GA_Table' },
  { id: 'office-inspection', label: 'Office inspection', station: 'inspection-table', target: 'GA_OfficeClip' },
  { id: 'tomorrow-dispatch', label: 'Tomorrow dispatch', station: 'inspection-table', target: 'GA_TomorrowHolder' },
  { id: 'desk-plate', label: 'Desk plate', station: 'inspection-table', target: 'GA_Plate' },
  { id: 'exchange-connection-card', label: 'Exchange connection card', station: 'inspection-table', target: 'GA_ExchangeCard' },
  { id: 'hinged-cover', label: 'Hinged cover', station: 'inspection-table', target: 'GA_CoverPivot' },
  { id: 'bracket', label: 'Bracket', station: 'inspection-table', target: 'GA_BracketPivot' },
  { id: 'low-arm', label: 'Low arm', station: 'low-arm', target: 'GA_ArmPivot' },
  { id: 'repair-tag', label: 'Repair tag', station: 'repair-anchor', target: 'GA_RepairTagPivot' },
  { id: 'bench-note', label: 'Bench note', station: 'bench', target: 'GA_BenchClip' },
  { id: 'square', label: 'Square', station: 'inspection-table', target: 'A_SquareAboveTable' },
  { id: 'strap', label: 'Strap', station: 'inspection-table', target: 'GA_Straps' },
  { id: 'perimeter-beam', label: 'Perimeter beam', station: 'inspection-table', target: 'GA_Beam_East' },
  { id: 'column', label: 'Column', station: 'inspection-table', target: 'GA_Column_NE' },
  { id: 'floor', label: 'Floor', station: 'inspection-table', target: 'GA_Floor' },
  { id: 'interior-door', label: 'Interior door', station: 'inspection-table', target: 'GA_ExitDoor' },
] as const;

export type ObjectId = (typeof OBJECTS)[number]['id'];
export type StructuralSurfaceId = 'square' | 'strap' | 'perimeter-beam' | 'column' | 'floor';

export const VERBS = [
  'dest-exchange',
  'dest-tomorrow',
  'dest-office-return',
  'trace-return',
  'read-line-1',
  'read-line-2',
  'read-line-3',
  'trace-again',
  'open-reference-copy',
  'read-plate',
  'read-connection-card',
  'inspect-cover',
  'turn-bracket',
  'read-support-section',
  'examine-open-bracket',
  'tilt-arm',
  'rub-leather',
  'read-ledger',
  'lift-repair-tag',
  'read-repair-note',
  'examine-packing-shim',
  'turn-spare',
  'read-bench-note',
  'examine-surface',
] as const;

export type VerbId = (typeof VERBS)[number];

export const ARCHIVE_RECORDS = [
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

export type RecordId = (typeof ARCHIVE_RECORDS)[number]['id'];
export type RecordKind = (typeof ARCHIVE_RECORDS)[number]['kind'];

export const SOURCE_IDS = ['memo-onward', 'ticket-inbound', 'ticket-return'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const MODEL_NODES = [
  'GA_Root',
  'GA_Floor',
  'GA_ExitJamb',
  'GA_ExitDoor',
  'GA_Beam_North',
  'GA_Beam_South',
  'GA_Beam_East',
  'GA_Beam_West',
  'GA_Column_NW',
  'GA_Column_NE',
  'GA_Column_SW',
  'GA_Column_SE',
  'GA_Foot_NW',
  'GA_Foot_NE',
  'GA_Foot_SW',
  'GA_Foot_SE',
  'GA_Squares_A',
  'GA_Squares_B',
  'GA_Straps',
  'GA_Rivets',
  'GA_Table',
  'GA_Plate',
  'GA_LeftSheet',
  'GA_PencilShoe',
  'GA_KeyExchange',
  'GA_KeyTomorrow',
  'GA_KeyOfficeReturn',
  'GA_OfficeClip',
  'GA_MemoSlip',
  'GA_ExchangeCard',
  'GA_TomorrowHolder',
  'GA_TicketSlip',
  'GA_CoverPivot',
  'GA_Catch',
  'GA_Felt',
  'GA_SupportSection',
  'GA_BracketPivot',
  'GA_BracketSheet',
  'GA_ArmPivot',
  'GA_LeatherFold',
  'GA_Ledger',
  'GA_Bench',
  'GA_BenchClip',
  'GA_BenchPage',
  'GA_BearingFoot',
  'GA_InstalledShim',
  'GA_RepairTagPivot',
  'GA_BlueStitch',
  'GA_SparePivot',
] as const;

export const MODEL_ANCHORS = [
  'A_SquareAboveTable',
  'A_OfficeStart',
  'A_Exchange',
  'A_Tomorrow',
  'A_OfficeReturn',
  'A_Signature',
  'A_ExitMargin',
  'A_Line1Mid',
  'A_Line2Mid',
  'A_Line3Mid',
  'A_MemoAddress',
  'A_HolderName',
  'A_ReturnAddress',
  'A_DrawnBearing',
  'A_RepairIndex',
  'A_BuckleHoles',
  'A_InkJump',
  'A_StraightDash',
  'A_RealShimEdge',
  'A_InstalledCut',
  'A_SpareCut',
] as const;

export type ModelNodeName = (typeof MODEL_NODES)[number];
export type ModelAnchorName = (typeof MODEL_ANCHORS)[number];

export type Phase = 'parked' | 'office' | 'exchange' | 'tomorrow' | 'returned';
export type Destination = 'exchange' | 'tomorrow' | 'office-return';
export type Leg = 1 | 2 | 3;
export type HintRung = 0 | 1 | 2 | 3;
export type SaveReceipt = 'unattempted' | 'device' | 'visit';
export type WriteResult = 'device' | 'visit' | 'stale-epoch';

export type ControlId = VerbId
  | 'leave'
  | 'back-to-table'
  | 'objects'
  | 'hint'
  | 'archive'
  | 'more-actions'
  | 'close'
  | 'retry-3d'
  | `station-${StationId}`
  | `object-${ObjectId}`
  | `found-${RecordId}`;

export interface SquareRef {
  readonly batch: 'GA_Squares_A' | 'GA_Squares_B';
  readonly instanceId: number;
}

export interface CapturedPress {
  readonly object: ObjectId | 'room';
  readonly control: ControlId;
  readonly intent: 'act' | 'draw' | 'review' | 'restart';
  readonly visit: number;
  readonly sheet: number;
}

export type AtriumAction =
  | { readonly type: 'select-station'; readonly id: StationId }
  | { readonly type: 'select-object'; readonly id: ObjectId; readonly square?: SquareRef }
  | { readonly type: 'press-down' | 'activate' | 'cancel-press'; readonly press: CapturedPress }
  | { readonly type: 'open-found'; readonly id: RecordId }
  | { readonly type: 'escape' | 'graphics-lost' | 'retry-3d' | 'graphics-ready' }
  | { readonly type: 'reader-resolved'; readonly request: number; readonly item: AtriumSealedItem | null };

export type Action = AtriumAction;

export type Finding = {
  readonly id: RecordId;
  readonly kind: RecordKind;
  readonly title: string;
};

export interface FrameTarget {
  readonly station: StationId;
  readonly object: ObjectId | null;
}

export interface ActionFeedback {
  readonly caption: string;
  readonly contact: 'released' | 'pressed' | 'stop';
  readonly destination: Destination | null;
  readonly quotation: string | null;
}
