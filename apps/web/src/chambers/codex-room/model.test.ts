import { describe, expect, it } from 'vitest';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { CODEX_ROOM_RECORDS, OBJECTS, STATIONS, type RecordId, type StationId, type VerbId } from './contract.ts';
import {
  availableActions,
  capturePress,
  hintTarget,
  initialState,
  phaseFor,
  resolvePress,
  restore,
  step,
  type CodexRoomState,
  type FrameId,
  type HintRow,
} from './model.ts';
import { COPY } from './copy.ts';
import { view } from './views.ts';

function select(state: CodexRoomState, station: StationId, object: CodexRoomState['object']): CodexRoomState {
  return step(step(state, { type: 'select-station', id: station }).state, { type: 'select-object', id: object }).state;
}

function act(state: CodexRoomState, control: VerbId) {
  const press = capturePress(state, control);
  return step(state, { type: 'activate', control, captured: press });
}

function restorePose(patch: Partial<ReturnType<typeof initialCodexRoomSnapshot>>): CodexRoomState {
  return initialState({ ...initialCodexRoomSnapshot(), ...patch });
}

const INDEX_STATION = STATIONS[0].id;
const INDEX_OBJECT = OBJECTS[0].id;
const INDEX_FRAME: FrameId = INDEX_STATION;
const INDEX_ROW = Object.keys(COPY.hint)[0] as HintRow;

