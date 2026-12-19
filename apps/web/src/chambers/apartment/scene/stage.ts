import { dragGaze, gazeTarget, type Gaze, type StagePoint } from '../../gaze.ts';
import type { FrameId } from '../model.ts';
import type { StationId } from '../contract.ts';
import type { ApartmentRig, CameraFrame, Screen, Vec3 } from './rig-types.ts';

export const APARTMENT_YAW_LIMIT = Math.PI / 2;
export const APARTMENT_PITCH_LIMIT = 0;
export const APARTMENT_DRAG_RADIANS_PER_PIXEL = Math.PI / 720;
export const APARTMENT_ARROW_STEP = Math.PI / 12;
export const APARTMENT_TEST_CAMERA_MS = 420;
export const APARTMENT_PHONE_REVEAL_HORIZONTAL_OFFSET = 0.025;

export interface ApartmentCameraPose {
  readonly position: StagePoint;
  readonly target: StagePoint;
  readonly fov: number;
}

export interface ProjectedBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function fovForProjectedBounds(fov: number, bounds: ProjectedBounds, width: number, height: number, margin = 0.08): number {
  if (!(fov > 0 && fov < 180) || !(width > 0 && height > 0) || !(margin >= 0 && margin < 0.5)) return fov;
  const projectedWidth = bounds.right - bounds.left;
  const projectedHeight = bounds.bottom - bounds.top;
  if (!(projectedWidth > 0 && projectedHeight > 0)) return fov;
  const scale = Math.min(width * (1 - 2 * margin) / projectedWidth, height * (1 - 2 * margin) / projectedHeight);
  if (!(scale > 0) || !Number.isFinite(scale)) return fov;
  return 2 * Math.atan(Math.tan(fov * Math.PI / 360) / scale) * 180 / Math.PI;
}

export function dragApartmentLook(start: Gaze, dx: number, dy: number): Gaze {
  const sharedPixels = 0.0018;
  return dragGaze(start, dx * APARTMENT_DRAG_RADIANS_PER_PIXEL / sharedPixels, dy * APARTMENT_DRAG_RADIANS_PER_PIXEL / sharedPixels, {
    yaw: APARTMENT_YAW_LIMIT,
    pitch: APARTMENT_PITCH_LIMIT,
  });
}

export function stepApartmentLook(start: Gaze, direction: 'left' | 'right'): Gaze {
  const directionSign = direction === 'right' ? 1 : -1;
  return {
    yaw: Math.max(-APARTMENT_YAW_LIMIT, Math.min(APARTMENT_YAW_LIMIT, start.yaw + directionSign * APARTMENT_ARROW_STEP)),
    pitch: 0,
  };
}

function stationForFrame(frame: FrameId, fallback: StationId): StationId {
  if (frame === 'table' || frame === 'kitchen' || frame === 'entry-sofa') return frame;
  return fallback;
}

export function cameraFrameFor(rig: ApartmentRig, frame: FrameId, fallback: StationId, screen: Screen): CameraFrame {
  if (frame === 'transmitter-reveal' || frame === 'saucer-reveal') return rig.reveals[frame][screen];
  if (frame.startsWith('fit-')) return rig.fitFrames[frame]?.[screen] ?? rig.cameras[stationForFrame(frame, fallback)][screen];
  return rig.cameras[stationForFrame(frame, fallback)][screen];
}

export function cameraPoseFor(rig: ApartmentRig, frame: FrameId, fallback: StationId, screen: Screen, gaze: Gaze): ApartmentCameraPose {
  const source = cameraFrameFor(rig, frame, fallback, screen);
  const revealOffset = frame === 'transmitter-reveal' && screen === 'phone' ? APARTMENT_PHONE_REVEAL_HORIZONTAL_OFFSET : 0;
  const position: StagePoint = [source.position[0] - revealOffset, source.position[1], source.position[2]];
  const target: StagePoint = [source.target[0] - revealOffset, source.target[1], source.target[2]];
  return { position, target: gazeTarget(position, target, gaze), fov: source.fieldOfViewDegrees };
}

export function easedCameraPose(from: ApartmentCameraPose, to: ApartmentCameraPose, progress: number): ApartmentCameraPose {
  const t = 1 - Math.pow(1 - Math.min(1, Math.max(0, progress)), 3);
  const mix = (a: Vec3, b: Vec3): StagePoint => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return { position: mix(from.position, to.position), target: mix(from.target, to.target), fov: from.fov + (to.fov - from.fov) * t };
}
