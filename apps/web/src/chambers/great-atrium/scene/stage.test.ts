import { describe, expect, it } from 'vitest';
import { GAZE_LIMIT, LEVEL_GAZE } from '../../gaze.ts';
import { atriumViewId, isWideView } from '../views.ts';
import { LookControl } from './look.ts';
import { ATRIUM_PITCH_LIMIT, ATRIUM_WIDE_RADIANS_PER_PIXEL, dragLook, gazeLimitFor, travelPose, turnGaze } from './stage.ts';

const RAD = Math.PI / 180;
const DESK = 1040 / 844;
const horizontal = (fov: number, aspect: number) => 2 * Math.atan(Math.tan((fov * RAD) / 2) * aspect);

describe('Great Atrium stage', () => {
  it('lets the arrival view turn until the picture\'s edge reaches a quarter turn, on any canvas', () => {
    for (const [fov, aspect] of [[48, DESK], [64, 390 / 600], [48, 16 / 9]] as const) {
      const limit = gazeLimitFor('table', fov, aspect);
      expect(limit.yaw).toBeCloseTo(Math.PI / 2 - horizontal(fov, aspect) / 2, 9);
      expect(limit.pitch).toBe(ATRIUM_PITCH_LIMIT);
      // Seen in all: the turn either way plus the picture's own width is a half-circle.
      expect((2 * limit.yaw + horizontal(fov, aspect)) / RAD).toBeCloseTo(180, 6);
    }
  });

  it('keeps the shared small glance at the stations and close views', () => {
    for (const view of ['low-arm', 'repair-anchor', 'bench', 'inspection-documents', 'cover-pivot', 'low-arm-stop', 'repair-cuts'] as const) {
      expect(isWideView(view)).toBe(false);
      expect(gazeLimitFor(view, 48, DESK)).toBe(GAZE_LIMIT);
    }
  });

  it('eases a turn to nothing over the last twenty degrees and never passes the limit', () => {
    const limit = gazeLimitFor('table', 48, DESK);
    // Far from the edge a turn is taken whole.
    expect(turnGaze(LEVEL_GAZE, 10 * RAD, 0, limit).yaw).toBeCloseTo(10 * RAD, 9);
    // Inside the soft edge the same turn goes less far, and less again nearer the limit.
    const early = turnGaze({ yaw: limit.yaw - 18 * RAD, pitch: 0 }, 4 * RAD, 0, limit).yaw - (limit.yaw - 18 * RAD);
    const late = turnGaze({ yaw: limit.yaw - 6 * RAD, pitch: 0 }, 4 * RAD, 0, limit).yaw - (limit.yaw - 6 * RAD);
    expect(early).toBeLessThan(4 * RAD);
    expect(late).toBeLessThan(early);
    expect(late).toBeGreaterThan(0);
    // A sweep far past the edge stops at it, either way, and turning back is unhindered.
    for (const direction of [1, -1]) {
      let gaze = LEVEL_GAZE;
      for (let pass = 0; pass < 6; pass += 1) gaze = dragLook(gaze, direction * 800, 0, limit);
      expect(Math.abs(gaze.yaw)).toBeLessThanOrEqual(limit.yaw);
      expect(Math.abs(gaze.yaw)).toBeGreaterThan(limit.yaw - 1 * RAD);
      const back = turnGaze(gaze, -direction * 5 * RAD, 0, limit);
      expect(Math.abs(back.yaw)).toBeCloseTo(Math.abs(gaze.yaw) - 5 * RAD, 9);
    }
  });

  it('turns a wide view a quarter turn for a drag across a phone', () => {
    const limit = gazeLimitFor('table', 64, 390 / 600);
    expect(dragLook(LEVEL_GAZE, 100, 0, limit).yaw).toBeCloseTo(100 * ATRIUM_WIDE_RADIANS_PER_PIXEL, 9);
  });

  it('carries the camera between two poses, rising a little on the way, and arrives exactly', () => {
    const from = { position: [0, 1.7, 0.8], target: [0, 0.95, -3.5], fov: 48 } as const;
    const to = { position: [-1.35, 2.05, -3.45], target: [-3.2, 0.85, -3.45], fov: 46 } as const;
    expect(travelPose(from, to, 0)).toEqual(from);
    expect(travelPose(from, to, 1)).toEqual(to);
    const mid = travelPose(from, to, 0.5);
    expect(mid.position[1]).toBeGreaterThan((from.position[1] + to.position[1]) / 2);
    expect(mid.fov).toBeCloseTo(47, 9);
  });

  it('names the view a frame rests at', () => {
    const rest = { leather: 'folded', spare: 'sewn' } as const;
    expect(atriumViewId({ station: 'inspection-table', object: null }, rest)).toBe('table');
    expect(atriumViewId({ station: 'inspection-table', object: 'bracket' }, rest)).toBe('inspection-documents');
    expect(atriumViewId({ station: 'low-arm', object: 'low-arm' }, rest)).toBe('low-arm');
    expect(atriumViewId({ station: 'low-arm', object: 'low-arm' }, { ...rest, leather: 'exposed' })).toBe('low-arm-stop');
    expect(atriumViewId({ station: 'bench', object: 'bench-note' }, rest)).toBe('bench');
  });
});

describe('Great Atrium look control', () => {
  it('turns with a drag and with a held arrow key, inside the view\'s arc', () => {
    const look = new LookControl('table', 48, DESK);
    look.drag(50, 0);
    expect(look.gaze.yaw).toBeCloseTo(50 * ATRIUM_WIDE_RADIANS_PER_PIXEL, 9);
    look.level();
    look.key(1, 0, true);
    expect(look.step(0.05)).toBe(true);
    expect(look.gaze.yaw).toBeGreaterThan(0);
    look.key(1, 0, false);
    expect(look.step(0.05)).toBe(false);
    for (let frame = 0; frame < 400; frame += 1) { look.key(-1, 0, true); look.step(0.05); }
    expect(look.gaze.yaw).toBeGreaterThanOrEqual(-look.limit.yaw);
    expect(look.gaze.yaw).toBeLessThan(-look.limit.yaw + 1 * RAD);
  });

  it('starts level at a new view and does not turn while the camera travels', () => {
    const look = new LookControl('table', 48, DESK);
    look.drag(200, 40);
    expect(look.isLevel).toBe(false);
    look.rest('low-arm', false, 46, DESK);
    expect(look.isLevel).toBe(true);
    look.drag(200, 0);
    look.key(1, 0, true);
    expect(look.step(0.05)).toBe(false);
    expect(look.isLevel).toBe(true);
    look.rest('low-arm', true, 46, DESK);
    look.drag(20, 0);
    expect(look.gaze.yaw).toBeGreaterThan(0);
    expect(look.limit).toBe(GAZE_LIMIT);
  });
});
