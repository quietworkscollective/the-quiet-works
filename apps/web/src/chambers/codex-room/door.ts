import { chamberById } from '@tqw/engine';
import type { DoorSpec } from '../../corridor/doorKit.ts';

const chamber = chamberById('codex-room');

/** The Codex Room's timber corridor door with a narrow smoked-glass strip and retracting latch. */
export const DOOR: DoorSpec = {
  family: 'panelled-timber',
  width: 0.85,
  height: 2.15,
  surround: { width: 1.2, height: 2.6 },
  material: { primary: '#302B25', secondary: '#4A4137', metal: '#897044', glazing: 'smoked' },
  leafGlazing: { width: 0.09, height: 0.43, centreX: -0.215, centreY: 1.55, treatment: 'smoked', beadWidth: 0.012 },
  transomGlazing: 'opaque',
  latch: { tongueTravel: 0.008 },
  handle: 'lever',
  topper: 'transom',
  plaque: {
    text: chamber.plaque,
    ...(chamber.plaqueSubtitle ? { subtitle: chamber.plaqueSubtitle } : {}),
  },
  transomBracing: 'diagonal',
  spill: { kelvin: 3200, colour: '#DDD5C8' },
  swingDeg: 65,
  character: {
    note: 'Dark stained oak with a shallow panel rubbed smooth beside the brass lever.',
    roughness: 0.68,
    frame: 'retained-oak',
    lock: 'lever',
    lamp: { kelvin: 3200, strength: 0.2 },
    history: 'polished',
    exposure: 0.02,
    marks: [],
    motif: 'inset-panels',
    joineryEasing: { member: 0.0025, bead: 0.0015 },
  },
};
