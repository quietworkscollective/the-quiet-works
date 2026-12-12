import { describe, expect, it } from 'vitest';
import { GAZE_LIMIT, LEVEL_GAZE } from '../gaze.ts';
import { LookControl } from './look.ts';
import { gazeLimitFor } from './stage.ts';

const DESK = 1040 / 844;

describe('looking around from a view', () => {
  it('a held arrow key turns the view to the edge of the arc and stops there', () => {
    const look = new LookControl('bench', DESK);
    const limit = gazeLimitFor('bench', DESK);
    look.key(1, 0, true);
    let previous = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      expect(look.step(1 / 60)).toBe(true);
      expect(look.gaze.yaw).toBeGreaterThanOrEqual(previous);
      expect(look.gaze.yaw).toBeLessThanOrEqual(limit.yaw);
      previous = look.gaze.yaw;
    }
    expect(limit.yaw - look.gaze.yaw).toBeLessThan(0.02);
    look.key(1, 0, false);
    expect(look.step(1 / 60)).toBe(false);
  });

  it('a drag and a key meet the same limit', () => {
    const dragged = new LookControl('bench', DESK);
    for (let move = 0; move < 500; move += 1) dragged.drag(-10, 0);
    const keyed = new LookControl('bench', DESK);
    keyed.key(-1, 0, true);
    for (let frame = 0; frame < 900; frame += 1) keyed.step(1 / 60);
    expect(dragged.gaze.yaw).toBeCloseTo(keyed.gaze.yaw, 2);
    expect(dragged.gaze.yaw).toBeGreaterThanOrEqual(-gazeLimitFor('bench', DESK).yaw);
  });

  it('starts level at a new view, holds level while the camera travels, and keeps a close view to a small glance', () => {
    const look = new LookControl('bench', DESK);
    look.drag(200, 40);
    expect(look.gaze).not.toEqual(LEVEL_GAZE);
    look.rest('drawer', false, DESK);
    expect(look.gaze).toEqual(LEVEL_GAZE);
    look.drag(200, 0);
    expect(look.gaze).toEqual(LEVEL_GAZE);
    look.rest('drawer', true, DESK);
    for (let move = 0; move < 300; move += 1) look.drag(20, 0);
    expect(look.gaze.yaw).toBeLessThanOrEqual(GAZE_LIMIT.yaw);
    expect(look.gaze.yaw).toBeGreaterThan(GAZE_LIMIT.yaw * 0.9);
  });

  it('lets go of every key when asked', () => {
    const look = new LookControl('bench', DESK);
    look.key(1, 1, true);
    look.releaseKeys();
    expect(look.step(1 / 60)).toBe(false);
  });
});
