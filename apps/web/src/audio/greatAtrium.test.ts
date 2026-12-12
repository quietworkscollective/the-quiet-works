import { describe, expect, it } from 'vitest';
import { cueForAtriumAction, soundKindsForAtriumCue } from './greatAtrium.ts';

describe('Great Atrium sound cues', () => {
  it('pairs each route leg with pencil movement and the return with the three-part finale', () => {
    expect(cueForAtriumAction('trace-return', 'parked', 'office')).toBe('brass-tick');
    expect(cueForAtriumAction('dest-exchange', 'office', 'exchange')).toBe('pencil-scratch');
    expect(cueForAtriumAction('dest-tomorrow', 'exchange', 'tomorrow')).toBe('pencil-scratch');
    expect(cueForAtriumAction('dest-office-return', 'tomorrow', 'returned')).toBe('finale');
    expect(soundKindsForAtriumCue('finale')).toEqual([
      { kind: 'rubber', delay: 0 },
      { kind: 'metal', delay: 0.12 },
      { kind: 'cloth', delay: 0.25 },
    ]);
  });

  it('keeps reading, handling, and exit sounds on the shared material vocabulary', () => {
    expect(cueForAtriumAction('open-reference-copy', 'parked', 'parked')).toBe('clip-tick');
    expect(cueForAtriumAction('read-line-1', 'exchange', 'exchange')).toBe('paper-flick');
    expect(cueForAtriumAction('rub-leather', 'returned', 'returned')).toBe('leather-rasp');
    expect(cueForAtriumAction('leave', 'parked', 'parked')).toBe('door-knock');
    expect(soundKindsForAtriumCue('quiet')).toEqual([]);
  });
});
