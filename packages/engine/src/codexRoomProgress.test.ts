import { describe, expect, it } from 'vitest';
import {
  CODEX_ROOM_RECORDS,
  initialCodexRoomSnapshot,
  normalizeCodexRoomSnapshot,
} from './codexRoomProgress.ts';

describe('Codex Room snapshot normalization', () => {
  it('starts at the complete version 2 shut arrangement', () => {
    expect(initialCodexRoomSnapshot()).toEqual({
      version: 2, indexRaised: false, indexSeen: false, registerOpen: false, leaf: null,
      seen1972: false, seen1974: false, seen1976: false, duplicateDown: false, compared: false,
      guardLifted: false, found: [],
    });
  });

  it('keeps recognized findings and history while resetting the whole malformed physical target', () => {
    const restored = normalizeCodexRoomSnapshot({
      ...initialCodexRoomSnapshot(), registerOpen: true, leaf: 'back', seen1974: true,
      seen1972: true, duplicateDown: true, guardLifted: true, indexRaised: 'invalid',
      leaf1974: 165,
    }, ['codex-room-binding-order', 'codex-room-corrected-duplicate', 'codex-room-pressure-mark']);
    expect(restored).toMatchObject({
      version: 2, registerOpen: false, leaf: null, indexRaised: false, duplicateDown: false, guardLifted: false,
      seen1972: true, seen1974: true, compared: true,
      found: ['codex-room-binding-order', 'codex-room-corrected-duplicate'],
    });
  });

  it('preserves every valid absolute register target without deriving it from findings', () => {
    const valid = [
      { registerOpen: false, leaf: null, guardLifted: false, duplicateDown: false, seen1974: false },
      { registerOpen: true, leaf: 'front', guardLifted: false, duplicateDown: false, seen1974: true },
      { registerOpen: true, leaf: 'middle', guardLifted: true, duplicateDown: false, seen1974: true },
      { registerOpen: true, leaf: 'back', guardLifted: true, duplicateDown: false, seen1974: true },
      { registerOpen: true, leaf: 'back', guardLifted: false, duplicateDown: true, seen1974: true },
    ] as const;
    for (const pose of valid) {
      const input = { ...initialCodexRoomSnapshot(), ...pose, indexRaised: true };
      expect(normalizeCodexRoomSnapshot(input)).toEqual(input);
    }
    expect(CODEX_ROOM_RECORDS.map(({ id }) => id)).toHaveLength(9);
  });

  it('resets contradictory open states and keeps recognized evidence history', () => {
    const invalid = normalizeCodexRoomSnapshot({
      ...initialCodexRoomSnapshot(), registerOpen: true, leaf: 'front', seen1974: false,
      indexSeen: true, seen1972: true, indexRaised: true,
    });
    expect(invalid).toMatchObject({ registerOpen: false, leaf: null, indexRaised: false, indexSeen: true, seen1972: true });
  });

  it('retains source history from recognized records but never restores a pose from a finding', () => {
    const restored = normalizeCodexRoomSnapshot(null, ['codex-room-index', 'codex-room-leaf-1972', 'codex-room-duplicate-text']);
    expect(restored).toMatchObject({ registerOpen: false, leaf: null, indexSeen: true, seen1972: true, compared: true, seen1976: true });
  });
});
