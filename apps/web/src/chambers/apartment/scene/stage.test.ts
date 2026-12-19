import { describe, expect, it } from 'vitest';
import { APARTMENT_ARROW_STEP, APARTMENT_DRAG_RADIANS_PER_PIXEL, APARTMENT_PHONE_REVEAL_HORIZONTAL_OFFSET, APARTMENT_YAW_LIMIT, cameraPoseFor, dragApartmentLook, easedCameraPose, fovForProjectedBounds, stepApartmentLook } from './stage.ts';
import { fixtureRig } from './__fixtures__/rig.ts';

describe('Apartment stage and gaze', () => {
  it('keeps the shared center heading and turns exactly a quarter degree per CSS pixel', () => {
    const turned = dragApartmentLook({ yaw: 0, pitch: 0 }, 40, 8);
    expect(turned.yaw).toBeCloseTo(40 * APARTMENT_DRAG_RADIANS_PER_PIXEL, 10);
    expect(turned.pitch).toBe(0);
    expect(dragApartmentLook({ yaw: 1.5, pitch: 0 }, 80, 0).yaw).toBe(APARTMENT_YAW_LIMIT);
    expect(dragApartmentLook({ yaw: -1.5, pitch: 0 }, -80, 0).yaw).toBe(-APARTMENT_YAW_LIMIT);
  });

  it('turns by fifteen degrees for each arrow press without pitching', () => {
    expect(APARTMENT_ARROW_STEP).toBeCloseTo(Math.PI / 12, 12);
    expect(stepApartmentLook({ yaw: 0, pitch: 0 }, 'left')).toEqual({ yaw: -APARTMENT_ARROW_STEP, pitch: 0 });
    expect(stepApartmentLook({ yaw: Math.PI / 2 - 0.01, pitch: 0 }, 'right').yaw).toBe(Math.PI / 2);
  });

  it('uses the synthetic rig camera frames for station and Test reveal compositions', () => {
    expect(cameraPoseFor(fixtureRig, 'table', 'table', 'phone', { yaw: 0, pitch: 0 }).position).toEqual([0, 1.5, 2.2]);
    expect(cameraPoseFor(fixtureRig, 'transmitter-reveal', 'table', 'desktop', { yaw: 0, pitch: 0 }).fov).toBe(48);
    const phoneReveal = cameraPoseFor(fixtureRig, 'transmitter-reveal', 'table', 'phone', { yaw: 0, pitch: 0 });
    expect(phoneReveal.position[0]).toBeCloseTo(fixtureRig.reveals['transmitter-reveal'].phone.position[0]! - APARTMENT_PHONE_REVEAL_HORIZONTAL_OFFSET, 12);
    expect(phoneReveal.target[0]).toBeCloseTo(fixtureRig.reveals['transmitter-reveal'].phone.target[0]! - APARTMENT_PHONE_REVEAL_HORIZONTAL_OFFSET, 12);
  });

  it('eases a reveal camera on the cubic curve while keeping the endpoints fixed', () => {
    const from = { position: [0, 0, 0] as const, target: [0, 0, -1] as const, fov: 48 };
    const to = { position: [10, 2, 0] as const, target: [1, 1, -1] as const, fov: 24 };
    expect(easedCameraPose(from, to, 0)).toEqual(from);
    expect(easedCameraPose(from, to, 1)).toEqual(to);
    expect(easedCameraPose(from, to, 0.5).position[0]).toBeCloseTo(8.75, 8);
  });

  it('fits the measured reveal envelope to the scene band with the required edge clearance', () => {
    const bounds = { left: 120, top: 100, right: 920, bottom: 700 };
    const fov = fovForProjectedBounds(72, bounds, 1000, 800);
    const scale = Math.tan(72 * Math.PI / 360) / Math.tan(fov * Math.PI / 360);
    expect(fov).toBeLessThan(72);
    expect((bounds.right - bounds.left) * scale).toBeCloseTo(840, 8);
    expect((bounds.bottom - bounds.top) * scale).toBeLessThanOrEqual(672);
    expect(fovForProjectedBounds(72, bounds, 1000, 800, 0.08)).toBe(fov);
  });

});
