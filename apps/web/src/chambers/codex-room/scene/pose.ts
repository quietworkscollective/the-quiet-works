import type { CodexRoomSnapshotV2, ModelNodeName } from '../contract.ts';
import type { CodexRoomState, Feedback, MotionRecipe } from '../model.ts';
import type { CodexRoomRig } from './rig-types.ts';

export type JointPose = Readonly<Partial<Record<ModelNodeName, number>>>;

export const CODEX_MOTION_MS: Readonly<Record<MotionRecipe, number>> = {
  'read-index': 220, 'open-register': 360, 'close-register': 1440,
  'turn-leaf-1': 320, 'turn-leaf-2': 320, 'turn-leaf-3': 320,
  'read-leaf-1': 120, 'read-leaf-2': 120, 'read-leaf-3': 120,
  'overlay-1976': 280, 'read-comparison': 120, 'lift-duplicate': 280,
  'lift-cloth-guard': 260, 'read-repair-note': 120, leave: 240,
  'repeat-contact': 120, 'guard.stale': 120, 'station-select': 0, 'object-select': 120,
  'objects-open': 120, 'hint-open': 120, 'archive-open': 120, 'sheet-close': 120,
  'reader-open': 120, 'reader-retry': 120, 'head-turn': 0, 'escape-wide': 0, 'graphics-change': 0,
};

export const CODEX_ACTION_EASE = 'cubic-out' as const;
export const CODEX_INTERFACE_EASE = 'cubic-out' as const;

export function easeCodexMotion(progress: number): number {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 3);
}

export function smoothCodexMotion(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return t * t * (3 - 2 * t);
}

export interface CodexIdleSample {
  readonly shadeDegrees: number;
  readonly cordDegrees: number;
  readonly diffuser: number;
}

export function codexIdleAt(elapsedSeconds: number, reducedMotion: boolean): CodexIdleSample {
  const time = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
  return {
    shadeDegrees: reducedMotion ? 0 : Math.sin((time / 8) * Math.PI * 2) * 3,
    cordDegrees: reducedMotion ? 0 : Math.sin((time / 11) * Math.PI * 2 + Math.PI / 3) * 4,
    diffuser: reducedMotion ? 0.96 : 0.92 + ((Math.sin((time / 7) * Math.PI * 2) + 1) / 2) * 0.08,
  };
}

export function codexPoseFor(snapshot: CodexRoomSnapshotV2, rig: CodexRoomRig): JointPose {
  const joints = rig.joints;
  // A leaf turns when a leaf beneath it is the exposed one; the exposed leaf itself lies flat.
  const turned = (name: 'leaf1974' | 'leaf1972', exposes: readonly CodexRoomSnapshotV2['leaf'][]) =>
    snapshot.registerOpen && exposes.includes(snapshot.leaf) ? (joints[name]?.travel ?? 165) : rest(name);
  const rest = (name: ModelNodeName) => joints[name]?.rest ?? 0;
  return {
    indexBoard: snapshot.indexRaised ? rest('indexBoard') + (joints.indexBoard?.travel ?? 18) : rest('indexBoard'),
    registerCover: snapshot.registerOpen ? (joints.registerCover?.travel ?? -170) : rest('registerCover'),
    leaf1974: turned('leaf1974', ['middle', 'back']),
    leaf1972: turned('leaf1972', ['back']),
    leaf1976: rest('leaf1976'),
    duplicateCard: snapshot.duplicateDown ? (joints.duplicateCard?.minimum ?? 0) : rest('duplicateCard'),
    clothGuard: snapshot.guardLifted ? (joints.clothGuard?.travel ?? 110) : rest('clothGuard'),
    lampShade: rest('lampShade'), lampCord: rest('lampCord'),
    doorLeaf: rest('doorLeaf'), doorLever: rest('doorLever'), doorLatch: rest('doorLatch'),
  };
}

interface Motion {
  readonly serial: number;
  readonly recipe: MotionRecipe;
  readonly verbId: Feedback['verbId'];
  readonly occurrence: Feedback['occurrence'];
  readonly nodes: readonly string[];
  readonly start: number;
  readonly duration: number;
  readonly from: JointPose;
  readonly to: JointPose;
}

export interface CodexPoseSample {
  readonly values: JointPose;
  readonly progress: number;
  readonly moving: boolean;
  readonly serial: number;
  readonly contact: Feedback['occurrence'] | 'rest';
}

export interface CodexPoseDirector {
  update(state: CodexRoomState, now: number, reducedMotion: boolean): void;
  sample(now: number): CodexPoseSample;
  dispose(): void;
}

export function presentationSerialToSettle(state: Pick<CodexRoomState, 'feedback' | 'pending'>, sample: CodexPoseSample): number | null {
  if (sample.moving || sample.serial <= 0 || state.feedback?.serial !== sample.serial || !state.pending) return null;
  return state.pending.motionSerial;
}

function between(from: number, to: number, t: number): number { return from + (to - from) * t; }

function pulseAmount(node: string): number {
  if (node === 'doorLatch') return -1.2;
  if (node === 'doorLever') return -3;
  if (node === 'indexBoard') return 0.8;
  if (node === 'registerCover') return -1.2;
  if (node.startsWith('leaf')) return 0.4;
  if (node === 'duplicateCard') return -1.4;
  if (node === 'clothGuard') return 1.2;
  return 0;
}

