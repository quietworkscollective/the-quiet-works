import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import rigSource from '../rig.json';
import { initialState } from '../model.ts';
import type { CodexRoomRig } from './rig-types.ts';
import { codexCamera } from './scene-model.ts';
import { cameraPoseFor, easedCameraPose } from './stage.ts';

const rig = rigSource as unknown as CodexRoomRig;
const level = { yaw: 0, pitch: 0 };

/** Where a world point lands, as pixels from the top-left of the viewport. */
function pixel(camera: OrthographicCamera | PerspectiveCamera, point: Vector3, width: number, height: number) {
  const ndc = point.clone().project(camera);
  return { x: (ndc.x + 1) * width / 2, y: (1 - ndc.y) * height / 2 };
}

describe('Codex Room framing', () => {
  it.each([[1440, 704], [390, 600]])('draws a square on the paper as a square at %i by %i', (width, height) => {
    const pose = cameraPoseFor(rig, initialState(), width <= 600 ? 'phone' : 'desktop', level, 'index-evidence');
    const camera = new OrthographicCamera(-0.3, 0.3, 0.3, -0.3, 0.01, 60);
    codexCamera(camera, pose, { width, height });
    const centre = new Vector3(...pose.target);
    const across = new Vector3(0.1, 0, 0).applyQuaternion(camera.quaternion).add(centre);
    const up = new Vector3(0, 0.1, 0).applyQuaternion(camera.quaternion).add(centre);
    const origin = pixel(camera, centre, width, height);
    expect(pixel(camera, across, width, height).x - origin.x).toBeCloseTo(origin.y - pixel(camera, up, width, height).y, 3);
  });

  it('places the optical axis on the authored principal point', () => {
    const pose = cameraPoseFor(rig, initialState(), 'desktop', level, 'index');
    const camera = new PerspectiveCamera(40, 1040 / 845, 0.01, 60);
    codexCamera(camera, pose, { width: 1040, height: 845 });
    const [x, y] = rig.cameras['index']?.desktop.principalPoint ?? [0, 0];
    const axis = pixel(camera, new Vector3(...pose.target), 1040, 845);
    expect(axis.x).toBeCloseTo(x, 3);
    expect(axis.y).toBeCloseTo(y, 3);
  });

  it.each([['phone', 'index', 'turn-index'], ['phone', 'binder', 'binder'], ['desktop', 'frame', 'frame']] as const)('turns the head over the bench on %s at the %s station', (screen, station, camera) => {
    const state = { ...initialState(), station, frame: station };
    const eye = rig.cameras[camera]?.[screen].position ?? [0, 0, 0];
    const turned = cameraPoseFor(rig, state, screen, { yaw: Math.PI / 2, pitch: 0 }).position;
    turned.forEach((value, axis) => expect(value).toBeCloseTo(eye[axis] ?? 0, 6));
    const slight = cameraPoseFor(rig, state, screen, { yaw: 0.001, pitch: 0 }).position;
    const rest = cameraPoseFor(rig, state, screen, level).position;
    slight.forEach((value, axis) => expect(value).toBeCloseTo(rest[axis] ?? 0, 3));
  });

  it('eases the lens shift with the rest of the pose', () => {
    const from = cameraPoseFor(rig, initialState(), 'desktop', level, 'index');
    const to = cameraPoseFor(rig, initialState(), 'desktop', level, 'binder');
    expect(easedCameraPose(from, to, 0).shift).toEqual(from.shift);
    expect(easedCameraPose(from, to, 1).shift[1]).toBeCloseTo(to.shift[1]);
  });
});
