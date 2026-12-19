import { describe, expect, it, vi } from 'vitest';
import type { SoundDesk } from './types.ts';
import { APARTMENT_SOUND_CUES, apartmentCueOffsets, playApartment } from './apartment.ts';
import { initialApartmentState, stepApartment } from '../chambers/apartment/model.ts';
import { APARTMENT_RECORDS, HIT_BINDINGS } from '../chambers/apartment/contract.ts';

function feedbackForTest() {
  let state = initialApartmentState();
  state = stepApartment(state, { type: 'activate-fitting', object: 'transmitter', part: 'flap' }).state;
  return stepApartment(state, { type: 'activate-fitting', object: 'transmitter', part: 'button' }).state.feedback;
}

describe('Apartment feedback audio', () => {
  it('maps every reducer cue to a quiet shared material voice', () => {
    const expected = new Set([
      'brass-scrape', 'hinge-stop', 'hinge', 'latch-click', 'ratchet-click', 'padded-knock', 'brass-tick',
      'paper-flick', 'paper-tick', 'wood-tick', 'tin-tick', 'case-click', 'paper', 'case-tick', 'case-tap',
      'paper-rustle', 'ceramic-tick', 'ceramic-scrape', 'magnet-snap', 'cloth-brush', 'cloth-sigh', 'metal-tick', 'latch', 'door',
    ]);
    expect(Object.keys(APARTMENT_SOUND_CUES).sort()).toEqual([...expected].sort());
    expect(APARTMENT_SOUND_CUES['ratchet-click']).toBe('roller-click');
    expect(APARTMENT_SOUND_CUES['padded-knock']).toBe('soft-knock');
  });

  it('plays only the feedback descriptor cues, once, from a deliberate action', () => {
    const feedback = feedbackForTest();
    expect(feedback?.audioCueIds).toEqual(['ratchet-click', 'padded-knock']);
    const unlock = vi.fn();
    const playAtrium = vi.fn();
    const sound = { unlock, playAtrium } as unknown as SoundDesk;
    if (feedback) playApartment(sound, feedback);
    expect(unlock).toHaveBeenCalledOnce();
    expect(playAtrium.mock.calls).toEqual([['roller-click'], ['soft-knock']]);
  });

  it('aligns Test sounds to the reducer recipe contacts', () => {
    const feedback = feedbackForTest();
    expect(feedback).not.toBeNull();
    if (!feedback) return;
    expect(apartmentCueOffsets(feedback)).toEqual([60, 250]);
  });

  it('does not include finding labels or content in the sound mapping', () => {
    expect(HIT_BINDINGS.length).toBeGreaterThan(0);
    expect(APARTMENT_RECORDS.map(({ id }) => id)).toHaveLength(12);
    expect(Object.values(APARTMENT_SOUND_CUES).some((cue) => cue === 'finale')).toBe(false);
  });
});