describe('Codex Room reducer', () => {
  it('starts at Index with the complete shut arrangement and S0', () => {
    const state = initialState();
    expect(state.snapshot).toEqual(initialCodexRoomSnapshot());
    expect([state.station, state.object, state.sheet, phaseFor(state)]).toEqual([INDEX_STATION, INDEX_OBJECT, null, 'S0']);
    expect(availableActions(state)).toEqual(['read-index']);
  });

  it('projects permanent Leave and only found Archive records through the view API', () => {
    const empty = view(initialState());
    expect(empty.controls[0]).toEqual({ id: 'leave', label: 'Leave' });
    expect(empty.objects.map(({ id }) => id)).toContain('door');
    const found = view(initialState({ ...initialCodexRoomSnapshot(), found: ['codex-room-index'] }));
    expect(found.archive).toEqual([{ id: 'codex-room-index', title: 'Codex Room item' }]);
    expect(found.archive.some(({ id }) => String(id) === 'codex-room-pressure-mark')).toBe(false);
  });

  it('resolves all ordered leaf pairs to absolute targets and keeps only deliberate target evidence', () => {
    const leaves = ['front', 'middle', 'back'] as const;
    const targetVerb: Record<(typeof leaves)[number], VerbId> = { front: 'turn-leaf-1', middle: 'turn-leaf-2', back: 'turn-leaf-3' };
    for (const from of leaves) for (const to of leaves) {
      const state = restorePose({ registerOpen: true, leaf: from, seen1974: true });
      const selected = select(state, 'binder', to === 'front' ? 'leaf-1' : to === 'middle' ? 'leaf-2' : 'leaf-3');
      const result = act(selected, targetVerb[to]).state.snapshot;
      expect(result.leaf).toBe(to);
      expect(result.seen1972).toBe(to === 'middle' || state.snapshot.seen1972);
      expect(result.seen1976).toBe(to === 'back' || state.snapshot.seen1976);
    }
  });

  it('does not file the intermediate leaf when turning directly from front to back', () => {
    const selected = select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-3');
    const { state, effects } = act(selected, 'turn-leaf-3');
    expect(state.snapshot).toMatchObject({ leaf: 'back', seen1972: false, seen1976: true });
    expect(state.snapshot.found).toContain('codex-room-leaf-1976');
    expect(state.snapshot.found).not.toContain('codex-room-leaf-1972');
    expect(effects.some((effect) => effect.type === 'commit')).toBe(true);
  });

  it('fires the complete main predicate in any evidence order and presents only the short finding', () => {
    let state = initialState();
    state = act(state, 'read-index').state;
    state = step(state, { type: 'close-sheet' }).state;
    state = select(state, 'binder', 'register');
    state = act(state, 'open-register').state;
    state = select(state, 'binder', 'leaf-2');
    state = act(state, 'turn-leaf-2').state;
    state = select(state, 'binder', 'leaf-3');
    state = act(state, 'turn-leaf-3').state;
    state = select(state, 'frame', 'duplicate');
    const completed = act(state, 'overlay-1976').state;
    expect(completed.snapshot.found).toContain('codex-room-accumulated-amendments');
    expect(completed.pending).toMatchObject({ id: 'codex-room-accumulated-amendments', firstFinding: true });
    const settled = step(completed, { type: 'presentation-settled', motionSerial: completed.motionSerial }).state;
    expect(settled.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-accumulated-amendments'] });
    expect(settled.frame).toBe('comparison');
  });

  it('completes under every order of index, 1972 and 1976 exposure before comparison', () => {
    const permutations = <T,>(items: readonly T[]): T[][] => items.length === 0 ? [[]]
      : items.flatMap((item, index) => permutations(items.filter((_, i) => i !== index)).map((tail) => [item, ...tail]));
    for (const order of permutations([0, 1, 2])) {
      let state = select(initialState(), 'binder', 'register');
      state = act(state, 'open-register').state;
      for (const item of order) {
        if (item === 0) {
          state = select(state, INDEX_STATION, INDEX_OBJECT);
          state = act(state, 'read-index').state;
          state = step(state, { type: 'close-sheet' }).state;
        } else if (item === 1) {
          state = select(state, 'binder', 'leaf-2');
          state = act(state, 'turn-leaf-2').state;
        } else {
          state = select(state, 'binder', 'leaf-3');
          state = act(state, 'turn-leaf-3').state;
        }
      }
      state = select(state, 'binder', 'leaf-3');
      state = act(state, 'turn-leaf-3').state;
      state = select(state, 'frame', 'duplicate');
      state = act(state, 'overlay-1976').state;
      expect(state.snapshot.found.filter((id) => id === 'codex-room-accumulated-amendments')).toHaveLength(1);
    }
  });

  it('does not complete on comparison before Index, then repairs through a deliberate Index read', () => {
    let state = select(initialState(), 'binder', 'register');
    state = act(state, 'open-register').state;
    state = select(state, 'binder', 'leaf-2');
    state = act(state, 'turn-leaf-2').state;
    state = select(state, 'binder', 'leaf-3');
    state = act(state, 'turn-leaf-3').state;
    state = select(state, 'frame', 'duplicate');
    state = act(state, 'overlay-1976').state;
    expect(state.snapshot.found).not.toContain('codex-room-accumulated-amendments');
    state = select(state, INDEX_STATION, INDEX_OBJECT);
    const final = act(state, 'read-index').state;
    expect(final.pending).toMatchObject({ id: 'codex-room-accumulated-amendments' });
  });

  it('keeps optional guard evidence independent before and after the main finding', () => {
    let state = select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'cloth-guard');
    state = act(state, 'lift-cloth-guard').state;
    expect(state.snapshot.found).toContain('codex-room-repaired-binding');
    expect(state.snapshot.found).not.toContain('codex-room-accumulated-amendments');
    state = select(state, INDEX_STATION, INDEX_OBJECT);
    state = act(state, 'read-index').state;
    state = step(state, { type: 'close-sheet' }).state;
    state = select(state, 'binder', 'leaf-2');
    state = act(state, 'turn-leaf-2').state;
    state = select(state, 'binder', 'leaf-3');
    state = act(state, 'turn-leaf-3').state;
    state = select(state, 'frame', 'duplicate');
    state = act(state, 'overlay-1976').state;
    expect(state.snapshot.found).toContain('codex-room-accumulated-amendments');
    expect(state.snapshot.found).toContain('codex-room-repaired-binding');
  });

  it('gives the first main finding precedence over the source reader and cancels it on new input', () => {
    const ready = restorePose({
      indexRaised: true, registerOpen: true, leaf: 'back', seen1972: true, seen1974: true,
      seen1976: true, compared: true, duplicateDown: true,
    });
    const selected = select(ready, INDEX_STATION, INDEX_OBJECT);
    const completed = act(selected, 'read-index').state;
    expect(completed.pending).toMatchObject({ id: 'codex-room-accumulated-amendments', firstFinding: true });
    const presented = step(completed, { type: 'presentation-settled', motionSerial: completed.motionSerial }).state;
    expect(presented.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-accumulated-amendments'] });
    expect(presented.readerItems).toEqual([null]);
    expect(step(completed, { type: 'open-archive' }).state.pending).toBeNull();
    const canceled = step(completed, { type: 'select-object', id: 'leaf-1' }).state;
    expect(step(canceled, { type: 'presentation-settled', motionSerial: completed.motionSerial }).state.sheet).toBeNull();
  });

  it('substitutes a captured stale Overlay through the current command table', () => {
    const state = select(initialState(), 'frame', 'duplicate');
    const captured = capturePress(state, 'overlay-1976');
    expect(resolvePress(state, captured)?.control).toBe('open-register');
    const next = step(state, { type: 'activate', control: 'overlay-1976', captured }).state;
    expect(next.snapshot).toMatchObject({ registerOpen: true, leaf: 'front', compared: false, duplicateDown: false });
  });

  it('rejects captured commands after archive replacement changes their epoch', () => {
    const state = select(initialState(), 'binder', 'register');
    const captured = capturePress(state, 'open-register');
    const replaced = step(state, { type: 'archive-replaced', snapshot: initialCodexRoomSnapshot(), findings: [], archiveEpoch: 1 }).state;
    const stale = step(replaced, { type: 'activate', control: 'open-register', captured }).state;
    expect(stale.snapshot.registerOpen).toBe(false);
  });

  it('is idempotent under repeated Open and ignores held-key repeat', () => {
    const state = select(initialState(), 'binder', 'register');
    const captured = capturePress(state, 'open-register');
    const opened = step(state, { type: 'activate', control: 'open-register', captured }).state;
    const repeated = step(opened, { type: 'activate', control: 'open-register', captured });
    expect(repeated.state.snapshot.leaf).toBe('front');
    expect(repeated.state.feedback).toMatchObject({ motionRecipeId: 'repeat-contact', occurrence: 'repeat-stop', audioCueIds: ['paper-tick'] });
    expect(step(opened, { type: 'activate', control: 'open-register', captured, repeat: true }).state).toBe(opened);
  });

  it('describes a captured back Turn over a lowered duplicate as a duplicate lift only', () => {
    const state = select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true }), 'binder', 'leaf-3');
    const result = act(state, 'turn-leaf-3');
    expect(result.state.snapshot).toMatchObject({ leaf: 'back', duplicateDown: false, seen1976: false });
    expect(result.state.feedback).toMatchObject({ verbId: 'turn-leaf-3', nodeIds: ['duplicateCard'], audioCueIds: ['hinge-tick'] });
    expect(result.state.caption).toBe('Duplicate lifted.');
  });

  it('keeps the repeated Close descriptor on the cover contact only', () => {
    const state = select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true, guardLifted: true }), 'binder', 'register');
    const captured = capturePress(state, 'close-register');
    const closed = step(state, { type: 'activate', control: 'close-register', captured }).state;
    const repeated = step(closed, { type: 'activate', control: 'close-register', captured }).state;
    expect(repeated.feedback).toMatchObject({ motionRecipeId: 'repeat-contact', nodeIds: ['registerCover'], audioCueIds: ['board-contact'] });
  });

  it('waits for the matching evidence motion before opening an ordinary reader', () => {
    const { state, effects } = act(initialState(), 'read-index');
    expect(state.sheet).toBeNull();
    expect(effects.some((effect) => effect.type === 'open-records')).toBe(false);
    const settled = step(state, { type: 'presentation-settled', motionSerial: state.motionSerial });
    expect(settled.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index', 'codex-room-binding-order'] });
    expect(settled.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index', 'codex-room-binding-order'] });
    const reads: readonly [CodexRoomState, VerbId, readonly string[]][] = [
      [select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-1'), 'read-leaf-1', ['codex-room-leaf-1974']],
      [select(restorePose({ registerOpen: true, leaf: 'back', duplicateDown: true, seen1974: true, seen1976: true, found: ['codex-room-leaf-1976'] }), 'frame', 'duplicate'), 'read-comparison', ['codex-room-corrected-duplicate']],
      [select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true, guardLifted: true }), 'binder', 'cloth-guard'), 'read-repair-note', ['codex-room-repaired-binding']],
    ];
    for (const [fixture, verb, ids] of reads) {
      const started = act(fixture, verb);
      expect(started.state.sheet, verb).toBeNull();
      expect(started.effects.some((effect) => effect.type === 'open-records'), verb).toBe(false);
      const completed = step(started.state, { type: 'presentation-settled', motionSerial: started.state.motionSerial });
      expect(completed.state.sheet, verb).toMatchObject({ kind: 'reader', ids });
    }
  });

  it('selects independent action and payoff evidence frames', () => {
    const leaf = act(select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-3'), 'turn-leaf-3').state;
    expect(leaf.frame).toBe('leaf-motion');
    expect(step(leaf, { type: 'presentation-settled', motionSerial: leaf.motionSerial }).state.frame).toBe('leaf-3-evidence');
    const compared = act(select(restorePose({ indexSeen: true, seen1972: true, seen1974: true, seen1976: true, compared: false, registerOpen: true, leaf: 'back' }), 'frame', 'duplicate'), 'overlay-1976').state;
    expect(compared.frame).toBe('duplicate-motion');
    expect(step(compared, { type: 'presentation-settled', motionSerial: compared.motionSerial }).state.frame).toBe('comparison');
  });

  it('does not repair a missing main finding through a hardware-only action', () => {
    const state = select(restorePose({ indexSeen: true, seen1972: true, seen1974: true, seen1976: true, compared: true, registerOpen: true, leaf: 'back' }), 'binder', 'register');
    const closed = act(state, 'close-register').state;
    expect(closed.snapshot.found).not.toContain('codex-room-accumulated-amendments');
    expect(closed.pending?.id).toBeUndefined();
    const raisedDuplicate = act(select(restorePose({ indexSeen: true, seen1972: true, seen1974: true, seen1976: true, compared: true, registerOpen: true, leaf: 'back', duplicateDown: true }), 'frame', 'duplicate'), 'lift-duplicate').state;
    expect(raisedDuplicate.snapshot.found).not.toContain('codex-room-accumulated-amendments');
  });

  it('re-resolves a captured duplicate lift after its register prerequisite is removed', () => {
    const raised = select(restorePose({ registerOpen: true, leaf: 'back', duplicateDown: false }), 'frame', 'duplicate');
    const captured = capturePress(raised, 'lift-duplicate');
    const shut = { ...raised, snapshot: { ...raised.snapshot, registerOpen: false, leaf: null } };
    expect(resolvePress(shut, captured)?.control).toBe('open-register');
    const applied = step(shut, { type: 'activate', control: 'lift-duplicate', captured });
    expect(applied.state.snapshot).toMatchObject({ registerOpen: true, leaf: 'front' });
    expect(applied.state.feedback).toMatchObject({ verbId: 'open-register', motionRecipeId: 'open-register', nodeIds: ['registerCover'], audioCueIds: ['cloth-creak', 'paper-brush'] });
  });

  it('cancels pending payoff on station and object selection', () => {
    const completed = { ...initialState(), pending: { id: 'codex-room-accumulated-amendments' as const, firstFinding: true, motionSerial: 2, visit: 1, sheetEpoch: 0, archiveEpoch: 0 } };
    expect(step(completed, { type: 'select-station', id: 'binder' }).state.pending).toBeNull();
    expect(step(completed, { type: 'select-object', id: 'leaf-1' }).state.pending).toBeNull();
  });

  it('keeps a pending reader through graphics readiness and opens on its matching settlement', () => {
    const started = act(initialState(), 'read-index').state;
    const ready = step(started, { type: 'graphics-ready' }).state;
    expect(ready.pending).toEqual(started.pending);
    const settled = step(ready, { type: 'presentation-settled', motionSerial: started.motionSerial });
    expect(settled.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index', 'codex-room-binding-order'] });
    expect(settled.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index', 'codex-room-binding-order'] });
  });

  it.each(['graphics-lost', 'graphics-failed'] as const)('opens a pending motion reader immediately on %s', (type) => {
    const started = act(initialState(), 'read-index').state;
    expect(started.frame).toBe('index-motion');
    const result = step(started, { type });
    expect(result.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index', 'codex-room-binding-order'] });
    expect(result.state.pending).toBeNull();
    expect(result.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index', 'codex-room-binding-order'] });
  });

  it('settles readers immediately in text-only presentation', () => {
    const result = act(initialState(undefined, { graphics: 'text' }), 'read-index');
    expect(result.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index', 'codex-room-binding-order'] });
    expect(result.state.pending).toBeNull();
    expect(result.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index', 'codex-room-binding-order'] });
  });

  it('opens immediately on graphics loss when a pending reader has no motion left to wait for', () => {
    const started = act(initialState(), 'read-index').state;
    const noMotion = { ...started, frame: INDEX_FRAME };
    const lost = step(noMotion, { type: 'graphics-lost' });
    expect(lost.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-index', 'codex-room-binding-order'] });
    expect(lost.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index', 'codex-room-binding-order'] });
  });

  it('chooses an available S4 recovery step for the current physical state', () => {
    const expected = [
      ['recover-leaf-shut', 'register', false, null, false, 'open-register'],
      ['recover-turn-3', 'leaf-3', true, 'front', false, 'turn-leaf-3'],
      ['recover-turn-3', 'leaf-3', true, 'middle', false, 'turn-leaf-3'],
      ['comparison-ready', 'duplicate', true, 'back', false, 'overlay-1976'],
      ['comparison-down-unfiled', 'duplicate', true, 'back', true, 'read-comparison'],
    ] as const;
    const missingComparison = ['codex-room-corrected-duplicate', 'codex-room-duplicate-text'] as const;
    for (const [row, target, registerOpen, leaf, duplicateDown, available] of expected) {
      const state = restorePose({ found: ['codex-room-accumulated-amendments', 'codex-room-binding-order', 'codex-room-repaired-binding'], registerOpen, leaf, duplicateDown });
      expect(hintTarget(state)).toEqual({ row, target });
      expect(availableActions({ ...state, object: target })).toContain(available);
    }
    expect(missingComparison).toEqual(['codex-room-corrected-duplicate', 'codex-room-duplicate-text']);
    const wrongLeaf = restorePose({ found: ['codex-room-accumulated-amendments', 'codex-room-binding-order', 'codex-room-repaired-binding'], registerOpen: true, leaf: 'front' });
    expect(hintTarget(wrongLeaf)).toEqual({ row: 'recover-turn-3', target: 'leaf-3' });
  });

  it('requests a found Archive selection during reader initialization', () => {
    const state = { ...restorePose({ found: ['codex-room-index'] }), sheet: { kind: 'reader' as const, ids: ['codex-room-index'] as const, request: 1, firstFinding: false } };
    const result = step(state, { type: 'initialize-reader' });
    expect(result.effects.find((effect) => effect.type === 'open-records')).toMatchObject({ ids: ['codex-room-index'] });
    const repeated = step(result.state, { type: 'initialize-reader' });
    expect(repeated.state).toBe(result.state);
    expect(repeated.effects).toEqual([]);
  });

  it('requests the selected record as part of Archive re-entry', () => {
    const state = initialState();
    const action = { type: 'archive-reentry' as const, snapshot: { ...initialCodexRoomSnapshot(), found: ['codex-room-index'] }, findings: ['codex-room-index'], archiveEpoch: 2, requestedRecord: 'codex-room-index' as const };
    const entered = step(state, action);
    const lateResult = {
      type: 'reader-resolved' as const,
      id: 'codex-room-index' as const,
      item: { id: 'codex-room-index', kind: 'line', title: 'stale' } as never,
      request: entered.effects.find((effect) => effect.type === 'open-records')!.request,
      visit: entered.effects.find((effect) => effect.type === 'open-records')!.visit,
      sheetEpoch: entered.effects.find((effect) => effect.type === 'open-records')!.sheetEpoch,
      archiveEpoch: entered.effects.find((effect) => effect.type === 'open-records')!.archiveEpoch,
    };
    const reentered = step(entered.state, action);
    const nextRequest = reentered.effects.find((effect) => effect.type === 'open-records');
    expect(nextRequest).toMatchObject({ ids: ['codex-room-index'] });
    expect(nextRequest?.sheetEpoch).toBeGreaterThan(lateResult.sheetEpoch);
    const staleEpochResult = {
      ...lateResult,
      request: nextRequest!.request,
      visit: reentered.state.visit,
      archiveEpoch: reentered.state.archiveEpoch,
    };
    expect(step(reentered.state, staleEpochResult).state.readerItems).toEqual([null]);
  });

  it('keeps comparison as one corrected page with links and preserves index request order', () => {
    const state = restorePose({ registerOpen: true, leaf: 'back', duplicateDown: true, seen1974: true, seen1976: true, found: ['codex-room-leaf-1976'] });
    const started = act(select(state, 'frame', 'duplicate'), 'read-comparison');
    const comparison = step(started.state, { type: 'presentation-settled', motionSerial: started.state.motionSerial });
    expect(comparison.state.sheet).toMatchObject({ kind: 'reader', ids: ['codex-room-corrected-duplicate'] });
    expect(comparison.state.sheet?.kind === 'reader' ? comparison.state.sheet.linkedIds : []).toEqual(['codex-room-leaf-1976', 'codex-room-duplicate-text']);
    expect(comparison.state.readerItems).toEqual([null]);
    const index = act(initialState(), 'read-index');
    expect(index.state.pending?.id).not.toBe('codex-room-accumulated-amendments');
  });

  it('does not turn a Hint target into an explicit visitor selection', () => {
    const state = step(restorePose({ found: ['codex-room-accumulated-amendments'] }), { type: 'hint' }).state;
    expect(state.explicitlySelected).toBe(false);
  });

  it('drops a satisfied guard hint priority and advances to the next missing S4 record', () => {
    const before = restorePose({
      found: ['codex-room-accumulated-amendments', 'codex-room-binding-order'],
      registerOpen: true, leaf: 'front', seen1974: true,
    });
    const hinted = step(before, { type: 'hint' }).state;
    const lifted = act({ ...hinted, sheet: null }, 'lift-cloth-guard').state;
    expect(lifted.snapshot.found).toContain('codex-room-repaired-binding');
    expect(hintTarget(lifted)).toEqual({ row: 'recover-turn-3', target: 'leaf-3' });
  });

  it('replaces captions on station, object, utility, and graphics changes', () => {
    expect(step(initialState(), { type: 'select-station', id: 'binder' }).state.caption).toBe('Binder.');
    expect(step(initialState(), { type: 'select-object', id: 'door' }).state.caption).toBe('Door');
    expect(step(initialState(), { type: 'open-objects' }).state.caption).toBe('Choose an object.');
    expect(step(initialState(), { type: 'graphics-lost' }).state.caption).toBe('Text view open.');
  });

  it('clears a solved caption note when a later caption replaces the arrival caption', () => {
    const solved = { ...initialState({ ...initialCodexRoomSnapshot(), found: ['codex-room-accumulated-amendments'] }), caption: 'Who could approve?', captionNote: 'No appointment is entered.' };
    expect(step(solved, { type: 'select-station', id: 'binder' }).state.captionNote).toBeNull();
  });

  it('uses arrival plus solved caption on corridor re-entry and consumes filing receipts once', () => {
    const prior = { ...initialState({ ...initialCodexRoomSnapshot(), found: ['codex-room-accumulated-amendments'] }), newFindings: ['codex-room-accumulated-amendments'] as const };
    const reentry = restore(prior.snapshot, prior, prior.snapshot.found, prior.archiveEpoch, 'corridor');
    expect(reentry.caption).toBe('Who could approve?');
    expect(reentry.captionNote).toBe('No appointment is entered.');
    const archive = step(prior, { type: 'open-archive' }).state;
    expect(view(archive).filing.map(({ id }) => id)).toEqual(['codex-room-accumulated-amendments']);
    const consumed = step(archive, { type: 'consume-filings' }).state;
    expect(consumed.newFindings).toEqual([]);
    expect(view(consumed).filing).toEqual([]);
    const dismissed = step({ ...archive, filingsConsumed: false }, { type: 'close-sheet' }).state;
    const reopened = step(dismissed, { type: 'open-archive' }).state;
    expect(view(reopened).filing).toEqual([]);
  });

  it('does not repeat a reader filing receipt when Archive opens afterward', () => {
    const state = { ...initialState({ ...initialCodexRoomSnapshot(), found: ['codex-room-index'] }, { receipt: 'visit' }), sheet: { kind: 'reader' as const, ids: ['codex-room-index'] as const, request: 1, firstFinding: false }, newFindings: ['codex-room-index'] as const };
    expect(view(state).receipt).not.toBeNull();
    const dismissed = step(state, { type: 'close-sheet' }).state;
    expect(dismissed.filingsConsumed).toBe(true);
    expect(view(step(dismissed, { type: 'open-archive' }).state).receipt).toBeNull();
  });

  it('consumes only filing receipts shown by the presented reader', () => {
    const state = { ...initialState({ ...initialCodexRoomSnapshot(), found: ['codex-room-accumulated-amendments', 'codex-room-index'] }), sheet: { kind: 'reader' as const, ids: ['codex-room-accumulated-amendments'] as const, request: 1, firstFinding: true }, newFindings: ['codex-room-accumulated-amendments', 'codex-room-index'] as const };
    const dismissed = step(state, { type: 'close-sheet' }).state;
    expect(dismissed.newFindings).toEqual(['codex-room-index']);
    expect(dismissed.filingsConsumed).toBe(false);
    expect(step(state, { type: 'consume-filings' }).state.newFindings).toEqual(['codex-room-index']);
    expect(view(step(dismissed, { type: 'open-archive' }).state).filing.map(({ id }) => id)).toEqual(['codex-room-index']);
  });

  it('honors a Leave press captured before the pending reader settles', () => {
    const started = act(initialState(), 'read-index').state;
    const capturedLeave = capturePress(started, 'leave');
    const opened = step(started, { type: 'presentation-settled', motionSerial: started.motionSerial }).state;
    const left = step(opened, { type: 'activate', control: 'leave', captured: capturedLeave, sheetEpoch: capturedLeave.sheetEpoch });
    expect(left.state.frame).toBe('door-motion');
    expect(left.effects).toContainEqual({ type: 'leave' });
  });

  it('has an explicit stop response for every repeat row', () => {
    const cases: readonly [VerbId, CodexRoomState][] = [
      ['read-index', initialState()],
      ['open-register', select(initialState(), 'binder', 'register')],
      ['close-register', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true, guardLifted: true }), 'binder', 'register')],
      ['turn-leaf-1', select(restorePose({ registerOpen: true, leaf: 'middle', seen1974: true }), 'binder', 'leaf-1')],
      ['turn-leaf-2', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-2')],
      ['turn-leaf-3', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-3')],
      ['read-leaf-1', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-1')],
      ['read-leaf-2', select(restorePose({ registerOpen: true, leaf: 'middle', seen1974: true }), 'binder', 'leaf-2')],
      ['read-leaf-3', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true }), 'binder', 'leaf-3')],
      ['overlay-1976', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true }), 'frame', 'duplicate')],
      ['read-comparison', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true }), 'frame', 'duplicate')],
      ['lift-duplicate', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true }), 'frame', 'duplicate')],
      ['lift-cloth-guard', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'cloth-guard')],
      ['read-repair-note', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true, guardLifted: true }), 'binder', 'cloth-guard')],
    ];
    const expected: Readonly<Record<VerbId, { nodes: readonly string[]; cues: readonly string[] }>> = {
      'read-index': { nodes: ['indexBoard'], cues: ['brass-tick'] },
      'open-register': { nodes: ['registerCover'], cues: ['paper-tick'] },
      'close-register': { nodes: ['registerCover'], cues: ['board-contact'] },
      'turn-leaf-1': { nodes: ['leaf1974'], cues: ['paper-tick'] },
      'turn-leaf-2': { nodes: ['leaf1972'], cues: ['paper-tick'] },
      'turn-leaf-3': { nodes: ['leaf1976'], cues: ['paper-tick'] },
      'read-leaf-1': { nodes: ['leaf1974'], cues: ['paper-tick'] },
      'read-leaf-2': { nodes: ['leaf1972'], cues: ['paper-tick'] },
      'read-leaf-3': { nodes: ['leaf1976'], cues: ['paper-tick'] },
      'overlay-1976': { nodes: ['duplicateCard'], cues: ['paper-tick'] },
      'read-comparison': { nodes: ['duplicateCard'], cues: ['paper-tick'] },
      'lift-duplicate': { nodes: ['duplicateCard'], cues: ['hinge-tick'] },
      'lift-cloth-guard': { nodes: ['clothGuard'], cues: ['linen-tick'] },
      'read-repair-note': { nodes: ['clothGuard'], cues: ['linen-tick'] },
      leave: { nodes: ['doorLever'], cues: ['latch'] },
    };
    for (const [verb, state] of cases) {
      const press = capturePress(state, verb);
      let afterFirst = step(state, { type: 'activate', control: verb, captured: press }).state;
      if (afterFirst.sheet) afterFirst = step(afterFirst, { type: 'close-sheet' }).state;
      const repeated = step(afterFirst, { type: 'activate', control: verb, captured: press.sheetEpoch === afterFirst.sheetEpoch ? press : capturePress(afterFirst, verb) });
      expect(repeated.state.feedback?.motionRecipeId, verb).toBe('repeat-contact');
      expect(repeated.state.feedback?.occurrence, verb).toBe('repeat-stop');
      expect(repeated.state.feedback?.nodeIds, verb).toEqual(expected[verb].nodes);
      expect(repeated.state.feedback?.audioCueIds, verb).toEqual(expected[verb].cues);
    }
  });

  it('keeps the permanent Leave action usable over a reader and makes a second Leave harmless', () => {
    const state = { ...initialState(), sheet: { kind: 'reader' as const, ids: ['codex-room-index'] as readonly RecordId[], request: 4, firstFinding: false } };
    const captured = capturePress(state, 'leave');
    const first = step(state, { type: 'activate', control: 'leave', captured });
    expect(first.effects).toEqual([{ type: 'leave' }]);
    expect(first.state.sheet).toBeNull();
    expect(first.state.feedback?.nodeIds).toEqual(['doorLever', 'doorLatch', 'doorLeaf']);
    expect(step(first.state, { type: 'leave' }).effects).toEqual([]);
  });

  it('returns Escape to the station frame and suppresses head turns while a sheet is open', () => {
    const close = step({ ...initialState(), frame: 'fit-index' }, { type: 'escape' }).state;
    expect(close.frame).toBe(INDEX_FRAME);
    expect(close.feedback).toMatchObject({ motionRecipeId: 'escape-wide', nodeIds: ['camera', 'focusCorners'] });
    const sheet = { ...initialState(), sheet: { kind: 'archive' as const } };
    expect(step(sheet, { type: 'look', yaw: 45 }).state).toBe(sheet);
  });

  it('retains hint rungs through close and reopen while the hint target and state remain stable', () => {
    let state = initialState();
    state = step(state, { type: 'hint' }).state;
    expect(state.sheet).toMatchObject({ kind: 'hint', rung: 1, row: INDEX_ROW });
    state = step(state, { type: 'close-sheet' }).state;
    state = step(state, { type: 'hint' }).state;
    expect(state.sheet).toMatchObject({ kind: 'hint', rung: 2, row: INDEX_ROW });
    const selectedSame = step(state, { type: 'select-object', id: INDEX_OBJECT }).state;
    expect(selectedSame.hint?.rung).toBe(2);
  });

  it('projects every derived phase in its prescribed priority', () => {
    const main = 'codex-room-accumulated-amendments' as const;
    const all = CODEX_ROOM_RECORDS.map(({ id }) => id);
    expect(phaseFor(initialState())).toBe('S0');
    expect(phaseFor(restorePose({ indexSeen: true }))).toBe('S1');
    expect(phaseFor(restorePose({ indexSeen: true, registerOpen: true, leaf: 'front', seen1974: true }))).toBe('S2');
    expect(phaseFor(restorePose({ indexSeen: true, registerOpen: true, leaf: 'back', seen1974: true, seen1972: true, seen1976: true }))).toBe('S3');
    expect(phaseFor(restorePose({ indexSeen: true, registerOpen: true, leaf: 'back', seen1972: true, seen1974: true, seen1976: true, compared: true }))).toBe('S3R');
    expect(phaseFor(restorePose({ found: [main] }))).toBe('S4');
    expect(phaseFor(restorePose({ found: all }))).toBe('S5');
  });

  it('covers all three hint rungs for every row without changing durable state', () => {
    const main = 'codex-room-accumulated-amendments' as const;
    const prefix: RecordId[] = [main, 'codex-room-binding-order', 'codex-room-repaired-binding', 'codex-room-corrected-duplicate', 'codex-room-index'];
    const common = { indexSeen: true, seen1972: true, seen1974: true, seen1976: true, compared: true };
    const cases: readonly [string, CodexRoomState][] = [
      [INDEX_ROW, initialState()],
      ['open-register', restorePose({ indexSeen: true })],
      ['missing-1972', restorePose({ indexSeen: true, registerOpen: true, leaf: 'front', seen1974: true })],
      ['missing-1976', restorePose({ indexSeen: true, registerOpen: true, leaf: 'middle', seen1974: true, seen1972: true })],
      ['comparison-needs-back', restorePose({ indexSeen: true, registerOpen: true, leaf: 'middle', seen1974: true, seen1972: true, seen1976: true })],
      ['comparison-ready', restorePose({ indexSeen: true, registerOpen: true, leaf: 'back', seen1974: true, seen1972: true, seen1976: true })],
      ['comparison-down-unfiled', restorePose({ indexSeen: true, registerOpen: true, leaf: 'back', seen1974: true, seen1972: true, seen1976: true, duplicateDown: true })],
      ['main-repair-comparison', restorePose({ ...common, registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true })],
      ['main-repair-index', restorePose({ ...common, registerOpen: true, leaf: 'back', seen1974: true })],
      ['guard-shut', select(initialState(), 'binder', 'cloth-guard')],
      ['guard-down', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'cloth-guard')],
      ['guard-up', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true, guardLifted: true }), 'binder', 'cloth-guard')],
      ['recover-index', restorePose({ found: [main] })],
      ['recover-turn-3', restorePose({ registerOpen: true, leaf: 'front', seen1974: true, found: [main, 'codex-room-binding-order', 'codex-room-repaired-binding'] })],
      ['recover-leaf-shut', restorePose({ found: prefix })],
      ['recover-turn-1', restorePose({ registerOpen: true, leaf: 'middle', seen1974: true, found: [...prefix, 'codex-room-leaf-1972'] })],
      ['recover-turn-2', restorePose({ registerOpen: true, leaf: 'front', seen1974: true, found: prefix })],
      ['recover-turn-3', restorePose({ registerOpen: true, leaf: 'front', seen1974: true, found: [...prefix, 'codex-room-leaf-1972', 'codex-room-leaf-1974'] })],
      ['recover-read-1', restorePose({ registerOpen: true, leaf: 'front', seen1974: true, found: [...prefix, 'codex-room-leaf-1972'] })],
      ['recover-read-2', restorePose({ registerOpen: true, leaf: 'middle', seen1974: true, found: [...prefix, 'codex-room-leaf-1974'] })],
      ['recover-read-3', restorePose({ registerOpen: true, leaf: 'back', seen1974: true, found: [...prefix, 'codex-room-leaf-1972', 'codex-room-leaf-1974'] })],
      ['recover-back-covered', restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true, found: [...prefix, 'codex-room-leaf-1972', 'codex-room-leaf-1974'] })],
      ['archive', restorePose({ found: CODEX_ROOM_RECORDS.map(({ id }) => id) })],
      ['door', select(initialState(), INDEX_STATION, 'door')],
    ];
    for (const [expected, fixture] of cases) {
      expect(hintTarget(fixture).row, expected).toBe(expected);
      const before = fixture.snapshot;
      let current = fixture;
      for (const rung of [1, 2, 3] as const) {
        current = step(current, { type: 'hint' }).state;
        expect(current.sheet, expected).toMatchObject({ kind: 'hint', rung, row: expected });
        expect(current.snapshot, expected).toEqual(before);
        current = step(current, { type: 'close-sheet' }).state;
      }
      expect(step(current, { type: 'hint' }).state.sheet, expected).toMatchObject({ kind: 'hint', rung: 3, row: expected });
    }
  });

  it('projects paired reader results in requested order and restarts all unresolved members on retry', () => {
    const action = act(initialState(), 'read-index');
    const reader = step(action.state, { type: 'presentation-settled', motionSerial: action.state.motionSerial });
    const sheet = reader.state.sheet;
    if (!sheet || sheet.kind !== 'reader') throw new Error('reader sheet expected');
    const [first, second] = ['codex-room-index', 'codex-room-binding-order'] as const;
    expect(sheet.ids).toEqual([first, second]);
    const pending = step(reader.state, { type: 'reader-resolved', id: second!, item: { id: second!, kind: 'line', title: 'second' } as never, request: sheet.request, visit: reader.state.visit, sheetEpoch: reader.state.sheetEpoch, archiveEpoch: reader.state.archiveEpoch }).state;
    const ordered = step(pending, { type: 'reader-resolved', id: first!, item: { id: first!, kind: 'specimen', title: 'first' } as never, request: sheet.request, visit: pending.visit, sheetEpoch: pending.sheetEpoch, archiveEpoch: pending.archiveEpoch }).state;
    expect(ordered.readerItems.map((item) => item?.id)).toEqual([first, second]);
    const failed = step(reader.state, { type: 'reader-rejected', id: first!, request: sheet.request, visit: reader.state.visit, sheetEpoch: reader.state.sheetEpoch, archiveEpoch: reader.state.archiveEpoch }).state;
    const retry = step(failed, { type: 'retry-record', id: first! });
    expect(retry.effects[0]).toMatchObject({ type: 'open-records', ids: [first, second] });
  });

  it('emits typed feedback for every action, repeat and accepted guard resolution row', () => {
    const fixtures: readonly [VerbId, CodexRoomState][] = [
      ['read-index', initialState()],
      ['open-register', select(initialState(), 'binder', 'register')],
      ['close-register', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, seen1972: true, seen1976: true, duplicateDown: true, guardLifted: true }), 'binder', 'register')],
      ['turn-leaf-1', select(restorePose({ registerOpen: true, leaf: 'middle', seen1974: true }), 'binder', 'leaf-1')],
      ['turn-leaf-2', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-2')],
      ['turn-leaf-3', select(restorePose({ registerOpen: true, leaf: 'middle', seen1974: true }), 'binder', 'leaf-3')],
      ['read-leaf-1', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'leaf-1')],
      ['read-leaf-2', select(restorePose({ registerOpen: true, leaf: 'middle', seen1974: true, seen1972: true }), 'binder', 'leaf-2')],
      ['read-leaf-3', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, seen1976: true }), 'binder', 'leaf-3')],
      ['overlay-1976', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true }), 'frame', 'duplicate')],
      ['read-comparison', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true }), 'frame', 'duplicate')],
      ['lift-duplicate', select(restorePose({ registerOpen: true, leaf: 'back', seen1974: true, duplicateDown: true }), 'frame', 'duplicate')],
      ['lift-cloth-guard', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true }), 'binder', 'cloth-guard')],
      ['read-repair-note', select(restorePose({ registerOpen: true, leaf: 'front', seen1974: true, guardLifted: true }), 'binder', 'cloth-guard')],
      ['leave', initialState()],
    ];
    const expected: Readonly<Record<VerbId, { recipe: string; nodes: readonly string[]; cues: readonly string[]; occurrence: string }>> = {
      'read-index': { recipe: 'read-index', nodes: ['indexBoard'], cues: ['brass-tick'], occurrence: 'first' },
      'open-register': { recipe: 'open-register', nodes: ['registerCover'], cues: ['cloth-creak', 'paper-brush'], occurrence: 'first' },
      'close-register': { recipe: 'close-register', nodes: ['duplicateCard', 'clothGuard', 'leaf1972', 'leaf1974', 'registerCover'], cues: ['card-hinge', 'linen-rasp', 'paper-brush', 'board-contact'], occurrence: 'first' },
      'turn-leaf-1': { recipe: 'turn-leaf-1', nodes: ['duplicateCard', 'leaf1972', 'leaf1974'], cues: ['paper-rasp'], occurrence: 'first' },
      'turn-leaf-2': { recipe: 'turn-leaf-2', nodes: ['duplicateCard', 'leaf1974', 'leaf1972'], cues: ['paper-rasp'], occurrence: 'first' },
      'turn-leaf-3': { recipe: 'turn-leaf-3', nodes: ['duplicateCard', 'leaf1974', 'leaf1972', 'leaf1976'], cues: ['paper-rasp'], occurrence: 'first' },
      'read-leaf-1': { recipe: 'read-leaf-1', nodes: ['leaf1974'], cues: ['paper-tick'], occurrence: 'first' },
      'read-leaf-2': { recipe: 'read-leaf-2', nodes: ['leaf1972'], cues: ['paper-tick'], occurrence: 'first' },
      'read-leaf-3': { recipe: 'read-leaf-3', nodes: ['leaf1976'], cues: ['paper-tick'], occurrence: 'first' },
      'overlay-1976': { recipe: 'overlay-1976', nodes: ['duplicateCard'], cues: ['card-hinge', 'felt-contact'], occurrence: 'first' },
      'read-comparison': { recipe: 'read-comparison', nodes: ['duplicateCard'], cues: ['paper-tick'], occurrence: 'first' },
      'lift-duplicate': { recipe: 'lift-duplicate', nodes: ['duplicateCard'], cues: ['hinge-tick'], occurrence: 'first' },
      'lift-cloth-guard': { recipe: 'lift-cloth-guard', nodes: ['clothGuard'], cues: ['linen-rasp'], occurrence: 'first' },
      'read-repair-note': { recipe: 'read-repair-note', nodes: ['clothGuard'], cues: ['linen-tick'], occurrence: 'first' },
      leave: { recipe: 'leave', nodes: ['doorLever', 'doorLatch', 'doorLeaf'], cues: ['latch', 'hinge'], occurrence: 'first' },
    };
    for (const [verb, state] of fixtures) {
      const result = step(state, { type: 'activate', control: verb, captured: capturePress(state, verb) });
      expect(result.state.feedback).toMatchObject({
        verbId: verb, motionRecipeId: expected[verb].recipe, nodeIds: expected[verb].nodes,
        audioCueIds: expected[verb].cues, occurrence: expected[verb].occurrence,
      });
      expect(result.state.feedback?.priorSettledPose).toEqual(state.snapshot);
    }
    expect(CODEX_ROOM_RECORDS).toHaveLength(9);
  });
});
