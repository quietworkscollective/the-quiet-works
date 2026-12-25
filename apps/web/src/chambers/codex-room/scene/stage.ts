import { dragGaze, gazeTarget, type Gaze, type StagePoint } from '../../gaze.ts';
import type { CodexAction, FrameId, CodexRoomState } from '../model.ts';
import type { CodexRoomRig, CameraPose, Vec3 } from './rig-types.ts';

export const CODEX_YAW_LIMIT = Math.PI / 2;
export const CODEX_DRAG_RADIANS_PER_PIXEL = Math.PI / 360;
export const CODEX_ARROW_STEP = Math.PI / 12;

export interface CodexCameraPose {
  readonly position: StagePoint;
  readonly target: StagePoint;
  readonly projection: CameraPose['projection'];
  readonly fov: number;
  readonly orthographicWidth?: number;
  readonly up: Vec3;
  /** Lens shift that puts the optical axis on the rig's principal point, in fractions of the view
   * height (perspective) or width (orthographic). */
  readonly shift: readonly [number, number];
}

export type CodexScreen = 'desktop' | 'phone';

/** The frame sizes the rig's principal points were measured in. */
const AUTHORED_FRAME = { desktop: [1040, 845], phone: [390, 600] } as const;

function lensShift(camera: CameraPose, screen: CodexScreen): readonly [number, number] {
  if (!camera.principalPoint) return [0, 0];
  const [width, height] = AUTHORED_FRAME[screen];
  const span = camera.projection === 'orthographic' ? width : height;
  return [(width / 2 - camera.principalPoint[0]) / span, (height / 2 - camera.principalPoint[1]) / span];
}

export function screenForWidth(width: number): CodexScreen { return width <= 600 ? 'phone' : 'desktop'; }

export function dragCodexLook(start: Gaze, dx: number, dy: number): Gaze {
  return dragGaze(start, dx * CODEX_DRAG_RADIANS_PER_PIXEL / 0.0018, dy * CODEX_DRAG_RADIANS_PER_PIXEL / 0.0018, {
    yaw: CODEX_YAW_LIMIT,
    pitch: 0,
  });
}

export function stepCodexLook(start: Gaze, direction: 'left' | 'right'): Gaze {
  const sign = direction === 'right' ? 1 : -1;
  return { yaw: Math.max(-CODEX_YAW_LIMIT, Math.min(CODEX_YAW_LIMIT, start.yaw + sign * CODEX_ARROW_STEP)), pitch: 0 };
}

/** Codex reducer Escape preserves a sheet frame; otherwise it returns to the station-wide frame. */
export function escapeActionsFor(state: CodexRoomState): readonly CodexAction[] {
  if (state.sheet) return [{ type: 'escape' }];
  return state.yaw === 0 ? [{ type: 'escape' }] : [{ type: 'look', yaw: 0 }, { type: 'escape' }];
}

function stationForFrame(frame: FrameId, state: Pick<CodexRoomState, 'station'>): 'index' | 'binder' | 'frame' {
  if (frame === 'index' || frame === 'binder' || frame === 'frame') return frame;
  return state.station;
}

function cameraIdForFrame(frame: FrameId, state: CodexRoomState): string {
  if (frame === 'index-motion') return 'index';
  if (frame === 'cover-motion' || frame === 'cover-inspection') return 'cover-inspection';
  if (frame === 'leaf-motion') {
    const leaf = state.snapshot.leaf;
    return leaf === 'middle' ? 'leaf-2-evidence' : leaf === 'back' ? 'leaf-3-evidence' : 'leaf-1-evidence';
  }
  if (frame === 'duplicate-motion' || frame === 'comparison') return 'comparison';
  if (frame === 'guard-motion' || frame === 'repair') return 'repair';
  if (frame === 'index-evidence') return 'index-evidence';
  if (frame === 'index-memo') return 'index-memo';
  if (frame === 'leaf-1-evidence') return 'leaf-1-evidence';
  if (frame === 'leaf-2-evidence') return 'leaf-2-evidence';
  if (frame === 'leaf-3-evidence') return 'leaf-3-evidence';
  if (frame === 'schedule') return 'schedule';
  if (frame === 'correction') return 'correction';
  if (frame.startsWith('fit-')) {
    const object = frame.slice(4);
    if (object === 'register') return 'cover-inspection';
    if (object === 'leaf-1') return 'leaf-1-evidence';
    if (object === 'leaf-2') return 'leaf-2-evidence';
    if (object === 'leaf-3') return 'leaf-3-evidence';
    if (object === 'cloth-guard') return 'repair';
    if (object === 'duplicate') return 'comparison';
    return 'index';
  }
  return stationForFrame(frame, state);
}

