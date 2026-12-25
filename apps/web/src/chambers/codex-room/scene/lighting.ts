import type { CodexRoomRig } from './rig-types.ts';

export const CODEX_ROOM_LIGHTING = Object.freeze({
  runtimeLights: 0,
  hemisphereFill: false,
  ambientFill: false,
  visibleCones: false,
  exposure: 1,
  grade: 0.1,
  environmentStart: 0,
  environmentMaximum: 0.012,
  bloom: 0.14,
  bloomThreshold: 1.2,
  fog: false,
  haze: false,
  dust: false,
  windowEmission: 0,
  paperEmission: 0,
});

export function codexFloorPasses(metrics: { readonly floorPixels: number; readonly floorMedian: number | null }): boolean {
  return metrics.floorPixels > 0 && metrics.floorMedian !== null && metrics.floorMedian <= 5;
}

export function assertCodexLightingContract(rig: CodexRoomRig): void {
  if (rig.lighting.runtimeLights.length !== 0) throw new Error('Codex Room runtime light inventory must remain empty');
  if (rig.lighting.environmentIntensity > CODEX_ROOM_LIGHTING.environmentMaximum) throw new Error('Codex Room environment exceeds its authored ceiling');
}
