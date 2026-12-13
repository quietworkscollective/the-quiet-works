import { describe, expect, it } from 'vitest';
import type { ControlId, Destination } from './contract.ts';
import {
  availableActions,
  capturedPress,
  greatAtriumRuntime,
  restore,
  snapshot,
  step,
  view,
  type AtriumState,
  type AtriumEffect,
} from './model.ts';

function fresh(): AtriumState {
  return restore(null, null, [], 0);
}

function press(state: AtriumState, controlId: ControlId) {
  const roomControls: readonly ControlId[] = ['leave', 'back-to-table', 'objects', 'hint', 'archive', 'close', 'retry-3d'];
  const action = {
    objectId: roomControls.includes(controlId) ? 'room' as const
      : controlId.startsWith('dest-') || controlId.startsWith('read-line-') ? 'drawing' as const
        : state.object,
    controlId,
    label: controlId,
    intent: controlId === 'trace-again' ? 'restart' as const
      : controlId.startsWith('read-line-') ? 'review' as const : 'act' as const,
  };
  return step(state, { type: 'activate', press: capturedPress(state, action) });
}

function atPhase(phase: AtriumState['phase']): AtriumState {
  let state = fresh();
  if (phase === 'parked') return state;
  state = press(state, 'trace-return').state;
  if (phase === 'office') return state;
  state = press(state, 'dest-exchange').state;
  if (phase === 'exchange') return state;
  state = press(state, 'dest-tomorrow').state;
  if (phase === 'tomorrow') return state;
  return press(state, 'dest-office-return').state;
}

function commitEffects(effects: readonly AtriumEffect[]) {
  return effects.filter((effect) => effect.type === 'commit');
}

