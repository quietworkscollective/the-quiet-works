import { describe, expect, it } from 'vitest';
import rigSource from '../rig.json';
import type { CodexRoomRig } from './rig-types.ts';
import { assertCodexLightingContract, codexFloorPasses, CODEX_ROOM_LIGHTING } from './lighting.ts';

const rig = rigSource as unknown as CodexRoomRig;

describe('Codex Room lighting', () => {
  it('keeps runtime lights, hemisphere fill and visible cones disabled', () => {
    expect(() => assertCodexLightingContract(rig)).not.toThrow();
    expect(CODEX_ROOM_LIGHTING).toMatchObject({ runtimeLights: 0, hemisphereFill: false, ambientFill: false, visibleCones: false, environmentStart: 0, environmentMaximum: 0.012 });
    expect(rig.lighting.runtimeLights).toEqual([]);
  });

  it('requires a nonempty floor sample and a median at or below five', () => {
    expect(codexFloorPasses({ floorPixels: 0, floorMedian: null })).toBe(false);
    expect(codexFloorPasses({ floorPixels: 1, floorMedian: 5 })).toBe(true);
    expect(codexFloorPasses({ floorPixels: 10, floorMedian: 5.1 })).toBe(false);
  });
});
