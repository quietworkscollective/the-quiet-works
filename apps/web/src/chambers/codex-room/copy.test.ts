import { describe, expect, it } from 'vitest';
import { OBJECTS, STATIONS, VERBS, CODEX_ROOM_RECORDS } from './contract.ts';
import { COPY } from './copy.ts';

describe('Codex Room copy contract', () => {
  it('covers every station, object and verb from the public name contract', () => {
    expect(Object.keys(COPY.station).sort()).toEqual(STATIONS.map(({ id }) => id).sort());
    expect(Object.keys(COPY.object).sort()).toEqual(OBJECTS.map(({ id }) => id).sort());
    expect(Object.keys(COPY.verb).sort()).toEqual([...VERBS].sort());
    expect(Object.keys(COPY.recordTitle).sort()).toEqual(CODEX_ROOM_RECORDS.map(({ id }) => id).sort());
  });

  it('provides three authored rungs for each finite hint row', () => {
    for (const [row, rungs] of Object.entries(COPY.hint)) {
      expect(rungs, row).toHaveLength(3);
      expect(rungs.every((rung) => rung.length > 0)).toBe(true);
    }
  });

  it('uses only the project dash convention', () => {
    expect(JSON.stringify(COPY)).not.toContain('\u2014');
    expect(COPY.room.heading).toBe('The Codex Room');
    expect(COPY.utility).toMatchObject({ objects: 'Objects', hint: 'Hint', archive: 'Archive', close: 'Close' });
    expect(COPY.provenance).toMatchObject({ credit: 'Machine-made work.', review: 'pending founder review' });
    expect(COPY['notice-005'].headline).toBe('AMENDMENTS KEPT IN WORKING ORDER');
  });
});