describe('Great Atrium reducer', () => {
  it('projects the support inscription separately from its first filing and repeats it', () => {
    let state = step(fresh(), { type: 'select-object', id: 'bracket' }).state;
    state = press(state, 'turn-bracket').state;

    const first = press(state, 'read-support-section');
    expect(view(first.state)).toMatchObject({
      caption: 'Central gap: reserved capacity. Loads carried by outer bearings.',
      observation: 'Central gap: reserved capacity. Loads carried by outer bearings.',
      filing: {
        id: 'unfinished-section',
        text: 'Filed in Archive: Unfinished section.',
      },
    });

    const ready = step(first.state, {
      type: 'reader-resolved',
      request: first.state.request,
      item: { id: 'unfinished-section', kind: 'memo', body: ['synthetic fixture'] },
    }).state;
    expect(view(ready)).toMatchObject({
      caption: 'Central gap: reserved capacity. Loads carried by outer bearings.',
      observation: 'Central gap: reserved capacity. Loads carried by outer bearings.',
    });

    const closed = press(ready, 'close').state;
    const repeated = press(closed, 'read-support-section');
    expect(view(repeated.state)).toMatchObject({
      caption: 'Central gap: reserved capacity. Loads carried by outer bearings.',
      observation: 'Central gap: reserved capacity. Loads carried by outer bearings.',
      filing: null,
    });
  });

  it('covers every destination in every phase without drawing a wrong or repeated leg', () => {
    const rows: readonly { phase: AtriumState['phase']; correct: Destination | null; target: Destination | null }[] = [
      { phase: 'parked', correct: null, target: null },
      { phase: 'office', correct: 'exchange', target: 'exchange' },
      { phase: 'exchange', correct: 'tomorrow', target: 'tomorrow' },
      { phase: 'tomorrow', correct: 'office-return', target: 'office-return' },
      { phase: 'returned', correct: null, target: null },
    ];
    const controls: Readonly<Record<Destination, ControlId>> = {
      exchange: 'dest-exchange',
      tomorrow: 'dest-tomorrow',
      'office-return': 'dest-office-return',
    };

    for (const row of rows) {
      for (const destination of ['exchange', 'tomorrow', 'office-return'] as const) {
        let state = atPhase(row.phase);
        if (row.phase !== 'parked' && row.phase !== 'returned') {
          state = press(press(state, 'hint').state, 'hint').state;
        }
        const before = snapshot(state);
        const result = press(state, controls[destination]);

        if (row.phase === 'returned') {
          expect(result.state.phase).toBe('returned');
          expect(result.state.sourceReview).toBe(['exchange', 'tomorrow', 'office-return'].indexOf(destination) + 1);
          expect(commitEffects(result.effects)).toHaveLength(0);
          expect(snapshot(result.state)).toEqual(before);
        } else if (destination === row.correct) {
          expect(result.state.phase).toBe(row.phase === 'office' ? 'exchange' : row.phase === 'exchange' ? 'tomorrow' : 'returned');
          expect(commitEffects(result.effects)).toHaveLength(1);
          if (row.phase === 'tomorrow') {
            expect(result.state.circuitTraced).toBe(true);
            expect(result.state.found).toContain('operating-diagram-return-circuit');
          }
        } else {
          expect(result.state.phase).toBe(row.phase);
          expect(result.state.highlightedDestination).toBe(row.target);
          if (row.target === null) expect(view(result.state).addressMark).toBeNull();
          else expect(view(result.state).addressMark).toMatchObject({ border: true, underline: true });
          expect(result.state.hintRung).toBe(row.phase === 'parked' ? 0 : 2);
          expect(result.state.contact?.contact).toBe('stop');
          expect(commitEffects(result.effects)).toHaveLength(0);
          expect(snapshot(result.state)).toEqual(before);
        }
      }
    }
  });

  it('commits the start press before any finding and exposes a receipt only after the write result', () => {
    const state = fresh();
    expect(view(state).receipt).toBeNull();
    const result = press(state, 'trace-return');
    expect(result.state.phase).toBe('office');
    expect(result.state.found).toEqual([]);
    expect(commitEffects(result.effects)).toEqual([{
      type: 'commit',
      snapshot: snapshot(result.state),
      expectedArchiveEpoch: state.archiveEpoch,
    }]);
    expect(view(result.state).receipt).toBeNull();
    expect(view(greatAtriumRuntime.withWriteResult(result.state, 'device')).receipt?.text).toBe('This trace stays on this device.');
    expect(view(greatAtriumRuntime.withWriteResult(result.state, 'visit')).receipt?.text).toBe('This trace lasts for this visit.');
  });

  it('restores the current store state after a stale archive epoch', () => {
    const stale = atPhase('tomorrow');
    const forgotten = greatAtriumRuntime.withWriteResult(stale, 'stale-epoch', {
      snapshot: null,
      found: [],
      archiveEpoch: 1,
    });
    expect(forgotten).toMatchObject({
      phase: 'parked',
      circuitTraced: false,
      found: [],
      archiveEpoch: 1,
      saveReceipt: 'unattempted',
      panel: null,
      station: 'inspection-table',
      object: 'drawing',
    });
    const afterForget = press(forgotten, 'dest-office-return');
    expect(afterForget.state.phase).toBe('parked');
    expect(commitEffects(afterForget.effects)).toHaveLength(0);

    const imported = greatAtriumRuntime.withWriteResult(stale, 'stale-epoch', {
      snapshot: snapshot(atPhase('office')),
      found: [],
      archiveEpoch: 2,
    });
    expect(imported.phase).toBe('office');
    expect(imported.archiveEpoch).toBe(2);
    const afterImport = press(imported, 'dest-exchange');
    expect(afterImport.state.phase).toBe('exchange');
    expect(commitEffects(afterImport.effects)).toMatchObject([{ expectedArchiveEpoch: 2 }]);
  });

  it('shows all four hint phases, underlines only rung two, saturates at direct, and resets on a phase change', () => {
    for (const phase of ['parked', 'office', 'exchange', 'tomorrow', 'returned'] as const) {
      let state = atPhase(phase);
      for (const rung of [1, 2, 3, 3] as const) {
        const result = press(state, 'hint');
        state = result.state;
        expect(state.hintRung).toBe(rung);
        expect(view(state).hint?.text).toBeTruthy();
        expect(view(state).hintUnderlineTarget !== null).toBe(rung === 2);
        expect(commitEffects(result.effects)).toHaveLength(0);
      }
    }
    const office = atPhase('office');
    const hinted = press(press(office, 'hint').state, 'hint').state;
    const advanced = press(hinted, 'dest-exchange').state;
    expect(advanced.hintRung).toBe(0);
    expect(advanced.hintText).toBeNull();
  });

  it('rejects a captured restart after it has started a new sheet', () => {
    const returned = atPhase('returned');
    const action = availableActions(returned).find((item) => item.controlId === 'trace-again')!;
    const captured = capturedPress(returned, action);
    const first = step(returned, { type: 'activate', press: captured });
    expect(first.state.phase).toBe('office');
    expect(commitEffects(first.effects)).toHaveLength(1);
    const repeated = step(first.state, { type: 'activate', press: captured });
    expect(repeated.state.phase).toBe('office');
    expect(repeated.state.sheet).toBe(first.state.sheet);
    expect(repeated.state.caption).toBe('Pencil at the Office.');
    expect(commitEffects(repeated.effects)).toHaveLength(0);
  });

  it('rejects the captured final destination after the first press completes the circuit', () => {
    const tomorrow = atPhase('tomorrow');
    const action = availableActions(tomorrow).find((item) => item.controlId === 'dest-office-return')!;
    const captured = capturedPress(tomorrow, action);
    const first = step(tomorrow, { type: 'activate', press: captured });
    expect(first.state.phase).toBe('returned');
    expect(first.state.circuitTraced).toBe(true);
    expect(commitEffects(first.effects)).toHaveLength(1);
    const repeated = step(first.state, { type: 'activate', press: captured });
    expect(repeated.state.phase).toBe('returned');
    expect(repeated.state.sourceReview).toBeNull();
    expect(repeated.state.found.filter((id) => id === 'operating-diagram-return-circuit')).toHaveLength(1);
    expect(snapshot(repeated.state)).toEqual(snapshot(first.state));
    expect(commitEffects(repeated.effects)).toHaveLength(0);
  });

  it('restores a partial replay while retaining the filed result and single diagram', () => {
    const returned = atPhase('returned');
    let replay = press(returned, 'trace-again').state;
    replay = press(replay, 'dest-exchange').state;
    const restored = restore(snapshot(replay), replay, replay.found.map((id) => ({
      id,
      kind: 'memo' as const,
      title: id,
    })), replay.archiveEpoch);
    expect(restored.phase).toBe('exchange');
    expect(restored.circuitTraced).toBe(true);
    expect(view(restored).result).toEqual([
      'Enquiry returned to the Office routing tray.',
      'Outer bearings and recorded repairs carry the structure.',
    ]);
    expect(restored.found.filter((id) => id === 'operating-diagram-return-circuit')).toHaveLength(1);
  });

  it('finishes a replay without filing a second diagram or showing a new filing acknowledgement', () => {
    let state = atPhase('returned');
    state = press(state, 'trace-again').state;
    state = press(state, 'dest-exchange').state;
    state = press(state, 'dest-tomorrow').state;
    const final = press(state, 'dest-office-return');
    expect(final.state.phase).toBe('returned');
    expect(final.state.newlyFiled).toBeNull();
    expect(final.state.found.filter((id) => id === 'operating-diagram-return-circuit')).toHaveLength(1);
    expect(view(final.state).filing).toBeNull();
    expect(view(final.state).filingTitle).toBe('Operating diagram - return circuit');
    expect(commitEffects(final.effects)).toHaveLength(1);
  });

  it('keeps an earned record and pose when reading fails, then retries only that record', () => {
    let state = restore(null, null, [], 0);
    state = step(state, { type: 'select-object', id: 'bracket' }).state;
    state = press(state, 'turn-bracket').state;
    const reading = press(state, 'read-support-section');
    expect(reading.state.bracketTurned).toBe(true);
    expect(reading.state.found).toContain('unfinished-section');
    expect(commitEffects(reading.effects)).toHaveLength(1);
    const request = reading.state.request;
    const failedResult = step(reading.state, { type: 'reader-resolved', request, item: null });
    const failed = failedResult.state;
    expect(failed.readerStatus).toBe('failed');
    expect(failed.found).toContain('unfinished-section');
    expect(failed.bracketTurned).toBe(true);
    expect(commitEffects(failedResult.effects)).toHaveLength(0);
    expect(snapshot(failed)).toEqual(snapshot(reading.state));
    expect(view(failed).readerActions[0]).toMatchObject({ label: 'Retry', id: 'unfinished-section' });
    const retry = step(failed, { type: 'open-found', id: 'unfinished-section' });
    expect(retry.state.readerId).toBe('unfinished-section');
    expect(retry.effects).toEqual([expect.objectContaining({ type: 'open-record', id: 'unfinished-section' })]);
    const closed = press(failed, 'close').state;
    const late = step(closed, {
      type: 'reader-resolved',
      request,
      item: { id: 'unfinished-section', kind: 'memo', body: ['synthetic fixture'] },
    });
    expect(view(late.state).reader).toBeNull();
    expect(late.state.panel).toBeNull();
  });

  it('keeps a source paper id distinct from its Atrium finding and retries that exact paper', () => {
    let state = step(fresh(), { type: 'select-object', id: 'office-inspection' }).state;
    const reading = press(state, 'open-reference-copy');
    expect(reading.state.found).toContain('office-inspection');
    expect(reading.state.readerId).toBe('memo-001');
    expect(reading.effects).toContainEqual({ type: 'open-reference', source: 'memo-001', request: reading.state.request });
    state = step(reading.state, { type: 'reader-resolved', request: reading.state.request, item: null }).state;
    expect(state.found).toContain('office-inspection');
    expect(state.readerId).toBe('memo-001');
    const retry = step(state, {
      type: 'retry-reader', id: 'memo-001', request: state.request, visit: state.visit,
    });
    expect(retry.effects).toContainEqual({ type: 'open-reference', source: 'memo-001', request: retry.state.request });
    const lateFirstRead = step(retry.state, {
      type: 'reader-resolved', request: state.request, item: { id: 'memo-001', kind: 'memo', body: ['synthetic fixture'] },
    });
    expect(lateFirstRead.state.readerStatus).toBe('loading');
    expect(lateFirstRead.state.readerItem).toBeNull();
  });

  it('keeps source review, reader resolution, panel navigation, and graphics loss inert to the pencil', () => {
    let state = atPhase('tomorrow');
    const before = snapshot(state);
    const review = press(state, 'read-line-1');
    expect(review.state.phase).toBe('tomorrow');
    expect(review.state.lastQuotation).toContain('Onward enquiries');
    expect(commitEffects(review.effects)).toHaveLength(0);
    state = review.state;
    const losing = step(state, { type: 'graphics-lost' });
    expect(losing.state.graphics).toBe('text');
    expect(snapshot(losing.state)).toEqual(before);
    expect(view(losing.state).controls.some((control) => control.controlId === 'retry-3d')).toBe(true);
    const returned = step(losing.state, { type: 'retry-3d' }).state;
    expect(returned.graphics).toBe('loading');
    expect(snapshot(returned)).toEqual(before);
  });

  it('projects contact and release as separate visible states and leaves the exit available', () => {
    const state = fresh();
    const action = availableActions(state).find((item) => item.controlId === 'trace-return')!;
    const captured = capturedPress(state, action);
    const down = step(state, { type: 'press-down', press: captured }).state;
    expect(view(down).feedback?.contact).toBe('pressed');
    const up = step(down, { type: 'activate', press: captured }).state;
    expect(view(up).feedback?.contact).toBe('released');
    expect(view(up).contactSerial).toBeGreaterThan(view(down).contactSerial);
    expect(availableActions(up).some((item) => item.controlId === 'leave')).toBe(true);
    expect(view(up).exit).toMatchObject({ label: 'Leave', destination: 'Return to the corridor' });
  });

  it('opens the five-action Tomorrow overflow in order and restores focus to its opener', () => {
    const state = atPhase('tomorrow');
    const drawingActions = view(state).controls.filter((control) => control.objectId === 'drawing');
    expect(drawingActions.map((control) => control.controlId)).toEqual([
      'more-actions', 'dest-exchange', 'dest-tomorrow', 'dest-office-return',
    ]);
    expect(view(state).overflow.map((control) => control.controlId)).toEqual(['read-line-1', 'read-line-2']);
    const opened = press(state, 'more-actions').state;
    const closed = press(opened, 'close').state;
    expect(closed.focusTarget).toBe('ga-more-actions');
  });
});
