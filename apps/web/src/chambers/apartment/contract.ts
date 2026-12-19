import type { SealedItem } from '@tqw/engine';

export const APARTMENT_ID = 'apartment' as const;
export const APARTMENT_ABI = 1 as const;

export const STATIONS = [
  { id: 'table', defaultObject: 'transmitter' },
  { id: 'kitchen', defaultObject: 'shopping-list' },
  { id: 'entry-sofa', defaultObject: 'cushion' },
] as const;

export type StationId = (typeof STATIONS)[number]['id'];

export const OBJECTS = [
  { id: 'transmitter', station: 'table' },
  { id: 'bent-key', station: 'table' },
  { id: 'service-papers', station: 'table' },
  { id: 'repair-cover', station: 'table' },
  { id: 'phone', station: 'table' },
  { id: 'bill', station: 'table' },
  { id: 'cup-saucer', station: 'table' },
  { id: 'table-plate', station: 'table' },
  { id: 'service-tag', station: 'table' },
  { id: 'shopping-list', station: 'kitchen' },
  { id: 'cushion', station: 'entry-sofa' },
  { id: 'door', station: 'entry-sofa' },
] as const;

export type ObjectId = (typeof OBJECTS)[number]['id'];

export const VERBS = [
  'open-service-flap', 'close-service-flap', 'test', 'examine-key',
  'read-service-papers', 'lift-repair-cover', 'lift-phone', 'read-correspondence',
  'set-phone-down', 'read-bill', 'lift-cup', 'turn-saucer', 'reread-saucer',
  'set-cup-down', 'turn-magnet', 'lift-cushion', 'replace-cushion', 'read-plate',
  'read-service-tag', 'leave',
] as const;

export type VerbId = (typeof VERBS)[number];
export type RecordKind = 'memo' | 'specimen' | 'secret' | 'line' | 'payoff';

export const APARTMENT_RECORDS = [
  { id: 'missed-call', kind: 'memo', title: 'Missed call', token: 'apartment-missed-call' },
  { id: 'unpaid-bill', kind: 'memo', title: 'Unpaid bill', token: 'apartment-unpaid-bill' },
  { id: 'bent-house-key-note', kind: 'memo', title: 'Key and latch', token: 'apartment-bent-house-key-note' },
  { id: 'under-saucer', kind: 'memo', title: 'Saucer note', token: 'apartment-under-saucer' },
  { id: 'apartment-service-card', kind: 'memo', title: 'Service card', token: 'apartment-service-card' },
  { id: 'apartment-shopping-list', kind: 'memo', title: 'Shopping list', token: 'apartment-shopping-list' },
  { id: 'bent-house-key', kind: 'specimen', title: 'Bent house key', token: 'apartment-bent-house-key' },
  { id: 'repair-patch', kind: 'specimen', title: 'Repair patch', token: 'apartment-repair-patch' },
  { id: 'saucer-inscription', kind: 'secret', title: 'Saucer inscription', token: 'apartment-saucer-inscription' },
  { id: 'apartment-tin-packing', kind: 'secret', title: 'Tin packing', token: 'apartment-tin-packing' },
  { id: 'phone-message', kind: 'line', title: 'Correspondence', token: 'apartment-phone-message' },
  { id: 'a-transmission-recorded', kind: 'payoff', title: 'Message passage recorded; content not recorded', token: 'apartment-a-transmission-recorded' },
] as const;

export type RecordId = (typeof APARTMENT_RECORDS)[number]['id'];
export type ApartmentSealedItem = Omit<SealedItem, 'kind'> & { readonly kind: RecordKind };

