import { chamberById } from '@tqw/engine';
import type { DoorSpec } from '../../corridor/doorKit.ts';

/** Tall ceremonial double doors in bronze and glass, with slack chain parked on one leaf. */
export const DOOR: DoorSpec = {
  family: 'ceremonial-double',
  width: 2.0,
  height: 3.1,
  // Statuary bronze, kept bright where hands go: its own finish, not the corridor's teal (issue #22).
  material: { primary: '#2B241D', secondary: '#6E5634', metal: '#897044', glazing: 'clear' },
  handle: 'ring-pull',
  topper: 'transom',
  plaque: { text: chamberById('great-atrium').plaque, code: 'WORKS 00' },
  spill: { kelvin: 3100, colour: '#FFD7A0' },
  closure: 'chain',
  character: {
    note: 'Bronze double doors with one slack chain looped beneath the left ring pull.',
    roughness: 0.5,
    frame: 'ceremonial-double',
    lock: 'rim-lock',
    lamp: { kelvin: 3100, strength: 0.3 },
    foliage: 'trained',
    history: 'polished',
    exposure: 0.02,
    marks: [],
    motif: 'gridded-glazing',
  },
};
