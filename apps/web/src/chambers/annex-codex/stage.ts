import { DEFAULT_SOFT_EDGE_DEG, edgeScale, horizontalFovDeg, yawLimitDeg } from '../../firstPerson/stage.ts';
import { dragGaze, GAZE_LIMIT, GAZE_RADIANS_PER_PIXEL, type Gaze, type GazeLimit } from '../gaze.ts';
import { ROOM_MODEL_PLACEMENT, type OutlineViewId } from './contract.ts';

export type { OutlineViewId };
import data from './stage-data.json';

/**
 * The Outline Room's fixed stage (ADR 0007): framed views, the arc a visitor may look across, and
 * the route the camera takes between views. Authored points are [x, depth, height] as in
 * stage-data.json; stage points are the scene's own right-handed metres.
 */
export type StagePoint = readonly [x: number, y: number, z: number];
export type AuthoredPoint = readonly [x: number, depth: number, height: number];

export const STAGE_DATA = data;

/** An authored point in the scene's frame: the model is turned half a turn about its vertical. */
export function fromAuthored(x: number, depth: number, height: number): StagePoint {
  return [x === 0 ? 0 : -x, height, ROOM_MODEL_PLACEMENT.position[2] - depth];
}

/** An authored point in the model's own frame, where a model node's position lives. */
export function modelLocal(x: number, depth: number, height: number): StagePoint {
  return [x, height, depth];
}

export interface CameraPose {
  readonly position: StagePoint;
  readonly target: StagePoint;
}

export interface OutlineView extends CameraPose {
  readonly id: OutlineViewId;
  /** A wide view turns across the whole built arc; a close view keeps the shared small glance. */
  readonly wide: boolean;
}

function aimed(id: OutlineViewId, eye: AuthoredPoint, aim: AuthoredPoint, wide = false): OutlineView {
  return { id, wide, position: fromAuthored(...eye), target: fromAuthored(...aim) };
}

const leaves = data.leaves;
const tins = data.tins;

const drawer = data.drawer;

export const OUTLINE_VIEWS: Readonly<Record<OutlineViewId, OutlineView>> = {
  bench: aimed('bench', [0, 1.2, 1.48], [0, 3.85, 1.14], true),
  hood: aimed('hood', [0, 2.29, 2.08], [0, 4.3, 1.27], true),
  drawer: aimed('drawer', [drawer.x, 2.2, 1.12], [drawer.x, 2.98, 0.8]),
  boat: aimed('boat', [0.33, 3.63, 1.55], [0.25, 4.23, 1.06]),
  shoe: aimed('shoe', [-0.82, 2.45, 1.15], [-0.76, 2.91, 0.83]),
  'plate-ratio': aimed('plate-ratio', [0.36, 2.78, 1.34], [0.36, 3.26, 0.93]),
  'plate-portrait': aimed('plate-portrait', [0.55, 5.9, 1.74], [0.55, 7.42, 1.74]),
  'plate-hood': aimed('plate-hood', [0, 3.2, 1.6], [0, 4.05, 1.5]),
  'plate-rail': aimed('plate-rail', [0, 3.55, 1.48], [0, 4.5, 1.2]),
  'plate-maker': aimed('plate-maker', [0.28, 2.6, 0.92], [0.28, 3.1, 0.777]),
  'pane-left': aimed('pane-left', [0.45, 2.8, 1.36], [leaves.left.x, leaves.left.depth, leaves.centreHeight]),
  'pane-right': aimed('pane-right', [-0.45, 2.8, 1.36], [leaves.right.x, leaves.right.depth, leaves.centreHeight]),
  rims: aimed('rims', [0, 3.5, 1.52], [0, tins.depth, 1.07]),
  'wing-nut': aimed('wing-nut', [-0.36, 2.85, 1.3], [-0.36, 3.34, 0.98]),
  wall: aimed('wall', [-1.55, 6.35, 2.28], [-2, 7.44, 2.5]),
  'bench-top': aimed('bench-top', [0.5, 2.5, 1.4], [0.3, 3.5, 0.9]),
  'bench-base': aimed('bench-base', [0.9, 1.6, 0.72], [0.4, 3.3, 0.3]),
  lamp: aimed('lamp', [0, 1.6, 1.6], [0.48, 3.44, 2]),
  'glass-rail': aimed('glass-rail', [0.3, 3.2, 1.4], [0.4, leaves.left.depth, 1.28]),
};

/** Travel between two views. */
export const OUTLINE_VIEW_MS = 600;