export const HINT_ROWS = [
  'main-shut', 'main-open', 'tested-phone-unread', 'compare-shut', 'compare-open',
  'cup-seated', 'cup-raised', 'cup-turned', 'repair-shut', 'repair-open', 'repair-found',
  'papers-shut', 'papers-open', 'key', 'bill', 'list', 'cushion-down', 'cushion-up',
  'plate', 'tag-shut', 'tag-open', 'general-saucer', 'general-tin', 'general-both', 'door',
] as const;
export type HintRow = (typeof HINT_ROWS)[number];
export type HintRung = 1 | 2 | 3;
export type CupPose = 'seated' | 'raised' | 'turned';
export type Contact = 'rest' | 'pressed' | 'released' | 'stop';
export type SaveReceipt = 'unattempted' | 'device' | 'visit';
export type WriteResult = 'device' | 'visit' | 'stale-epoch';

export type ControlId = VerbId | 'objects' | 'hint' | 'archive' | 'close' | 'retry-3d'
  | `station-${StationId}` | `object-${ObjectId}` | `found-${RecordId}` | `retry-record-${RecordId}`;

export type HitPart =
  | 'flap' | 'button' | 'wheel' | 'linkage' | 'shutter' | 'key' | 'papers' | 'cover-tab'
  | 'phone' | 'bill' | 'cup' | 'saucer' | 'plate' | 'tag' | 'magnet' | 'list' | 'cushion' | 'door';

export interface HitBinding {
  readonly object: ObjectId;
  readonly part: HitPart;
  readonly station: StationId;
  readonly anchor: string;
}

export interface CapturedPress {
  readonly object: ObjectId | 'room';
  readonly control: ControlId;
  readonly part?: HitPart;
  readonly intent: 'act' | 'select' | 'review' | 'reread';
  readonly direction: 'open' | 'close' | 'forward' | 'return' | 'none';
  readonly visit: number;
  readonly sheetEpoch: number;
  readonly archiveEpoch: number;
}

export const MODEL_NODES = [
  'AP_Root', 'AP_Floor', 'AP_Table', 'AP_Apron', 'AP_Fridge', 'AP_Rail', 'AP_Sofa', 'AP_Window', 'AP_Sill', 'AP_DoorJamb',
  'AP_Key', 'AP_KeyCam', 'AP_Latch', 'AP_Flap', 'AP_StayL', 'AP_StayR', 'AP_ServicePapers', 'AP_RepairCover',
  'AP_RepairOrder', 'AP_ServiceCard', 'AP_TinPacking', 'AP_Button', 'AP_Finger', 'AP_Rod', 'AP_Pawl', 'AP_Wheel',
  'AP_ReturnSpring', 'AP_RecordShutter', 'AP_PhoneRest', 'AP_PhoneSleeve', 'AP_PhoneButton', 'AP_Phone',
  'AP_PhoneScreen', 'AP_PhonePip', 'AP_BillLeaf', 'AP_BillClip', 'AP_CupCradle', 'AP_SaucerNote', 'AP_SaucerTilt',
  'AP_SaucerCarrier', 'AP_Cup', 'AP_Handle', 'AP_Saucer', 'AP_Magnet', 'AP_ListLeaf', 'AP_ListCarbon',
  'AP_Cushion', 'AP_SeamFlap', 'AP_Patch', 'AP_TablePlate', 'AP_ServiceTag', 'AP_DoorLatch', 'AP_DoorLeaf',
  'AP_Pendant', 'AP_Shade', 'AP_ShadeLining', 'AP_Bulb', 'AP_FridgeIndicator', 'AP_RailDiffuser', 'AP_Housing',
  'AP_RecessBack', 'AP_Hairline', 'AP_RunnerL', 'AP_RunnerR',
] as const;

