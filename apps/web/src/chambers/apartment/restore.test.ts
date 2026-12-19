import { describe, expect, it } from 'vitest';
import { initialApartmentSnapshot } from '@tqw/engine';
import { restore, initialApartmentState } from './model.ts';

describe('Apartment restore', () => {
  it('restores the valid open, tested and turned pose without inferring it from findings', () => {
    const saved = {
      ...initialApartmentSnapshot(), version: 1 as const, flapOpen: true, tested: true, wheelAngle: 45,
      shutterOpen: true, phoneUp: true, cupPose: 'turned' as const, saucerNoteOpen: true,
      found: ['a-transmission-recorded', 'unpaid-bill'] as const,
    };
    const state = restore(saved, null, [], 4);
    expect(state.snapshot).toMatchObject({ flapOpen: true, tested: true, wheelAngle: 45, shutterOpen: true, phoneUp: true, cupPose: 'turned' });
    expect(state.station).toBe('table');
    expect(state.sheet).toBeNull();
    expect(state.frame).toBe('table');
    expect(state.comparisonMade).toBe(false);
    expect(state.snapshot.found).toEqual(['unpaid-bill', 'a-transmission-recorded']);
  });

  it('normalizes a shut flap to shut all internal dependants while retaining other valid hardware', () => {
    const state = restore({
      ...initialApartmentSnapshot(), version: 1, flapOpen: false, wheelAngle: 90,
      shutterOpen: true, repairCoverOpen: true, servicePapersOpen: true, serviceTagTurned: true,
      phoneUp: true, billOpen: true,
    });
    expect(state.snapshot).toMatchObject({ flapOpen: false, wheelAngle: 90, shutterOpen: false, repairCoverOpen: false, servicePapersOpen: false, serviceTagTurned: false, phoneUp: true, billOpen: true });
  });

  it('retains completion and recognized findings when the physical pose is missing', () => {
    const state = restore({ version: 1, tested: true, found: ['unpaid-bill'] });
    expect(state.snapshot).toMatchObject({ tested: true, wheelAngle: 0, flapOpen: false, found: ['unpaid-bill', 'a-transmission-recorded'] });
    expect(state.caption).toBe('Message passage recorded; content not recorded.');
  });

  it('migrates only literal completion and active findings from an unrecognized version', () => {
    const state = restore({ version: 17, tested: true, flapOpen: true, wheelAngle: 120 }, null, ['repair-patch', 'legacy-' + 'unlisted-id']);
    expect(state.snapshot).toMatchObject({ tested: true, flapOpen: false, wheelAngle: 0, found: ['repair-patch', 'a-transmission-recorded'] });
  });

  it('preserves visit memory but clears transient presentation on corridor re-entry', () => {
    const current = {
      ...initialApartmentState({ ...initialApartmentSnapshot(), phoneUp: true }, { archiveEpoch: 3, visit: 8, receipt: 'visit' }),
      station: 'kitchen' as const, object: 'shopping-list' as const, explicitlySelected: true,
      frame: 'fit-shopping-list' as const, yaw: 1.2, sheet: { kind: 'archive' as const }, sheetEpoch: 5,
      hint: { row: 'list' as const, target: 'shopping-list' as const, rung: 2 as const },
    };
    const entered = restore(null, current, [], 3);
    expect(entered).not.toBe(current);
    expect(entered.snapshot).toEqual(current.snapshot);
    expect(entered.receipt).toBe('visit');
    expect(entered.visit).toBe(9);
    expect(entered.station).toBe('table');
    expect(entered.object).toBe('transmitter');
    expect(entered.frame).toBe('table');
    expect(entered.sheet).toBeNull();
    expect(entered.yaw).toBe(0);
    expect(entered.hint).toBeNull();
  });
});
