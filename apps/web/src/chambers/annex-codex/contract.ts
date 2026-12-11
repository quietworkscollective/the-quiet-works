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
export type SceneShape = 'box' | 'sphere' | 'cylinder';
export type SceneMaterial = 'wood' | 'brass' | 'glass' | 'paper' | 'neutral';

export interface FittingPose {
  readonly id: string;
  readonly shape: SceneShape;
  readonly material: SceneMaterial;
  readonly position: Vector3;
  readonly rotation: Vector3;
  readonly scale: Vector3;
  readonly visible?: boolean;
  readonly opacity?: number;
}

export interface SceneMark {
  readonly id: string;
  readonly points: readonly Vector3[];
  readonly colour: 'dark' | 'light';
}

export interface HitBinding {
  readonly fittingId: string;
  readonly objectId: string;
  readonly controlId?: string;
}

export interface ScenePose {
  readonly camera: {
    readonly frame: string;
    readonly position: Vector3;
    readonly target: Vector3;
  };
  readonly fittings: readonly FittingPose[];
  /** Fresh-visit fitting poses, even when the current view restores an already-open scene. */
  readonly restFittings?: readonly FittingPose[];
  /** Runtime-owned fitting IDs mapped to named nodes in the optional room model. */
  readonly modelNodeByFitting?: Readonly<Record<string, string>>;
  /** Runtime-owned model node visibility for authored mesh variants. */
  readonly modelNodeVisibilityByName?: Readonly<Record<string, boolean>>;
  /** Strokes represented by named nodes when the optional room model is loaded. */
  readonly modelNodeByMark?: Readonly<Record<string, string>>;
  /** Fittings whose procedural proxies are represented by the loaded room model. */
  readonly modelProxyFittingIds?: readonly string[];
  /** Mapped fittings whose current poses should be applied to their model nodes. */
  readonly modelPoseFittingIds?: readonly string[];
  readonly marks: readonly SceneMark[];
  readonly hitBindings: readonly HitBinding[];
  readonly finishingMotion?: {
    readonly fittingId: string;
    readonly target: FittingPose;
  };
}

export interface SceneRendererProps {
  readonly pose: ScenePose;
  readonly reducedMotion: boolean;
  readonly modelDataUrl?: string;
  readonly loadBakedAssets?: () => Promise<{ readonly default: BakeAssets }>;
  onHit(binding: HitBinding): void;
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