function nodePlan(recipe: MotionRecipe, nodes: readonly string[]): Readonly<Record<string, readonly [number, number]>> {
  if (recipe === 'open-register') return { registerCover: [0, 1], leaf1974: [0.34, 1] };
  if (recipe === 'close-register') return {
    duplicateCard: [0, 0.18], clothGuard: [0.12, 0.32], leaf1974: [0.2, 0.42], leaf1972: [0.42, 0.64], leaf1976: [0.64, 0.82], registerCover: [0.58, 1],
  };
  if (recipe.startsWith('turn-leaf-')) return { leaf1974: [0, 1], leaf1972: [0, 1], leaf1976: [0, 1], duplicateCard: [0, 0.22] };
  if (recipe === 'overlay-1976' || recipe === 'lift-duplicate') return { duplicateCard: [0, 1] };
  if (recipe === 'lift-cloth-guard' || recipe === 'guard.stale') return { clothGuard: [0, 1] };
  if (recipe === 'read-index') return { indexBoard: [0, 1] };
  if (recipe === 'leave') return { doorLever: [0, 0.25], doorLatch: [0.16, 0.4], doorLeaf: [0.4, 1] };
  if (recipe === 'repeat-contact') return Object.fromEntries(nodes.map((node) => [node, [0, 1]])) as Readonly<Record<string, readonly [number, number]>>;
  if (recipe === 'station-select') return {};
  if (recipe === 'object-select' || recipe === 'hint-open') return { focusCorners: [0, 1], camera: [0, 1] };
  if (recipe === 'escape-wide') return { camera: [0, 1], focusCorners: [0, 1] };
  if (recipe === 'graphics-change' || recipe === 'head-turn') return {};
  if (recipe === 'reader-open' || recipe === 'reader-retry') return { sheetPage: [0, 1] };
  if (recipe === 'objects-open' || recipe === 'archive-open' || recipe === 'sheet-close') return { sheet: [0, 1] };
  return Object.fromEntries(nodes.map((node) => [node, [0, 1]])) as Readonly<Record<string, readonly [number, number]>>;
}

export function createCodexPoseDirector(rig: CodexRoomRig): CodexPoseDirector {
  let settled: JointPose | null = null;
  let active: Motion | null = null;
  let seenSerial = 0;
  const sample = (now: number): CodexPoseSample => {
    if (!active) return { values: settled ?? {}, progress: 1, moving: false, serial: seenSerial, contact: 'rest' };
    const raw = Math.min(1, Math.max(0, (now - active.start) / active.duration));
    const plan = nodePlan(active.recipe, active.nodes);
    const values: Record<string, number> = { ...(settled ?? {}) };
    const pulsing = active.occurrence === 'repeat-stop' || active.occurrence === 'guard' || active.occurrence === 'interface';
    for (const node of active.nodes) {
      if (!(node in rig.joints)) continue;
      const from = active.from[node as ModelNodeName] ?? rig.joints[node]?.rest ?? 0;
      const to = active.to[node as ModelNodeName] ?? rig.joints[node]?.rest ?? 0;
      const window = plan[node] ?? [0, 1];
      const localRaw = Math.max(0, Math.min(1, (raw - window[0]) / (window[1] - window[0])));
      const pulseNode = active.verbId?.startsWith('read-') === true && to === from;
      if ((pulsing || pulseNode) && pulseAmount(node) !== 0) {
        const pulse = raw < 0.5 ? smoothCodexMotion(raw * 2) : smoothCodexMotion((1 - raw) * 2);
        values[node] = from + pulseAmount(node) * pulse;
      } else {
        values[node] = between(from, to, easeCodexMotion(localRaw));
      }
    }
    const moving = raw < 1;
    if (!moving) {
      settled = { ...active.to };
      const finished = { values: settled, progress: 1, moving: false, serial: active.serial, contact: 'rest' as const };
      active = null;
      return finished;
    }
    return { values, progress: raw, moving: true, serial: active.serial, contact: active.occurrence };
  };

  return {
    update(state, now, reducedMotion) {
      if (!settled) settled = codexPoseFor(state.snapshot, rig);
      const descriptor = state.feedback;
      if (!descriptor || descriptor.serial === seenSerial) return;
      seenSerial = descriptor.serial;
      const from = codexPoseFor(descriptor.priorSettledPose, rig);
      const to = codexPoseFor(state.snapshot, rig);
      const duration = CODEX_MOTION_MS[descriptor.motionRecipeId];
      if (reducedMotion || duration === 0 || descriptor.nodeIds.length === 0) {
        active = null;
        settled = to;
        return;
      }
      const timedNodes = descriptor.nodeIds.filter((node) => node in rig.joints);
      active = timedNodes.length ? {
        serial: descriptor.serial, recipe: descriptor.motionRecipeId, verbId: descriptor.verbId, occurrence: descriptor.occurrence,
        nodes: timedNodes, start: now, duration, from, to,
      } : null;
      settled = to;
    },
    sample(now) { return sample(now); },
    dispose() { active = null; settled = null; seenSerial = 0; },
  };
}
