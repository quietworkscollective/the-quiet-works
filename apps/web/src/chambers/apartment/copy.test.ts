import { describe, expect, it } from 'vitest';
import { APARTMENT_RECORDS, HINT_ROWS, OBJECTS, STATIONS, VERBS } from './contract.ts';
import { COPY } from './copy.ts';
import { apartmentView, initialApartmentState } from './model.ts';

describe('Apartment public copy contract', () => {
  it('covers every station, object, verb and record title without retired pathways', () => {
    expect(Object.keys(COPY.station).sort()).toEqual(STATIONS.map(({ id }) => id).sort());
    expect(Object.keys(COPY.object).sort()).toEqual(OBJECTS.map(({ id }) => id).sort());
    expect(Object.keys(COPY.verb).sort()).toEqual([...VERBS].sort());
    expect(Object.keys(COPY.recordTitle).sort()).toEqual(APARTMENT_RECORDS.map(({ id }) => id).sort());
    expect(Object.keys(COPY.utility)).toEqual(['leave', 'objects', 'hint', 'archive', 'close', 'retry-3d', 'retry-record']);
  });

  it('contains all 25 three-rung hints and physical feedback copy', () => {
    expect(Object.keys(COPY.hint).sort()).toEqual([...HINT_ROWS].sort());
    for (const row of HINT_ROWS) expect(Object.keys(COPY.hint[row])).toEqual(['nudge', 'pointer', 'direct']);
    expect(COPY.action['reread-saucer']).toBe('Saucer already turned.');
    expect(COPY.action['set-cup-down-raised']).toBe(COPY.action['set-cup-down-turned']);
    expect(COPY.physical['table-plate']).toBe('EVIDENCE NOTES:\nAPARTMENT - TABLE TRANSMITTER');
    expect(COPY.description['table-plate-canonical']).toBe('EVIDENCE NOTES: APARTMENT - TABLE TRANSMITTER');
    expect(COPY.physical['flap-stencil']).toBe('LINE: CERTIFICATION / VIA: THE EXCHANGE');
    expect(COPY.reader.correspondenceLabel).toBe('Fictional correspondence');
  });

  it('projects only the arrival question and no found entries, count, or completion inventory', () => {
    const projection = apartmentView(initialApartmentState());
    expect(projection.caption).toBe(COPY.persistent.question);
    expect(projection.archive).toEqual({ records: [], emptyText: COPY.archive.empty });
    expect(JSON.stringify(projection)).not.toMatch(/\b(?:total|count|completion inventory)\b/i);
  });

  it('uses the canonical tested caption as the persistent result', () => {
    const state = initialApartmentState({
      version: 1, flapOpen: true, tested: true, wheelAngle: 15, shutterOpen: true, repairCoverOpen: false,
      phoneUp: false, cupPose: 'seated', listOpen: false, cushionUp: false, billOpen: false,
      servicePapersOpen: false, saucerNoteOpen: false, tablePlateRaised: false, serviceTagTurned: false,
      found: ['a-transmission-recorded'],
    });
    expect(apartmentView(state).caption).toBe(COPY.persistent.result);
  });
});