export function cameraFrameForFeedback(state: CodexRoomState): FrameId {
  const feedback = state.feedback;
  if (!feedback) return state.frame;
  if (feedback.verbId === 'read-index') return 'index-evidence';
  if (feedback.verbId === 'open-register' || feedback.verbId === 'close-register') return 'cover-inspection';
  const verbId = feedback.verbId;
  if (verbId?.startsWith('turn-leaf-') || verbId?.startsWith('read-leaf-')) {
    const number = verbId.slice(-1);
    if (!number) return state.frame;
    return `leaf-${number}-evidence` as FrameId;
  }
  if (feedback.verbId === 'overlay-1976' || feedback.verbId === 'read-comparison') return 'comparison';
  if (feedback.verbId === 'lift-cloth-guard' || feedback.verbId === 'read-repair-note') return 'repair';
  if (feedback.verbId === 'leave') return 'door-motion';
  if (feedback.id === 'station-select') return state.station;
  if (feedback.id === 'object-select' || feedback.id === 'hint-open') return `fit-${state.object}` as FrameId;
  if (feedback.id === 'escape-wide') return state.station;
  return state.frame;
}

export function cameraPoseFor(rig: CodexRoomRig, state: CodexRoomState, screen: CodexScreen, gaze: Gaze, frame = state.frame): CodexCameraPose {
  const station = stationForFrame(frame, state);
  const cameraId = screen === 'phone' && frame === 'index' ? 'arrival' : cameraIdForFrame(frame, state);
  const camera = rig.cameras[cameraId]?.[screen] ?? rig.cameras[station]?.[screen];
  if (!camera) throw new Error(`Codex Room rig is missing camera ${cameraId} for ${screen}`);
  const pose: CodexCameraPose = {
    position: camera.position as StagePoint,
    target: camera.target as StagePoint,
    projection: camera.projection,
    fov: camera.fieldOfViewDegrees ?? 40,
    ...(camera.orthographicWidthMm === undefined ? {} : { orthographicWidth: camera.orthographicWidthMm / 1000 }),
    up: camera.up ?? [0, 1, 0],
    shift: lensShift(camera, screen),
  };
  const settled = cameraId === 'arrival' ? towardsGazeEye(pose, rig.cameras[`turn-${station}`]?.[screen], screen, gaze.yaw) : pose;
  return { ...settled, target: gazeTarget(settled.position, settled.target, gaze) };
}

/** The phone arrival eye stands by the door, where a head turn meets only dark wall. The first part of
 * the turn moves it over the bench, to the station's gaze eye. The other stations already stand there. */
const GAZE_EYE_TURN = Math.PI / 6;

function towardsGazeEye(pose: CodexCameraPose, eye: CameraPose | undefined, screen: CodexScreen, yaw: number): CodexCameraPose {
  const reach = Math.min(1, Math.abs(yaw) / GAZE_EYE_TURN);
  if (!eye || reach === 0) return pose;
  const t = reach * reach * (3 - 2 * reach);
  const mix = (a: Vec3, b: Vec3): StagePoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const shift = lensShift(eye, screen);
  return {
    ...pose,
    position: mix(pose.position, eye.position),
    target: mix(pose.target, eye.target),
    shift: [pose.shift[0] + (shift[0] - pose.shift[0]) * t, pose.shift[1] + (shift[1] - pose.shift[1]) * t],
  };
}

export function easedCameraPose(from: CodexCameraPose, to: CodexCameraPose, progress: number): CodexCameraPose {
  const t = 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 3);
  const mix = (a: Vec3, b: Vec3): StagePoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return {
    position: mix(from.position, to.position), target: mix(from.target, to.target),
    projection: to.projection, fov: from.fov + (to.fov - from.fov) * t,
    ...(to.orthographicWidth === undefined ? {} : { orthographicWidth: (from.orthographicWidth ?? to.orthographicWidth) + (to.orthographicWidth - (from.orthographicWidth ?? to.orthographicWidth)) * t }),
    up: mix(from.up, to.up),
    shift: [from.shift[0] + (to.shift[0] - from.shift[0]) * t, from.shift[1] + (to.shift[1] - from.shift[1]) * t],
  };
}