export function easeInOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function mix(a: StagePoint, b: StagePoint, t: number): StagePoint {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function poseBetween(from: CameraPose, to: CameraPose, t: number): CameraPose {
  const eased = easeInOut(t);
  return { position: mix(from.position, to.position, eased), target: mix(from.target, to.target, eased) };
}

/**
 * The camera's route between two poses. The room is open floor in front of the bench and open air
 * above it, so a route that would cut through the bench or the hood rises over them first: the
 * mid-point lifts by a share of the distance travelled.
 */
export function travelPose(from: CameraPose, to: CameraPose, t: number): CameraPose {
  const direct = poseBetween(from, to, t);
  const span = Math.hypot(to.position[0] - from.position[0], to.position[1] - from.position[1], to.position[2] - from.position[2]);
  const lift = Math.min(0.35, span * 0.12) * Math.sin(Math.PI * easeInOut(t));
  return { position: [direct.position[0], direct.position[1] + lift, direct.position[2]], target: direct.target };
}

/** The authored vertical field of view, framed for a window at least as wide as it is tall. */
export const SCENE_FOV = 48;
const MIN_HORIZONTAL_FOV = 36;
const MAX_FOV = 78;

/**
 * Vertical field of view for a canvas of the given aspect. A tall phone canvas widens it so the
 * bench keeps its full width in frame; the extra height shows floor and ceiling instead.
 */
export function sceneFovFor(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return SCENE_FOV;
  const halfHorizontal = Math.tan((MIN_HORIZONTAL_FOV * Math.PI) / 360);
  const needed = (2 * Math.atan(halfHorizontal / aspect) * 180) / Math.PI;
  return Math.min(MAX_FOV, Math.max(SCENE_FOV, needed));
}

/**
 * Share of a tall canvas's height by which the picture is raised. On a phone the tray and captions
 * sit over the scene's foot, so the framed subject moves up into the clear part of the canvas.
 */
export function sceneLiftFor(aspect: number): number {
  return Number.isFinite(aspect) && aspect > 0 && aspect < 0.9 ? 0.07 : 0;
}

/**
 * Share of the way from the authored camera to its target that a tall canvas steps in. A phone
 * stands closer to a wide view, so the subject fills the band and the bench's front edge, not bare
 * floor, meets the tray at the foot.
 */
export function sceneDollyFor(aspect: number, distance: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 0.9 || !(distance > 0)) return 0;
  // The arrival is authored close; only a view more than 3 m from its subject steps nearer.
  return Math.max(0, Math.min(0.12, 1 - 3 / distance));
}

/** ADR 0007: the room shows a half-arc of 90 degrees either side of a wide view's axis. */
export const OUTLINE_VISIBLE_HALF_ARC_DEG = 90;
export const OUTLINE_SOFT_EDGE_DEG = DEFAULT_SOFT_EDGE_DEG;
export const OUTLINE_PITCH_LIMIT = 0.3;

const RAD = Math.PI / 180;

/**
 * How far the view may turn on a canvas of this aspect. On a wide view the yaw limit is derived so
 * the picture's edge, not its centre, stops at the half-arc: yawLimit = 90 - horizontalFov / 2.
 */
export function gazeLimitFor(view: OutlineViewId, aspect: number): GazeLimit {
  if (!OUTLINE_VIEWS[view].wide || !Number.isFinite(aspect) || aspect <= 0) return GAZE_LIMIT;
  const horizontal = horizontalFovDeg(sceneFovFor(aspect), aspect);
  return { yaw: yawLimitDeg({ visibleHalfArcDeg: OUTLINE_VISIBLE_HALF_ARC_DEG }, horizontal) * RAD, pitch: OUTLINE_PITCH_LIMIT };
}

const STEP = 2 * RAD;

/**
 * Turns the gaze by an angle, easing to nothing over the last 20 degrees before the yaw limit: no
 * snap and no bounce, for a drag, a touch or a key alike. The turn is taken in small steps so a
 * fast sweep meets the same easing as a slow one.
 */
export function turnGaze(gaze: Gaze, yaw: number, pitch: number, limit: GazeLimit): Gaze {
  const soft = Math.min(OUTLINE_SOFT_EDGE_DEG, limit.yaw / RAD);
  let current = gaze;
  let left = yaw;
  const steps = Math.max(1, Math.ceil(Math.abs(yaw) / STEP));
  const pitchStep = pitch / steps;
  for (let index = 0; index < steps; index += 1) {
    const step = Math.sign(left) * Math.min(Math.abs(left), STEP);
    left -= step;
    const scale = edgeScale(current.yaw / RAD, Math.sign(step), limit.yaw / RAD, soft);
    current = dragGaze(current, (step * scale) / GAZE_RADIANS_PER_PIXEL, pitchStep / GAZE_RADIANS_PER_PIXEL, limit);
  }
  return current;
}

/** On a wide view a drag across a phone's width (about 390 px) sweeps a quarter turn. */
export const OUTLINE_WIDE_RADIANS_PER_PIXEL = 0.004;

/** The gaze after a pointer moves `dx`, `dy` pixels: the view follows the finger. */
export function dragLook(gaze: Gaze, dx: number, dy: number, limit: GazeLimit): Gaze {
  const rate = limit.yaw > GAZE_LIMIT.yaw ? OUTLINE_WIDE_RADIANS_PER_PIXEL : GAZE_RADIANS_PER_PIXEL;
  return turnGaze(gaze, dx * rate, dy * rate, limit);
}

/** Keyboard look: radians a second while an arrow key is held. */
export const OUTLINE_KEY_LOOK_RATE = 1.1;
