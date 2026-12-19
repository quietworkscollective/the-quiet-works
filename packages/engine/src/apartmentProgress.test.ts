import { describe, expect, it } from 'vitest';
import { APARTMENT_RECORDS, initialApartmentSnapshot, normalizeApartmentSnapshot } from './apartmentProgress.ts';

describe('Apartment snapshot normalization', () => {
  it('uses the complete version-one pose and derives only the saucer note', () => {
    const initial = initialApartmentSnapshot();
    const restored = normalizeApartmentSnapshot({
      ...initial, version: 1, flapOpen: true, tested: false, wheelAngle: 345,
      phoneUp: true, cupPose: 'turned', saucerNoteOpen: false,
    });
    expect(restored).toMatchObject({ flapOpen: true, wheelAngle: 345, phoneUp: true, cupPose: 'turned', saucerNoteOpen: true });
  });

  it('resets every physical field for each missing or invalid required value', () => {
    const valid = { ...initialApartmentSnapshot(), version: 1 as const, flapOpen: true, wheelAngle: 90, phoneUp: true };
    const keys = Object.keys(valid).filter((key) => key !== 'found');
    for (const key of keys) {
      const missing = Object.fromEntries(Object.entries(valid).filter(([field]) => field !== key));
      expect(normalizeApartmentSnapshot(missing)).toMatchObject({ ...initialApartmentSnapshot(), version: 1 });
    }
    const booleanFields = keys.filter((key) => !['version', 'wheelAngle', 'cupPose'].includes(key));
    for (const key of booleanFields) {
      expect(normalizeApartmentSnapshot({ ...valid, [key]: 'true' })).toMatchObject(initialApartmentSnapshot());
    }
    for (const value of [-15, 1, 360, 1.5, '30']) {
      expect(normalizeApartmentSnapshot({ ...valid, wheelAngle: value })).toMatchObject(initialApartmentSnapshot());
    }
    expect(normalizeApartmentSnapshot({ ...valid, cupPose: 'flying' })).toMatchObject(initialApartmentSnapshot());
  });

  it('keeps manifest findings and completion across invalid and unknown versions without moving hardware', () => {
    const result = normalizeApartmentSnapshot({ version: 9, tested: true, flapOpen: true, wheelAngle: 60, found: ['unpaid-bill', 'not-in-manifest'] });
    expect(result).toMatchObject({ tested: true, flapOpen: false, wheelAngle: 0, found: ['unpaid-bill', 'a-transmission-recorded'] });
    expect(result.found.every((id) => APARTMENT_RECORDS.some((record) => record.id === id))).toBe(true);
  });

  it('normalizes a shut flap and the saucer dependants while preserving other valid pose', () => {
    const result = normalizeApartmentSnapshot({
      ...initialApartmentSnapshot(), version: 1, flapOpen: false, wheelAngle: 45,
      shutterOpen: true, repairCoverOpen: true, servicePapersOpen: true, serviceTagTurned: true,
      phoneUp: true, cupPose: 'raised', saucerNoteOpen: false,
    });
    expect(result).toMatchObject({ wheelAngle: 45, shutterOpen: false, repairCoverOpen: false, servicePapersOpen: false, serviceTagTurned: false, phoneUp: true, cupPose: 'raised', saucerNoteOpen: true });
  });
});
