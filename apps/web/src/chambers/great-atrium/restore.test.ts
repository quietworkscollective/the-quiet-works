import { describe, expect, it } from 'vitest';
import { ARCHIVE_RECORDS } from './contract.ts';
import { restore, snapshot, step, type AtriumState } from './model.ts';

function found(...ids: string[]) {
  return ids.map((id) => {
    const record = ARCHIVE_RECORDS.find((item) => item.id === id)!;
    return { id: record.id, kind: record.kind, title: record.title };
  });
}

function activate(state: AtriumState, control: 'turn-bracket' | 'read-support-section') {
  return step(state, {
    type: 'activate',
    press: {
      object: 'bracket',
      control,
      intent: 'act',
      visit: state.visit,
      sheet: state.sheet,
    },
  });
}

describe('Great Atrium restore', () => {
  it.each([
    ['parked', false, 'Where did the request for a signature go?', null, ''],
    ['office', false, 'Pencil at the Office.', null, 'The pencil is seated at the Office mark.'],
    ['exchange', false, 'Line drawn to THE EXCHANGE.', 'Onward enquiries: THE EXCHANGE. Connection: CERTIFICATION.', 'The inbound record is under TOMORROW ENGINE.'],
    ['tomorrow', false, 'Line drawn to TOMORROW ENGINE.', 'INBOUND RECORD: THE EXCHANGE / CERTIFICATION enquiries forwarded here. Routing only; no approval issued.', 'The ticket return address is at the front of the holder.'],
    ['returned', true, 'Circuit traced', 'RETURN ENQUIRY TO: CERTIFICATION OFFICE - ROUTING TRAY.', 'The supports are exposed.'],
  ] as const)('re-enters %s with its successful caption and evidence', (phase, circuitTraced, caption, lastQuotation, observation) => {
    const state = restore({ version: 1, phase, circuitTraced, found: [] }, null, [], 0);
    expect(state.caption).toBe(caption);
    expect(state.lastQuotation).toBe(lastQuotation);
    expect(state.observation).toBe(observation);
  });

  it('falls back from a malformed pose while retaining recognized findings and inferred parts', () => {
    const state = restore({
      version: 1,
      phase: 'not-a-phase',
      circuitTraced: false,
      found: ['assembly-ledger', 'packing-shim'],
    }, null, found('open-bracket'), 0);
    expect(state.phase).toBe('parked');
    expect(state.found).toEqual(['assembly-ledger', 'open-bracket', 'packing-shim']);
    expect(state.bracketTurned).toBe(true);
    expect(state.armTilted).toBe(true);
    expect(state.tagLifted).toBe(true);
    expect(state.station).toBe('inspection-table');
    expect(state.object).toBe('drawing');
    expect(state.panel).toBeNull();
  });

  it('infers bracket, arm, exposed holes, tag, and spare poses from their associated findings', () => {
    const state = restore({
      phase: 'exchange',
      found: ['unfinished-section', 'the-belt-stop', 'a-ruler-under-the-foot'],
    }, null, found('assembly-ledger', 'repair-thread'), 0);
    expect(snapshot(state)).toMatchObject({
      version: 1,
      phase: 'exchange',
      circuitTraced: false,
      bracketTurned: true,
      armTilted: true,
      tagLifted: true,
      spareTurned: true,
    });
    expect(state.leatherExposed).toBe(true);
    expect(state.found).toContain('a-ruler-under-the-foot');
  });

  it('restores completion from either the bit or the filed diagram and repairs one missing counterpart', () => {
    const fromBit = restore({ version: 1, phase: 'tomorrow', circuitTraced: true, found: [] }, null, [], 0);
    expect(fromBit.phase).toBe('tomorrow');
    expect(fromBit.found).toEqual(['operating-diagram-return-circuit']);

    const fromRecord = restore({ version: 1, phase: 'exchange', circuitTraced: false, found: [] }, null, found('operating-diagram-return-circuit'), 0);
    expect(fromRecord.circuitTraced).toBe(true);
    expect(fromRecord.phase).toBe('exchange');
    expect(fromRecord.found).toEqual(['operating-diagram-return-circuit']);
  });

  it('returns a stray Returned phase to Parked without completion evidence but keeps optional findings', () => {
    const state = restore({ version: 1, phase: 'returned', circuitTraced: false, found: ['repair-thread'] }, null, [], 0);
    expect(state.phase).toBe('parked');
    expect(state.found).toEqual(['repair-thread']);
    expect(state.tagLifted).toBe(true);
  });

  it.each(['office', 'exchange', 'tomorrow'] as const)('keeps completed replay leg %s', (phase) => {
    const state = restore({ version: 1, phase, circuitTraced: true, found: [] }, null, [], 0);
    expect(state.phase).toBe(phase);
    expect(state.circuitTraced).toBe(true);
    expect(state.found).toContain('operating-diagram-return-circuit');
  });

  it('derives both reference covers from local and source-room findings', () => {
    const state = restore(null, null, [
      ...found('office-inspection'),
      { id: 'memo-001', kind: 'memo' },
      { id: 'dispatch-ticket', kind: 'memo' },
    ], 0);
    expect(state.officeCopyOpen).toBe(true);
    expect(state.tomorrowCopyOpen).toBe(true);
    expect(state.officeSourceFound).toBe(true);
    expect(state.tomorrowSourceFound).toBe(true);
  });

  it('re-enters at the wide table and makes a late reader result inert after a new visit', () => {
    let state = restore(null, null, [], 0);
    state = { ...state, station: 'inspection-table', object: 'bracket' };
    const pending = activate(state, 'turn-bracket').state;
    const reading = activate(pending, 'read-support-section').state;
    expect(reading.readerStatus).toBe('loading');
    const returned = restore(snapshot(reading), reading, found('unfinished-section'), 1);
    expect(returned.visit).toBeGreaterThan(reading.visit);
    expect(returned.station).toBe('inspection-table');
    expect(returned.object).toBe('drawing');
    expect(returned.panel).toBeNull();
    const stale = step(returned, {
      type: 'reader-resolved',
      request: reading.request,
      item: { id: 'unfinished-section', kind: 'memo', body: ['synthetic test fixture'] },
    });
    expect(stale.state.readerStatus).toBe('closed');
    expect(stale.state.panel).toBeNull();
    expect(snapshot(stale.state)).toEqual(snapshot(returned));
  });
});
