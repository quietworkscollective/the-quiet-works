import { describe, expect, it } from 'vitest';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { hotspotActions, initialState, step } from './model.ts';

describe('Codex Room fitting commands', () => {
  it('routes a current-station fitting tap through selection and the available reducer action', () => {
    const actions = hotspotActions(initialState(), 'index-board');
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ type: 'activate', control: 'read-index' });
    const result = step(initialState(), actions[0]!);
    expect(result.state.snapshot.indexSeen).toBe(true);
  });

  it('changes station and selects a distant fitting without operating it', () => {
    const actions = hotspotActions(initialState(), 'duplicate-card');
    expect(actions).toEqual([{ type: 'select-station', id: 'frame' }, { type: 'select-object', id: 'duplicate' }]);
    const state = actions.reduce((current, action) => step(current, action).state, initialState());
    expect(state.object).toBe('duplicate');
    expect(state.snapshot).toEqual(initialCodexRoomSnapshot());
  });

  it('selects the binder assembly station first, then opens its register on activation', () => {
    const start = initialState();
    const selection = hotspotActions(start, 'binder-assembly');
    expect(selection).toEqual([{ type: 'select-station', id: 'binder' }, { type: 'select-object', id: 'register' }]);
    const selected = selection.reduce((current, action) => step(current, action).state, start);
    expect(selected.snapshot.registerOpen).toBe(false);

    const activation = hotspotActions(selected, 'binder-assembly');
    expect(activation[0]).toMatchObject({ type: 'activate', control: 'open-register' });
    expect(step(selected, activation[0]!).state.snapshot.registerOpen).toBe(true);
  });

  it('uses the same command resolver for a selected fitting and stale prerequisite', () => {
    const binder = step(initialState(), { type: 'select-station', id: 'binder' }).state;
    const selected = step(binder, { type: 'select-object', id: 'leaf-2' }).state;
    const commands = hotspotActions(selected, 'tab-2');
    expect(commands[0]).toMatchObject({ type: 'activate', control: 'open-register' });
    const opened = step(selected, commands[0]!).state;
    expect(opened.snapshot).toMatchObject({ registerOpen: true, leaf: 'front', seen1974: true });
  });

  it('keeps Leave available from every fitting location', () => {
    const state = step(initialState(), { type: 'select-station', id: 'frame' }).state;
    expect(hotspotActions(state, 'door-lever')[0]).toMatchObject({ type: 'activate', control: 'leave' });
  });
});
