import { describe, expect, it } from 'vitest';
import { CODEX_ROOM_LOOK } from './look.ts';

describe('Codex Room finishing look', () => {
  it('uses the restrained grade and bloom with all atmospheric overlays disabled', () => {
    expect(CODEX_ROOM_LOOK.exposure).toBe(1);
    expect(CODEX_ROOM_LOOK.lut).toEqual({ intensity: 0.1, mobileIntensity: 0.1 });
    expect(CODEX_ROOM_LOOK.bloom).toMatchObject({ strength: 0.14, threshold: 1.2 });
    expect(CODEX_ROOM_LOOK.environment.intensity).toBe(0);
    expect(CODEX_ROOM_LOOK.atmosphere).toMatchObject({ heightFog: [], farGlow: { strength: 0 }, cones: { specs: [], maxVisible: 0 }, haze: { amplitude: 0 }, dust: { count: 0 }, budget: { drawCalls: 0, triangles: 0 } });
  });
});
