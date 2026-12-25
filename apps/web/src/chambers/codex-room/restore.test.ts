import { describe, expect, it } from 'vitest';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { initialState, restore, type CodexRoomState } from './model.ts';

describe('Codex Room entry and restore', () => {
  it('restores a valid reload pose with fresh selection and no transient sheets', () => {
    const saved = { ...initialCodexRoomSnapshot(), indexRaised: true, indexSeen: true, registerOpen: true, leaf: 'middle' as const, seen1974: true, seen1972: true };
    const prior = { ...initialState(saved), visit: 4, sheet: { kind: 'archive' as const }, hint: { row: 'missing-1976' as const, target: 'leaf-3' as const, rung: 3 as const, key: 'x' } };
    const next = restore(saved, prior, [], 0, 'reload');
    expect(next.snapshot).toMatchObject({ indexRaised: true, registerOpen: true, leaf: 'middle', seen1972: true });
    expect([next.station, next.object, next.sheet, next.hint, next.yaw]).toEqual(['index', 'index', null, null, 0]);
    expect(next.visit).toBe(5);
  });

  it('resets only physical poses on corridor and notice-board entry while retaining history and findings', () => {
    const saved = { ...initialCodexRoomSnapshot(), indexRaised: true, indexSeen: true, registerOpen: true, leaf: 'back' as const, seen1974: true, seen1976: true, found: ['codex-room-accumulated-amendments', 'codex-room-index', 'codex-room-leaf-1976'] as const };
    for (const via of ['corridor', 'notice-board'] as const) {
      const next = restore(saved, null, [], 3, via);
      expect(next.snapshot).toMatchObject({ indexRaised: false, registerOpen: false, leaf: null, duplicateDown: false, guardLifted: false, indexSeen: true, seen1976: true, found: saved.found });
      expect(next.object).toBe('index');
      expect(next.caption).toBe('Who could approve?');
      expect(next.captionNote).toBe('No appointment is entered.');
    }
    const reload = restore(saved, null, [], 3, 'reload');
    expect(reload.caption).toBe('No appointment is entered.');
    expect(reload.captionNote).toBeNull();
  });

  it('keeps the in-memory visit on graphics fallback or retry', () => {
    const prior: CodexRoomState = { ...initialState(), visit: 9, graphics: 'ready', station: 'frame', object: 'duplicate', frame: 'fit-duplicate', yaw: 34, sheet: { kind: 'hint', row: 'comparison-ready', rung: 2 }, snapshot: { ...initialCodexRoomSnapshot(), indexSeen: true } };
    const next = restore(null, prior, [], 0, 'graphics');
    expect(next).toBe(prior);
    expect(next.snapshot.indexSeen).toBe(true);
  });

  it('accepts a requested global Archive reread only for a found record', () => {
    const saved = { ...initialCodexRoomSnapshot(), found: ['codex-room-index'] as const };
    const reader = restore(saved, null, [], 0, 'archive', 'codex-room-index');
    expect(reader.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index'] });
    expect(reader.effects).toContainEqual(expect.objectContaining({ type: 'open-records', ids: ['codex-room-index'] }));
    const unavailable = restore(saved, null, [], 0, 'archive', 'codex-room-leaf-1976');
    expect(unavailable.state.sheet).toBeNull();
    expect(unavailable.effects).toEqual([]);
  });
});
