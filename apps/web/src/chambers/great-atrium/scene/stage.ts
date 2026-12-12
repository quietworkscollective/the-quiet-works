import { DEFAULT_SOFT_EDGE_DEG, edgeScale, horizontalFovDeg, yawLimitDeg } from '../../../firstPerson/stage.ts';
import { dragGaze, GAZE_LIMIT, GAZE_RADIANS_PER_PIXEL, type Gaze, type GazeLimit, type StagePoint } from '../../gaze.ts';
import { isWideView, type AtriumViewId } from '../views.ts';

/**
 * The Great Atrium's fixed stage (ADR 0007): the arc a visitor may look across from a view, and the
 * route the camera takes between views. Points are the scene's own right-handed metres, Y up.
 */
export interface CameraPose {
  readonly position: StagePoint;
  readonly target: StagePoint;
  /** Vertical field of view, degrees. */
  readonly fov: number;
}

/** Travel between two views. */
export const ATRIUM_VIEW_MS = 600;

export function easeInOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function mix(a: StagePoint, b: StagePoint, t: number): StagePoint {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * The camera's route between two poses. The hall is open floor between the stations, with the table
 * and its lamps standing in it, so a route rises a little at its middle and clears them: the lift is
 * a share of the distance travelled.
 */
export function travelPose(from: CameraPose, to: CameraPose, t: number): CameraPose {
  const eased = easeInOut(t);
  const position = mix(from.position, to.position, eased);
  const span = Math.hypot(to.position[0] - from.position[0], to.position[1] - from.position[1], to.position[2] - from.position[2]);
  const lift = Math.min(0.35, span * 0.08) * Math.sin(Math.PI * eased);
  return {
    position: [position[0], position[1] + lift, position[2]],
    target: mix(from.target, to.target, eased),
    fov: from.fov + (to.fov - from.fov) * eased,
  };
}

/** ADR 0007: the room shows a half-arc of 90 degrees either side of the arrival view's axis. */
export const ATRIUM_VISIBLE_HALF_ARC_DEG = 90;
export const ATRIUM_SOFT_EDGE_DEG = DEFAULT_SOFT_EDGE_DEG;
export const ATRIUM_PITCH_LIMIT = 0.3;

const RAD = Math.PI / 180;

/**
 * How far the view may turn on a canvas of this aspect at this vertical field of view. On the wide
 * view the yaw limit is derived so the picture's edge, not its centre, stops at the half-arc:
 * yawLimit = 90 - horizontalFov / 2. A close view keeps the shared small glance.
 */
export function gazeLimitFor(view: AtriumViewId, fov: number, aspect: number): GazeLimit {
  if (!isWideView(view) || !Number.isFinite(aspect) || aspect <= 0 || !(fov > 0)) return GAZE_LIMIT;
  const horizontal = horizontalFovDeg(fov, aspect);
  return { yaw: yawLimitDeg({ visibleHalfArcDeg: ATRIUM_VISIBLE_HALF_ARC_DEG }, horizontal) * RAD, pitch: ATRIUM_PITCH_LIMIT };
}

const STEP = 2 * RAD;

/**
 * Turns the gaze by an angle, easing to nothing over the last 20 degrees before the yaw limit: no
 * snap and no bounce, for a drag, a touch or a key alike. The turn is taken in small steps so a
 * fast sweep meets the same easing as a slow one.
 */
export function turnGaze(gaze: Gaze, yaw: number, pitch: number, limit: GazeLimit): Gaze {
  const soft = Math.min(ATRIUM_SOFT_EDGE_DEG, limit.yaw / RAD);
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

/** On the wide view a drag across a phone's width (about 390 px) sweeps a quarter turn. */
export const ATRIUM_WIDE_RADIANS_PER_PIXEL = 0.004;

/** The gaze after a pointer moves `dx`, `dy` pixels: the view follows the finger. */
export function dragLook(gaze: Gaze, dx: number, dy: number, limit: GazeLimit): Gaze {
  const rate = limit.yaw > GAZE_LIMIT.yaw ? ATRIUM_WIDE_RADIANS_PER_PIXEL : GAZE_RADIANS_PER_PIXEL;
  return turnGaze(gaze, dx * rate, dy * rate, limit);
}

/** Keyboard look: radians a second while an arrow key is held. */
export const ATRIUM_KEY_LOOK_RATE = 1.1;
