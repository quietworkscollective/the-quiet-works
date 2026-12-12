import type { SealedItem } from '@tqw/engine';
import type { ChamberComponent, ChamberProps } from '../types.ts';
import type { BakeAssets } from '../../baked/runtime.ts';

export const ANNEX_CODEX_ABI = 1 as const;

export type { BakeAssets, ChamberComponent, ChamberProps, SealedItem };

export type ItemId =
  | 'matching-outlines'
  | 'trial-record'
  | 'service-shoe-note'
  | 'boat-hinge-note';

export interface Finding {
  readonly id: string;
  readonly kind: 'payoff' | 'memo' | 'secret';
  readonly title?: string;
}

/** Public Archive metadata for found records. The room supplies only records the visitor found. */
export const ARCHIVE_RECORDS = [
  { id: 'matching-outlines', title: 'Matching outlines, different contents', kind: 'payoff' },
  { id: 'trial-record', title: 'Trial record', kind: 'memo' },
  { id: 'service-shoe-note', title: 'Portrait of a guide shoe', kind: 'secret' },
  { id: 'boat-hinge-note', title: 'The hinge nobody ordered', kind: 'secret' },
] as const satisfies readonly Finding[];

/** Opaque to the shell. The chamber keeps its complete reducer state inside its own runtime. */
export type BenchState = object;

export type BenchAction =
  | { readonly type: 'selectStation'; readonly id: string }
  | { readonly type: 'selectObject'; readonly id: string }
  | { readonly type: 'activate'; readonly objectId: string; readonly controlId: string }
  | { readonly type: 'openFound'; readonly id: ItemId }
  | { readonly type: 'panelNavigation'; readonly panel: string; readonly direction: 'back' | 'next' | 'close' }
  | { readonly type: 'presentationLost' }
  | { readonly type: 'retry3d' }
  | { readonly type: 'verificationFinished'; readonly requestId: string; readonly result: SealedItem | null };

export type BenchEffect =
  | { readonly type: 'record'; readonly finding: Finding }
  | { readonly type: 'verify'; readonly id: ItemId; readonly token: string; readonly requestId: string }
  | { readonly type: 'caption'; readonly text: string }
  | { readonly type: 'focus'; readonly controlId: string }
  | { readonly type: 'leave' };

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export interface PoseV2 {
  readonly version: 2;
  readonly data: Readonly<Record<string, JsonValue>>;
}

export type Vector3 = readonly [number, number, number];

/** Right-handed placement for the Blender-authored Outline Room model. */
export const ROOM_MODEL_PLACEMENT = {
  position: [0, 0, 4] as const,
  rotation: [0, Math.PI, 0] as const,
  scale: [1, 1, 1] as const,
};

export function modelPointToRoom(point: Vector3): [number, number, number] {
  const angle = ROOM_MODEL_PLACEMENT.rotation[1];
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const [x, y, z] = point;
  return [
    ROOM_MODEL_PLACEMENT.position[0] + (x * cosine + z * sine) * ROOM_MODEL_PLACEMENT.scale[0],
    ROOM_MODEL_PLACEMENT.position[1] + y * ROOM_MODEL_PLACEMENT.scale[1],
    ROOM_MODEL_PLACEMENT.position[2] + (-x * sine + z * cosine) * ROOM_MODEL_PLACEMENT.scale[2],
  ];
}
/** The framed views the scene can stand at. `stage.ts` holds their camera poses. */
export type OutlineViewId =
  | 'bench' | 'hood' | 'drawer' | 'boat' | 'shoe'
  | 'plate-ratio' | 'plate-portrait' | 'plate-hood' | 'plate-rail' | 'plate-maker'
  | 'pane-left' | 'pane-right' | 'rims' | 'wing-nut'
  | 'wall' | 'bench-top' | 'bench-base' | 'lamp' | 'glass-rail';

/** The part of the bench's truth the scene shows. Every field is a settled fact, never a motion. */
export interface SceneSet {
  readonly left: 'clear' | 'a' | 'wing';
  readonly right: 'clear' | 'b';
  readonly service: 'clear' | 'shoe';
  readonly catch: 'held' | 'free';
  readonly panesTogether: boolean;
  readonly lids: 'shut' | 'open';
  readonly grip: 'engaged' | 'parked';
  readonly shoe: 'arm' | 'socket';
  readonly drawer: 'shut' | 'open';
  readonly boat: 'seated' | 'cradled' | 'turned';
  readonly mast: 'folded' | 'raised';
  readonly cloth: 'tucked' | 'lifted';
}

/**
 * The last request's answer in the room, for presentation only: a repeated trace drawn again, or
 * the rattle of a fitting that refused. `serial` is the action it belongs to, so the scene plays
 * each cue once.
 */
export interface SceneCue {
  readonly kind: 'replay' | 'nudge';
  readonly target: string;
  readonly serial: number;
}

export interface ScenePose {
  /** The view the camera rests at. */
  readonly view: OutlineViewId;
  readonly set: SceneSet;
  readonly cue: SceneCue | null;
  /** Fittings that answer a pointer in the scene now, by object id. */
  readonly hotspots: readonly string[];
  readonly selected: string;
}

export interface SceneRendererProps {
  readonly pose: ScenePose;
  readonly reducedMotion: boolean;
  /** The fitting a focused control belongs to: it takes the same outline as a pointer's hover. */
  readonly focused?: string | null;
  readonly modelDataUrl?: string;
  readonly loadBakedAssets?: () => Promise<{ readonly default: BakeAssets }>;
  /** A tap on a fitting in the scene, by object id. */
  onHotspot(objectId: string): void;
  onReady(): void;
  onContextLost(): void;
  onError(): void;
}

export type SceneRenderer = import('react').ComponentType<SceneRendererProps>;

export interface ViewContext {
  readonly found: readonly Finding[];
  readonly mode: 'visual' | 'text';
  readonly reducedMotion: boolean;
  /** Incremented on Archive import or Forget so a room can discard stale visit history. */
  readonly archiveEpoch: number;
}

export interface BenchStationView {
  readonly id: string;
  readonly label: string;
}

export interface BenchObjectView {
  readonly id: string;
  readonly label: string;
  readonly anchor?: string;
  /** One line saying what the fitting is, for the rail and for assistive technology. */
  readonly description?: string;
}

export interface BenchControlView {
  readonly objectId: string;
  readonly controlId: string;
  readonly label: string;
  readonly verb: string;
}

export interface BenchView {
  readonly stations: readonly BenchStationView[];
  readonly objects: readonly BenchObjectView[];
  readonly fixedSelectors: readonly string[];
  readonly controls: readonly BenchControlView[];
  readonly overflow: readonly BenchControlView[];
  readonly focusTarget: string | null;
  readonly caption: string | null;
  readonly result: string | null;
  readonly rail: string | null;
  readonly drawerCue: string | null;
  readonly hint: string | null;
  readonly reader: SealedItem | null;
  readonly foundTitles: readonly Finding[];
  readonly acknowledgement: string | null;
  readonly scene: ScenePose;
}

/** Shared API implemented by the chamber entry and exercised by its tests. */
export interface AnnexCodexRuntime {
  restore(snapshot: unknown, visit: BenchState | null, found: readonly Finding[]): BenchState;
  step(state: BenchState, action: BenchAction): { state: BenchState; effects: readonly BenchEffect[] };
  view(state: BenchState, context: ViewContext): BenchView;
  snapshot(state: BenchState): PoseV2;
  verify(id: ItemId, token: string, signal: AbortSignal): Promise<SealedItem | null>;
}

