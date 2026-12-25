import { APARTMENT_LOOK } from '../../../look/profiles.ts';
import type { LookProfile } from '../../../look/profiles.ts';

/**
 * The shared look stack currently types its profile ids without codex-room. Reuse its proven
 * zero-air finish values while replacing every room-facing number and disabling its atmosphere.
 */
export const CODEX_ROOM_LOOK: LookProfile = Object.freeze({
  ...APARTMENT_LOOK,
  // Screen-space occlusion assumes a perspective camera: in the orthographic evidence views it breaks
  // into blocks over the paper. The baked light already carries the room's contact shadows.
  ao: { ...APARTMENT_LOOK.ao, radius: 0.12, intensity: 0, tint: '#7A5A3A' },
  bloom: { strength: 0.14, radius: 0.2, levels: 2, threshold: 1.2, mobile: { enabled: false, scale: 0.5 } },
  lut: { intensity: 0.1, mobileIntensity: 0.1 },
  vignette: { amount: 0, inner: 0.56 },
  grain: { amount: 0 },
  exposure: 1,
  environment: { intensity: 0, ceilingKelvin: 3500, windowKelvin: 6500, windowWeight: 0, floorBounceWeight: 0 },
  atmosphere: {
    ...APARTMENT_LOOK.atmosphere,
    heightFog: [],
    farGlow: { ...APARTMENT_LOOK.atmosphere.farGlow, strength: 0 },
    cones: { specs: [], maxVisible: 0 },
    haze: { ...APARTMENT_LOOK.atmosphere.haze, amplitude: 0, drift: 0 },
    dust: { ...APARTMENT_LOOK.atmosphere.dust, count: 0, drift: 0 },
    budget: { drawCalls: 0, triangles: 0 },
  },
});
