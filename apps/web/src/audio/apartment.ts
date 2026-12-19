import type { SoundDesk } from './types.ts';
import type { ApartmentAudioCueId, ApartmentFeedback, ApartmentMotionRecipeId } from '../chambers/apartment/model.ts';
import { soundKindsForAtriumCue, type GreatAtriumCue } from './greatAtrium.ts';

/** The Apartment's authored material cues, translated to the shared procedural voice scheduler. */
export const APARTMENT_SOUND_CUES: Readonly<Record<ApartmentAudioCueId, GreatAtriumCue>> = {
  'brass-scrape': 'iron-clack',
  'hinge-stop': 'stop-tap',
  hinge: 'soft-knock',
  'latch-click': 'brass-tick',
  'ratchet-click': 'roller-click',
  'padded-knock': 'soft-knock',
  'brass-tick': 'brass-tick',
  'paper-flick': 'paper-flick',
  'paper-tick': 'paper-tick',
  'wood-tick': 'stop-tap',
  'tin-tick': 'rivet-tick',
  'case-click': 'clip-tick',
  paper: 'paper-flick',
  'case-tick': 'clip-tick',
  'case-tap': 'stop-tap',
  'paper-rustle': 'paper-slip',
  'ceramic-tick': 'brass-tick',
  'ceramic-scrape': 'iron-clack',
  'magnet-snap': 'iron-clack',
  'cloth-brush': 'linen-rasp',
  'cloth-sigh': 'leather-rasp',
  'metal-tick': 'rivet-tick',
  latch: 'brass-tick',
  door: 'door-knock',
};

const CUE_OFFSETS_MS: Partial<Readonly<Record<ApartmentMotionRecipeId, readonly number[]>>> = {
  'open-service-flap': [0, 390],
  'close-service-flap': [0, 420],
  test: [60, 250],
  'test.repeat-shutter-stop': [0, 120],
  'lift-phone': [40, 210],
  'lift-cup': [30, 210],
  'turn-magnet': [50, 150],
  'set-cup-down-turned': [0, 220],
  leave: [0, 150],
};

export function apartmentCueOffsets(feedback: ApartmentFeedback): readonly number[] {
  return CUE_OFFSETS_MS[feedback.motionRecipeId] ?? feedback.audioCueIds.map(() => 0);
}

/** Physical sound is scheduled only from the reducer's immutable feedback descriptor. */
export function playApartment(sound: SoundDesk, feedback: ApartmentFeedback): void {
  sound.unlock();
  for (const id of feedback.audioCueIds) {
    const cue = APARTMENT_SOUND_CUES[id];
    if (sound.playAtrium) sound.playAtrium(cue);
    else for (const soundKind of soundKindsForAtriumCue(cue)) sound.play({ type: 'object', kind: soundKind.kind });
  }
}
