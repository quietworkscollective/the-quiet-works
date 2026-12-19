import type { DoorSpec } from '../../corridor/doorKit.ts';

/** The Apartment's panelled corridor door with its opaque transom and retracting latch. */
export const DOOR: DoorSpec = {
  family: 'panelled-timber',
  width: 0.9,
  height: 2.1,
  material: { primary: '#514C45', secondary: '#827A6C', metal: '#897044', glazing: 'none' },
  transomGlazing: 'opaque',
  latch: { tongueTravel: 0.008 },
  handle: 'knob',
  topper: 'transom',
  plaque: null,
  spill: { kelvin: 2800, colour: '#FFD7A0' },
  fittings: ['number-4', 'doormat', 'letterbox'],
  character: {
    note: 'Domestic stubbornness inside civic architecture: the old number kept through successive coats.',
    roughness: 0.58,
    frame: 'painted-timber',
    lock: 'knob',
    lamp: { kelvin: 2800, strength: 0.2 },
    history: 'repaired',
    exposure: 0.04,
    marks: [{ kind: 'decal-residue' }],
    motif: 'curved-joinery',
    joineryEasing: { member: 0.0025, bead: 0.0015 },
  },
};
