import { describe, expect, it } from 'vitest';
import { DOOR } from '../../../chambers/annex-codex/door.ts';
import { DOOR as APARTMENT_DOOR } from '../../../chambers/apartment/door.ts';
import { DOOR as CODEX_DOOR } from '../../../chambers/codex-room/door.ts';
import { buildInterior } from './interior.ts';

describe('Outline Room doorway proxy', () => {
  it('keeps the open doorway warm, readable, and free of the Office teal cue', () => {
    const room = buildInterior(DOOR, 'outline-room');
    expect(Math.max(...room.glow.col)).toBeGreaterThan(0.3);
    expect(room.lamp.triangleCount).toBeGreaterThan(buildInterior(DOOR).lamp.triangleCount + 20);
    for (let index = 0; index < room.glow.col.length; index += 3) {
      expect(room.glow.col[index]).toBeGreaterThanOrEqual(room.glow.col[index + 2] ?? 0);
    }
  });

  it('warms the back wall and shows the task lamp as a light source', () => {
    const room = buildInterior(DOOR, 'outline-room');
    const backWallRed = room.lamp.col[72] ?? 0;
    const backWallBlue = room.lamp.col[74] ?? 0;
    expect(backWallRed).toBeGreaterThan(backWallBlue * 1.2);
    expect(room.glow.pos.some((_, index) => index % 3 === 0 && (room.glow.pos[index] ?? 0) > 0.6 && (room.glow.pos[index + 1] ?? 0) > 2.4)).toBe(true);
    const wallWashVertex = room.glow.pos.findIndex((_, index) => index % 3 === 2 && Math.abs((room.glow.pos[index] ?? 0) + 6.98) < 0.001);
    expect(wallWashVertex).toBeGreaterThanOrEqual(0);
    expect(room.glow.col[wallWashVertex - 2]).toBeGreaterThan(0.35);
  });
});

describe('Apartment doorway proxy', () => {
  it('keeps the floor black, removes generic glow pools, and leaves only a table edge and pendant silhouette', () => {
    const room = buildInterior(APARTMENT_DOOR, 'apartment');
    expect(room.glow.triangleCount).toBe(0);
    expect(room.lamp.triangleCount).toBeGreaterThan(20);
    expect(room.lamp.col.length).toBeGreaterThan(0);
    expect(room.lamp.pos.slice(0, 12).filter((_, index) => index % 3 === 1)).toEqual([0, 0, 0, 0]);
    expect(room.lamp.col.slice(0, 12)).toEqual(Array(12).fill(0));
  });
});

describe('Codex Room doorway proxy', () => {
  it('shows the bench, index and deep shade against a black floor with no generic glow pools', () => {
    const room = buildInterior(CODEX_DOOR, 'codex-room');
    expect(room.glow.triangleCount).toBe(0);
    expect(room.lamp.triangleCount).toBeGreaterThan(35);
    expect(room.lamp.col.slice(0, 12)).toEqual(Array(12).fill(0));
    expect(Math.max(...room.lamp.col)).toBeLessThan(0.2);
  });
});
