import { describe, expect, it } from 'vitest';
import { horizontalFovDeg } from '../../firstPerson/stage.ts';
import { GAZE_LIMIT, LEVEL_GAZE } from '../gaze.ts';
import {
  dragLook, gazeLimitFor, OUTLINE_SOFT_EDGE_DEG, OUTLINE_VIEWS, OUTLINE_VISIBLE_HALF_ARC_DEG, sceneDollyFor, sceneFovFor, sceneLiftFor, travelPose, turnGaze,
} from './stage.ts';

const DEG = Math.PI / 180;
const DESK = 1040 / 844;
const PHONE = 390 / 657;

describe('the Outline Room stage', () => {
  it('derives the yaw limit so the picture edge stops at a quarter turn either side', () => {
    for (const aspect of [DESK, PHONE, 16 / 9, 1]) {
      const horizontal = horizontalFovDeg(sceneFovFor(aspect), aspect);
      const limit = gazeLimitFor('bench', aspect);
      expect(limit.yaw / DEG).toBeCloseTo(OUTLINE_VISIBLE_HALF_ARC_DEG - horizontal / 2, 9);
      // What is seen in all, edge to edge, is the half-circle: 180 degrees.
      expect(2 * (limit.yaw / DEG + horizontal / 2)).toBeCloseTo(180, 9);
    }
    expect(gazeLimitFor('bench', DESK).yaw / DEG).toBeCloseTo(61.25, 1);
    expect(gazeLimitFor('bench', PHONE).yaw / DEG).toBeCloseTo(72, 0);
  });

  it('keeps the shared small glance at a close view', () => {
    expect(gazeLimitFor('drawer', DESK)).toEqual(GAZE_LIMIT);
    expect(gazeLimitFor('boat', PHONE)).toEqual(GAZE_LIMIT);
    expect(gazeLimitFor('hood', DESK).yaw).toBeGreaterThan(1);
  });

  it('turns freely far from the limit and eases to nothing over the last 20 degrees', () => {
    const limit = gazeLimitFor('bench', DESK);
    const step = 1 * DEG;
    expect(turnGaze(LEVEL_GAZE, step, 0, limit).yaw).toBeCloseTo(step, 9);
    const soft = OUTLINE_SOFT_EDGE_DEG * DEG;
    const inside = { yaw: limit.yaw - soft / 2, pitch: 0 };
    const eased = turnGaze(inside, step, 0, limit).yaw - inside.yaw;
    expect(eased).toBeGreaterThan(0);
    expect(eased).toBeLessThan(step * 0.75);
    const nearer = { yaw: limit.yaw - soft / 8, pitch: 0 };
    expect(turnGaze(nearer, step, 0, limit).yaw - nearer.yaw).toBeLessThan(eased);
  });

  it('never passes the limit, never snaps, and turns back at full speed', () => {
    const limit = gazeLimitFor('bench', DESK);
    let gaze = LEVEL_GAZE;
    let previous = 0;
    let largest = 0;
    for (let move = 0; move < 400; move += 1) {
      gaze = dragLook(gaze, 12, 0, limit);
      expect(gaze.yaw).toBeGreaterThanOrEqual(previous);
      expect(gaze.yaw).toBeLessThanOrEqual(limit.yaw);
      largest = Math.max(largest, gaze.yaw - previous);
      previous = gaze.yaw;
    }
    // The approach closes on the limit without ever jumping to it.
    expect(limit.yaw - gaze.yaw).toBeLessThan(1 * DEG);
    expect(largest).toBeLessThan(3 * DEG);
    const back = turnGaze(gaze, -2 * DEG, 0, limit);
    expect(gaze.yaw - back.yaw).toBeCloseTo(2 * DEG, 9);
    // The same holds to the right.
    let right = LEVEL_GAZE;
    for (let move = 0; move < 400; move += 1) right = dragLook(right, -12, 0, limit);
    expect(right.yaw).toBeGreaterThanOrEqual(-limit.yaw);
    expect(right.yaw).toBeLessThan(-limit.yaw + 1 * DEG);
  });

  it('holds pitch inside its own limit', () => {
    const limit = gazeLimitFor('bench', DESK);
    expect(dragLook(LEVEL_GAZE, 0, 10_000, limit).pitch).toBe(limit.pitch);
    expect(dragLook(LEVEL_GAZE, 0, -10_000, limit).pitch).toBe(-limit.pitch);
  });

  it('widens the field of view on a tall canvas and keeps the authored one on a wide canvas', () => {
    expect(sceneFovFor(DESK)).toBe(48);
    expect(sceneFovFor(PHONE)).toBeGreaterThan(48);
    expect(sceneFovFor(PHONE)).toBeLessThanOrEqual(78);
    expect(sceneLiftFor(DESK)).toBe(0);
    expect(sceneLiftFor(PHONE)).toBeGreaterThan(0);
    expect(sceneDollyFor(DESK, 3.4)).toBe(0);
    expect(sceneDollyFor(PHONE, 3.4)).toBeGreaterThan(0);
    expect(sceneDollyFor(PHONE, 3.4)).toBeLessThanOrEqual(0.12);
    expect(sceneDollyFor(PHONE, 2.7)).toBe(0);
    expect(sceneDollyFor(PHONE, 0.8)).toBe(0);
  });

  it('travels between views from one pose to the other, rising over the bench on the way', () => {
    const from = OUTLINE_VIEWS.bench;
    const to = OUTLINE_VIEWS.drawer;
    expect(travelPose(from, to, 0).position).toEqual(from.position);
    const end = travelPose(from, to, 1);
    end.position.forEach((value, axis) => expect(value).toBeCloseTo(to.position[axis] ?? 0, 9));
    const middle = travelPose(from, to, 0.5);
    expect(middle.position[1]).toBeGreaterThan((from.position[1] + to.position[1]) / 2);
  });

  it('keeps every view inside the room and facing away from the entry wall', () => {
    for (const view of Object.values(OUTLINE_VIEWS)) {
      expect(Math.abs(view.position[0])).toBeLessThan(3.2);
      expect(view.position[1]).toBeGreaterThan(0.3);
      expect(view.position[1]).toBeLessThan(3.2);
      // Depth grows as stage z falls: the target is always deeper into the room than the eye.
      expect(view.target[2]).toBeLessThan(view.position[2]);
    }
  });
});