export const MODEL_ANCHORS = [
  'A_KeyPivot', 'A_LatchPivot', 'A_FlapPivot', 'A_StayLPivot', 'A_StayRPivot', 'A_ServicePapersPivot',
  'A_RepairCoverPivot', 'A_ButtonPivot', 'A_FingerPivot', 'A_RodPivot', 'A_PawlPivot', 'A_WheelPivot',
  'A_RecordShutterPivot', 'A_PhoneRestPivot', 'A_PhoneSleevePivot', 'A_PhoneButtonPivot', 'A_BillLeafPivot',
  'A_BillClipPivot', 'A_CupCradlePivot', 'A_SaucerNotePivot', 'A_SaucerTiltPivot', 'A_SaucerCarrierPivot',
  'A_MagnetPivot', 'A_ListLeafPivot', 'A_CushionPivot', 'A_SeamFlapPivot', 'A_TablePlatePivot',
  'A_ServiceTagPivot', 'A_DoorLatchPivot', 'A_DoorLeafPivot', 'A_PendantPivot', 'A_SpringFixed',
  'A_SpringDriven', 'A_FlapFace', 'A_FlapStencil', 'A_KeyBow', 'A_KeyBend', 'A_KeyContact', 'A_LatchKeeper',
  'A_StayLFoot', 'A_StayRFoot', 'A_ButtonFace', 'A_FingerTip', 'A_ToothWitness', 'A_WheelCentre', 'A_WheelRim',
  'A_ShutterFace', 'A_RecessTL', 'A_RecessTR', 'A_RecessBL', 'A_RecessBR', 'A_HairlineL', 'A_HairlineR',
  'A_PaperClip', 'A_RepairOrder', 'A_ServiceCard', 'A_RepairTab', 'A_TinCut', 'A_TinPrint', 'A_TinBearing',
  'A_PhoneScreen', 'A_PhonePip', 'A_PhoneLabel', 'A_RestLip', 'A_SleeveSlip', 'A_BillDispatch', 'A_BillBalance',
  'A_BillContact', 'A_CupBody', 'A_HandleRepair', 'A_CradleContact', 'A_SaucerTop', 'A_SaucerMark',
  'A_SaucerBearing', 'A_NoteFace', 'A_PlateFace', 'A_TagFace', 'A_ListOriginal', 'A_ListCarbon', 'A_MagnetFace',
  'A_CushionFace', 'A_Seam', 'A_Patch', 'A_DoorKnob', 'A_DoorKeeper', 'A_ShadeRim', 'A_Bulb',
  'A_FridgeIndicator', 'A_RailLight',
] as const;

export type ModelNodeName = (typeof MODEL_NODES)[number];
export type ModelAnchorName = (typeof MODEL_ANCHORS)[number];

export const HIT_BINDINGS = [
  { object: 'transmitter', part: 'flap', station: 'table', anchor: 'A_FlapFace' },
  { object: 'transmitter', part: 'button', station: 'table', anchor: 'A_ButtonFace' },
  { object: 'transmitter', part: 'wheel', station: 'table', anchor: 'A_WheelCentre' },
  { object: 'transmitter', part: 'linkage', station: 'table', anchor: 'A_FingerTip' },
  { object: 'transmitter', part: 'shutter', station: 'table', anchor: 'A_ShutterFace' },
  { object: 'bent-key', part: 'key', station: 'table', anchor: 'A_KeyBow' },
  { object: 'service-papers', part: 'papers', station: 'table', anchor: 'A_PaperClip' },
  { object: 'repair-cover', part: 'cover-tab', station: 'table', anchor: 'A_RepairTab' },
  { object: 'phone', part: 'phone', station: 'table', anchor: 'A_PhoneScreen' },
  { object: 'bill', part: 'bill', station: 'table', anchor: 'A_BillDispatch' },
  { object: 'cup-saucer', part: 'cup', station: 'table', anchor: 'A_CupBody' },
  { object: 'cup-saucer', part: 'saucer', station: 'table', anchor: 'A_SaucerTop' },
  { object: 'table-plate', part: 'plate', station: 'table', anchor: 'A_PlateFace' },
  { object: 'service-tag', part: 'tag', station: 'table', anchor: 'A_TagFace' },
  { object: 'shopping-list', part: 'magnet', station: 'kitchen', anchor: 'A_MagnetFace' },
  { object: 'shopping-list', part: 'list', station: 'kitchen', anchor: 'A_ListOriginal' },
  { object: 'cushion', part: 'cushion', station: 'entry-sofa', anchor: 'A_CushionFace' },
  { object: 'door', part: 'door', station: 'entry-sofa', anchor: 'A_DoorKnob' },
] as const satisfies readonly HitBinding[];
