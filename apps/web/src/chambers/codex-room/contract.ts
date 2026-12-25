import { CODEX_ROOM_RECORDS as ENGINE_CODEX_ROOM_RECORDS } from '@tqw/engine';
import type { CodexRoomRecordId, CodexRoomSnapshotV2 as EngineCodexRoomSnapshotV2, SealedItem } from '@tqw/engine';

export const CODEX_ROOM_ID = 'codex-room' as const;

export const STATIONS = [
  { id: 'index' },
  { id: 'binder' },
  { id: 'frame' },
] as const;

export type StationId = (typeof STATIONS)[number]['id'];
export type ObjectStation = StationId | 'all';

export const OBJECTS = [
  { id: 'index', station: 'index' },
  { id: 'register', station: 'binder' },
  { id: 'leaf-1', station: 'binder' },
  { id: 'leaf-2', station: 'binder' },
  { id: 'leaf-3', station: 'binder' },
  { id: 'cloth-guard', station: 'binder' },
  { id: 'duplicate', station: 'frame' },
  { id: 'door', station: 'all' },
] as const;

export type ObjectId = (typeof OBJECTS)[number]['id'];
export type LeafId = 'front' | 'middle' | 'back';
export type LeafNumber = 1 | 2 | 3;

export const VERBS = [
  'read-index',
  'open-register',
  'close-register',
  'turn-leaf-1',
  'turn-leaf-2',
  'turn-leaf-3',
  'read-leaf-1',
  'read-leaf-2',
  'read-leaf-3',
  'overlay-1976',
  'read-comparison',
  'lift-duplicate',
  'lift-cloth-guard',
  'read-repair-note',
  'leave',
] as const;

export type VerbId = (typeof VERBS)[number];

export const HIT_PARTS = [
  'index-board',
  'register-cover',
  'cover-tab',
  'tab-1',
  'tab-2',
  'tab-3',
  'guard-tab',
  'repair-stitches',
  'duplicate-card',
  'duplicate-hinge',
  'lightbox-rim',
  'door-lever',
  'binder-assembly',
] as const;

export type HitPart = (typeof HIT_PARTS)[number];

export const MODEL_NODES = [
  'CR_Room', 'CR_Shell', 'CR_Floor', 'CR_Bench', 'CR_Lectern', 'CR_BinderCradle',
  'CR_BindingSpine', 'CR_RepairLinen', 'CR_RepairThread', 'CR_Frame', 'CR_Diffuser',
  'CR_StopLeft', 'CR_StopRight', 'CR_DuplicateStay', 'CR_Shelf', 'CR_ShelfStrip',
  'CR_LampStem', 'CR_LampSocket', 'CR_LampBulb', 'CR_Window', 'CR_DoorFrame',
  'indexBoard', 'registerCover', 'leaf1974', 'leaf1972', 'leaf1976', 'duplicateCard',
  'clothGuard', 'lampShade', 'lampCord', 'doorLeaf', 'doorLever', 'doorLatch',
  'leaf1974Tab', 'leaf1972Tab', 'leaf1976Tab', 'registerCoverTab', 'coverSchedule',
  'guardTab', 'guardNote', 'lampWeight', 'duplicateHinge', 'duplicateCorrection',
  'doorKeeper', 'doorPlaque', 'doorGlazing',
] as const;

export type ModelNodeName = (typeof MODEL_NODES)[number];

export const ANCHORS = [
  'A_IndexBoard',
  'A_Cover',
  'A_CoverTab',
  'A_Tab1',
  'A_Tab2',
  'A_Tab3',
  'A_GuardTab',
  'A_Repair',
  'A_Duplicate',
  'A_DuplicatePin',
  'A_FrameRim',
  'A_DoorLever',
  'A_BinderAssembly',
] as const;

export type AnchorName = (typeof ANCHORS)[number];

export interface HitBinding {
  readonly object: ObjectId;
  readonly part: HitPart;
  readonly station: StationId | 'all';
  readonly anchor: AnchorName;
}

export const HIT_BINDINGS: readonly HitBinding[] = [
  { object: 'index', part: 'index-board', station: 'index', anchor: 'A_IndexBoard' },
  { object: 'register', part: 'register-cover', station: 'binder', anchor: 'A_Cover' },
  { object: 'register', part: 'cover-tab', station: 'binder', anchor: 'A_CoverTab' },
  { object: 'leaf-1', part: 'tab-1', station: 'binder', anchor: 'A_Tab1' },
  { object: 'leaf-2', part: 'tab-2', station: 'binder', anchor: 'A_Tab2' },
  { object: 'leaf-3', part: 'tab-3', station: 'binder', anchor: 'A_Tab3' },
  { object: 'cloth-guard', part: 'guard-tab', station: 'binder', anchor: 'A_GuardTab' },
  { object: 'cloth-guard', part: 'repair-stitches', station: 'binder', anchor: 'A_Repair' },
  { object: 'duplicate', part: 'duplicate-card', station: 'frame', anchor: 'A_Duplicate' },
  { object: 'duplicate', part: 'duplicate-hinge', station: 'frame', anchor: 'A_DuplicatePin' },
  { object: 'duplicate', part: 'lightbox-rim', station: 'frame', anchor: 'A_FrameRim' },
  { object: 'door', part: 'door-lever', station: 'all', anchor: 'A_DoorLever' },
  { object: 'register', part: 'binder-assembly', station: 'binder', anchor: 'A_BinderAssembly' },
];

export const CODEX_ROOM_RECORDS = ENGINE_CODEX_ROOM_RECORDS;

export type RecordId = CodexRoomRecordId;
export type RecordKind = (typeof CODEX_ROOM_RECORDS)[number]['kind'];
export type CodexSealedItem = Omit<SealedItem, 'id'> & { readonly id: RecordId; readonly kind: RecordKind };
export type CodexRoomSnapshotV2 = EngineCodexRoomSnapshotV2;

export type Phase = 'S0' | 'S1' | 'S2' | 'S3' | 'S3R' | 'S4' | 'S5';
