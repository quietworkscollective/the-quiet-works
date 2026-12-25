import { describe, expect, it, vi } from 'vitest';
import { CHAMBERS, type ChamberId } from './chambers.ts';
import {
  createDiscoveryStore,
  DISCOVERY_STORAGE_KEY,
  hasCountSurface,
  type Finding,
  type StorageLike,
} from './discoveries.ts';
import type { GreatAtriumRecordId } from './greatAtriumProgress.ts';
import { APARTMENT_RECORDS, initialApartmentSnapshot } from './apartmentProgress.ts';
import { CODEX_ROOM_RECORDS, initialCodexRoomSnapshot } from './codexRoomProgress.ts';

const OFFICE: ChamberId = 'certification-office';
const OTHER: ChamberId = 'tomorrow-engine';
const OFFICE_TOTALS = CHAMBERS.find((c) => c.id === OFFICE)!.findings;

const memo = (n: number): Finding => ({ id: `memo-${String(n).padStart(3, '0')}`, kind: 'memo' });
const secret = (n: number): Finding => ({ id: `secret-${n}`, kind: 'secret' });

/** What a browser throws from setItem when the quota is spent. */
class DOMExceptionLike extends Error {
  constructor(name: string) {
    super(name);
    this.name = name;
  }
}

/** In-memory storage that records every call and can be told to refuse. */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const reads: string[] = [];
  const writes: { key: string; value: string }[] = [];
  const removes: string[] = [];
  const storage = {
    data,
    reads,
    writes,
    removes,
    failReads: false,
    failWrites: false,
    failRemoves: false,
    getItem(key: string): string | null {
      reads.push(key);
      if (storage.failReads) throw new Error('storage blocked');
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (storage.failWrites) throw new DOMExceptionLike('QuotaExceededError');
      writes.push({ key, value });
      data.set(key, value);
    },
    removeItem(key: string): void {
      if (storage.failRemoves) throw new Error('storage blocked');
      removes.push(key);
      data.delete(key);
    },
  };
  return storage;
}

/** A document as a visitor's file or the storage key would hold it. */
function documentOf(found: Record<string, unknown>, recognitions: unknown = []): string {
  return JSON.stringify({ version: 1, found, recognitions });
}

const VALID = documentOf({ [OFFICE]: [memo(1), secret(1)] });

describe('a fresh store', () => {
  it('starts empty, with a count for every open chamber and none for sealed ones', () => {
    const store = createDiscoveryStore(memoryStorage());
    expect(store.getState()).toEqual({ version: 1, found: {}, recognitions: [] });
    expect(store.counts()).toEqual(CHAMBERS.filter((chamber) => chamber.status === 'open' && chamber.id !== 'exchange' && chamber.id !== 'outline-room' && chamber.id !== 'apartment').map((chamber) => ({
      chamber: chamber.id,
      papers: { found: 0, total: chamber.findings.papers },
      secrets: { found: 0, total: chamber.findings.secrets },
    })));
  });

  it('awards no recognitions yet, however much is found', () => {
    const store = createDiscoveryStore(null);
    for (let n = 1; n <= OFFICE_TOTALS.papers; n += 1) store.record(OFFICE, memo(n));
    for (let n = 1; n <= OFFICE_TOTALS.secrets; n += 1) store.record(OFFICE, secret(n));
    expect(store.getState().recognitions).toEqual([]);
  });

  it('hands out a frozen state, so a consumer cannot change it behind the store', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    const state = store.getState();
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state.found)).toBe(true);
    expect(Object.isFrozen(state.found[OFFICE])).toBe(true);
    expect(Object.isFrozen(state.recognitions)).toBe(true);
  });
});

describe('recording findings', () => {
  it('touches nothing until the first record: not creating, reading, exporting, a rejected import or subscribing', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.subscribe(() => {});
    store.getState();
    store.has(OFFICE, 'memo-001');
    store.counts();
    store.exportText();
    expect(store.importText('not json')).toBe(false);
    expect(store.importText(documentOf({ nowhere: [] }))).toBe(false);
    expect(storage.writes).toEqual([]);
    expect(storage.removes).toEqual([]);
    expect(storage.data.size).toBe(0);
  });

  it('writes the key on the first record, and only that key from then on', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    expect(storage.writes.map((w) => w.key)).toEqual([DISCOVERY_STORAGE_KEY]);
    store.record(OFFICE, secret(1));
    store.record(OTHER, memo(2));
    expect(storage.writes.every((w) => w.key === DISCOVERY_STORAGE_KEY)).toBe(true);
    expect([...storage.data.keys()]).toEqual([DISCOVERY_STORAGE_KEY]);
  });

  it('stores the version 6 Tomorrow payload in the same document without altering Office findings', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, { id: 'office-expired-approval', kind: 'line', title: 'Expired Approval — Sample' });
    store.setRoomState('tomorrow-engine', {
      scriptVersion: 6,
      phase: 'braked',
      station: 'winding-control',
      sleeveOpen: true,
      stopTabOpen: false,
      completed: false,
    });
    const written = JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!);
    expect(written.roomState['tomorrow-engine']).toEqual({
      scriptVersion: 6,
      phase: 'braked',
      station: 'winding-control',
      sleeveOpen: true,
      stopTabOpen: false,
      completed: false,
    });
    expect(written.found[OFFICE]).toEqual([{ id: 'office-expired-approval', kind: 'line', title: 'Expired Approval — Sample' }]);
    expect(store.getRoomState('tomorrow-engine')).toEqual(written.roomState['tomorrow-engine']);
    store.record('tomorrow-engine', { id: 'unused-hour', kind: 'specimen', title: 'Unused Hour' });
    expect(store.getRoomState('tomorrow-engine')).toEqual(written.roomState['tomorrow-engine']);
    expect(store.getState().found[OFFICE]).toEqual([{ id: 'office-expired-approval', kind: 'line', title: 'Expired Approval — Sample' }]);
    expect(store.getState().found['tomorrow-engine']).toEqual([{ id: 'unused-hour', kind: 'specimen', title: 'Unused Hour' }]);
  });

  it('keeps an older Tomorrow payload inert and leaves other room records readable', () => {
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: { [OFFICE]: [memo(1)] },
        recognitions: [],
        roomState: { 'tomorrow-engine': { path: 'wind', unusedHour: true, lunchNoteRead: true } },
      }),
    });
    const store = createDiscoveryStore(storage);
    expect(store.getState().found[OFFICE]).toEqual([memo(1)]);
    expect(store.getRoomState('tomorrow-engine')).toEqual({ path: 'wind', unusedHour: true, lunchNoteRead: true });
  });

  it('stores the versioned document and nothing more: no timestamps, no content, no tokens', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    // A caller that hands over a whole sealed item still leaves only its id and kind behind.
    store.record(OFFICE, { id: 'duck-requisition', kind: 'secret', body: ['plaintext'], token: 'abc' } as Finding);
    store.record(OFFICE, memo(1));
    const stored = storage.data.get(DISCOVERY_STORAGE_KEY)!;
    expect(JSON.parse(stored)).toEqual({
      version: 1,
      found: {
        [OFFICE]: [
          { id: 'duck-requisition', kind: 'secret' },
          { id: 'memo-001', kind: 'memo' },
        ],
      },
      recognitions: [],
    });
    expect(stored).not.toMatch(/plaintext|token/);
  });

  it('writes chambers in corridor order, whichever one was found in first', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OTHER, memo(1));
    store.record(OFFICE, memo(1));
    const order = CHAMBERS.map((c) => c.id).filter((id) => id === OFFICE || id === OTHER);
    expect(Object.keys(JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!).found)).toEqual(order);
  });

  it('records the same finding once, in storage and in subscribers', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    store.record(OFFICE, memo(1));
    store.record(OFFICE, memo(1));
    store.record(OFFICE, { id: 'memo-001', kind: 'secret' });
    expect(store.getState().found[OFFICE]).toEqual([memo(1)]);
    expect(storage.writes).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps one id found in two chambers as two findings', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    store.record(OTHER, memo(1));
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
    expect(store.has(OTHER, 'memo-001')).toBe(true);
    expect(store.has('great-atrium', 'memo-001')).toBe(false);
  });

  it('ignores a finding it cannot store: unknown chamber, bad id, bad kind', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    store.record('basement' as ChamberId, memo(1));
    store.record('__proto__' as ChamberId, memo(1));
    store.record(OFFICE, { id: 'Not A Slug', kind: 'memo' });
    store.record(OFFICE, { id: 'x'.repeat(65), kind: 'memo' });
    store.record(OFFICE, { id: 'memo-001', kind: 'diary' as Finding['kind'] });
    store.record(OFFICE, null as unknown as Finding);
    expect(store.getState().found).toEqual({});
    expect(storage.writes).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('answers has() for a chamber it does not know without throwing', () => {
    const store = createDiscoveryStore(null);
    expect(store.has('__proto__' as ChamberId, 'memo-001')).toBe(false);
    expect(store.has('constructor' as ChamberId, 'memo-001')).toBe(false);
  });
});

describe('reading storage', () => {
  it('restores what an earlier visit stored', () => {
    const storage = memoryStorage();
    const first = createDiscoveryStore(storage);
    first.record(OFFICE, memo(1));
    first.record(OFFICE, secret(2));
    const second = createDiscoveryStore(storage);
    expect(second.getState()).toEqual(first.getState());
    expect(second.has(OFFICE, 'secret-2')).toBe(true);
  });

  it.each([
    ['another version', JSON.stringify({ version: 2, found: {}, recognitions: [] })],
    ['text that is not JSON', 'unheld'],
    ['an unknown chamber', documentOf({ basement: [memo(1)] })],
    ['a wrong type', JSON.stringify({ version: 1, found: [], recognitions: [] })],
    ['an oversize value', `${VALID}${' '.repeat(64 * 1024)}`],
  ])('ignores %s: starts empty, and neither erases nor writes until a record', (_name, stored) => {
    const storage = memoryStorage({ [DISCOVERY_STORAGE_KEY]: stored });
    const store = createDiscoveryStore(storage);
    expect(store.getState()).toEqual({ version: 1, found: {}, recognitions: [] });
    expect(storage.writes).toEqual([]);
    expect(storage.removes).toEqual([]);
    store.record(OFFICE, memo(1));
    expect(JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!)).toMatchObject({ version: 1 });
    expect(createDiscoveryStore(storage).has(OFFICE, 'memo-001')).toBe(true);
  });

  it('starts empty, without throwing, when storage refuses the read', () => {
    const storage = memoryStorage();
    storage.failReads = true;
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
  });
});

describe('counts', () => {
  it('counts papers as memos and secrets as secrets, against the room totals', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    store.record(OFFICE, memo(2));
    store.record(OFFICE, memo(3));
    store.record(OFFICE, secret(1));
    store.record(OFFICE, { id: 'the-fifth', kind: 'payoff' });
    store.record(OFFICE, { id: 'a-line', kind: 'line' });
    expect(store.counts()).toEqual(CHAMBERS.filter((chamber) => chamber.status === 'open' && chamber.id !== 'exchange' && chamber.id !== 'outline-room' && chamber.id !== 'apartment').map((chamber) => ({
      chamber: chamber.id,
      papers: { found: chamber.id === OFFICE ? 3 : 0, total: chamber.findings.papers },
      secrets: { found: chamber.id === OFFICE ? 1 : 0, total: chamber.findings.secrets },
    })));
  });

  it('never reports more than the total, though every finding is kept', () => {
    const store = createDiscoveryStore(null);
    const extra = OFFICE_TOTALS.papers + 2;
    for (let n = 1; n <= extra; n += 1) store.record(OFFICE, memo(n));
    for (let n = 1; n <= OFFICE_TOTALS.secrets + 1; n += 1) store.record(OFFICE, secret(n));
    const [count] = store.counts();
    expect(count?.papers).toEqual({ found: OFFICE_TOTALS.papers, total: OFFICE_TOTALS.papers });
    expect(count?.secrets).toEqual({ found: OFFICE_TOTALS.secrets, total: OFFICE_TOTALS.secrets });
    expect(store.getState().found[OFFICE]).toHaveLength(extra + OFFICE_TOTALS.secrets + 1);
  });

  it('excludes rooms without count surfaces and includes the open Codex Room', () => {
    const store = createDiscoveryStore(null);
    store.record(OTHER, memo(1));
    expect(store.counts().map((c) => c.chamber)).toEqual(
      CHAMBERS.filter((c) => c.status === 'open' && c.id !== 'exchange' && c.id !== 'outline-room' && c.id !== 'apartment').map((c) => c.id),
    );
    expect(store.getState().found[OTHER]).toEqual([memo(1)]);
  });

  it('includes Codex in an independent open-room count catalogue', () => {
    const catalogueFixture = [
      { id: 'certification-office', status: 'open' },
      { id: 'codex-room', status: 'open' },
    ];
    expect(catalogueFixture.filter(hasCountSurface).map(({ id }) => id)).toEqual(['certification-office', 'codex-room']);
  });

  it('returns the same array until something changes, for useSyncExternalStore', () => {
    const store = createDiscoveryStore(null);
    const before = store.counts();
    expect(store.counts()).toBe(before);
    store.record(OFFICE, memo(1));
    const after = store.counts();
    expect(after).not.toBe(before);
    expect(store.counts()).toBe(after);
  });
});

describe('Apartment atomic progress', () => {
  it('isolates malformed Apartment findings on load and preserves other rooms on the next write', () => {
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: {
          [OFFICE]: [{ id: 'memo-001', kind: 'memo', title: 'Office note' }],
          apartment: [{ id: 'unpaid-bill', kind: 'unknown' }],
        },
        recognitions: [],
        roomState: {
          'tomorrow-engine': { scriptVersion: 6, phase: 'braked', station: 'winding-control', sleeveOpen: true, stopTabOpen: false, completed: false },
        },
      }),
    });
    const store = createDiscoveryStore(storage);
    expect(store.getState().found[OFFICE]).toEqual([{ id: 'memo-001', kind: 'memo', title: 'Office note' }]);
    expect(store.getState().found.apartment).toBeUndefined();
    expect(store.getRoomState('tomorrow-engine')).toEqual({ scriptVersion: 6, phase: 'braked', station: 'winding-control', sleeveOpen: true, stopTabOpen: false, completed: false });

    expect(store.commitApartment({ ...initialApartmentSnapshot(), phoneUp: true }, store.getArchiveEpoch())).toBe('device');
    const written = JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!);
    expect(written.found[OFFICE]).toEqual([{ id: 'memo-001', kind: 'memo', title: 'Office note' }]);
    expect(written.roomState['tomorrow-engine']).toEqual({ scriptVersion: 6, phase: 'braked', station: 'winding-control', sleeveOpen: true, stopTabOpen: false, completed: false });
  });

  it('isolates malformed Codex findings on load and preserves other rooms on the next write', () => {
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: {
          [OFFICE]: [{ id: 'memo-001', kind: 'memo', title: 'Office note' }],
          'codex-room': [{ id: 'codex-room-binding-order', kind: 'unknown' }],
        },
        recognitions: [],
        roomState: {
          'tomorrow-engine': { scriptVersion: 6, phase: 'braked', station: 'winding-control', sleeveOpen: true, stopTabOpen: false, completed: false },
        },
      }),
    });
    const store = createDiscoveryStore(storage);
    expect(store.getState().found[OFFICE]).toEqual([{ id: 'memo-001', kind: 'memo', title: 'Office note' }]);
    expect(store.getState().found['codex-room']).toBeUndefined();
    expect(store.getRoomState('tomorrow-engine')).not.toBeNull();
    expect(store.commitCodexRoom({ ...initialCodexRoomSnapshot(), indexRaised: true }, store.getArchiveEpoch())).toBe('device');
    const written = JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!);
    expect(written.found[OFFICE]).toEqual([{ id: 'memo-001', kind: 'memo', title: 'Office note' }]);
    expect(written.roomState['tomorrow-engine']).toEqual({ scriptVersion: 6, phase: 'braked', station: 'winding-control', sleeveOpen: true, stopTabOpen: false, completed: false });
    expect(written.roomState['codex-room'].indexRaised).toBe(true);
  });

  it('commits hardware and canonical findings together and blocks generic write paths', () => {
    const store = createDiscoveryStore(null);
    const listeners = vi.fn();
    store.subscribe(listeners);
    const snapshot = { ...initialApartmentSnapshot(), flapOpen: true, tested: true, wheelAngle: 15, found: ['a-transmission-recorded'] as const };
    expect(store.commitApartment(snapshot, 0)).toBe('visit');
    expect(store.getRoomState('apartment')).toMatchObject({ flapOpen: true, tested: true, wheelAngle: 15 });
    expect(store.getState().found.apartment).toEqual([{
      id: 'a-transmission-recorded', kind: 'payoff', title: 'Message passage recorded; content not recorded',
    }]);
    expect(listeners).toHaveBeenCalledTimes(1);
    store.record('apartment', { id: 'unpaid-bill', kind: 'memo', title: 'Changed title' });
    store.setRoomState('apartment' as never, { tested: false } as never);
    expect(store.getState().found.apartment?.[0]?.title).toBe('Message passage recorded; content not recorded');
    expect(store.getRoomState('apartment')?.tested).toBe(true);
    expect(listeners).toHaveBeenCalledTimes(1);
  });

  it('returns stale after Forget or import and preserves other rooms on a normal write', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    expect(store.commitApartment({ ...initialApartmentSnapshot(), flapOpen: true }, 0)).toBe('visit');
    expect(store.getState().found[OFFICE]).toEqual([memo(1)]);
    store.forget();
    expect(store.commitApartment({ ...initialApartmentSnapshot(), phoneUp: true }, 0)).toBe('stale-epoch');
    expect(store.getRoomState('apartment')).toBeNull();
    expect(store.importText(JSON.stringify({ version: 1, found: {}, recognitions: [] }))).toBe(true);
    expect(store.commitApartment({ ...initialApartmentSnapshot(), phoneUp: true }, 1)).toBe('stale-epoch');
  });

  it('imports global-only Apartment findings with manifest kinds and titles, in manifest order', () => {
    const store = createDiscoveryStore(null);
    const text = JSON.stringify({
      version: 1,
      found: { apartment: [
        { id: 'repair-patch', kind: 'memo', title: 'visitor title' },
        { id: 'unpaid-bill', kind: 'secret', title: 'visitor title' },
        { id: 'legacy-' + 'unlisted-id', kind: 'line' },
      ] },
      recognitions: [],
    });
    expect(store.importText(text)).toBe(true);
    expect(store.getState().found.apartment).toEqual([
      { id: 'unpaid-bill', kind: 'memo', title: 'Unpaid bill' },
      { id: 'repair-patch', kind: 'specimen', title: 'Repair patch' },
    ]);
    expect(store.getRoomState('apartment')?.found).toEqual(['unpaid-bill', 'repair-patch']);
    expect(store.getRoomState('apartment')?.tested).toBe(false);
    expect(APARTMENT_RECORDS).toHaveLength(12);
  });

  it('normalizes both save representations and retries a refused full write on the next change', () => {
    const storage = memoryStorage();
    storage.failWrites = true;
    const store = createDiscoveryStore(storage);
    const initial = { ...initialApartmentSnapshot(), phoneUp: true, found: ['missed-call'] as const };
    expect(store.commitApartment(initial, 0)).toBe('visit');
    expect(store.has('apartment', 'missed-call')).toBe(true);
    expect(store.getRoomState('apartment')?.phoneUp).toBe(true);
    storage.failWrites = false;
    expect(store.commitApartment({ ...initial, phoneUp: false }, 0)).toBe('device');
    expect(JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY) ?? '{}').found.apartment).toEqual([
      { id: 'missed-call', kind: 'memo', title: 'Missed call' },
    ]);
  });

  it('recognizes silent refusal from readback without losing visit state', () => {
    const data = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: () => {},
      removeItem: (key) => { data.delete(key); },
    };
    const store = createDiscoveryStore(storage);
    expect(store.commitApartment({ ...initialApartmentSnapshot(), listOpen: true }, 0)).toBe('visit');
    expect(store.getRoomState('apartment')?.listOpen).toBe(true);
  });
});

describe('Codex Room atomic progress', () => {
  it('commits hardware and canonical found IDs together without editorial titles', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const snapshot = { ...initialCodexRoomSnapshot(), indexRaised: true, indexSeen: true, found: ['codex-room-index', 'codex-room-binding-order'] as const };
    expect(store.commitCodexRoom(snapshot, 0)).toBe('device');
    expect(store.getRoomState('codex-room')).toEqual({ ...snapshot, found: ['codex-room-binding-order', 'codex-room-index'] });
    expect(store.getState().found['codex-room']).toEqual([
      { id: 'codex-room-binding-order', kind: 'memo' },
      { id: 'codex-room-index', kind: 'line' },
    ]);
    expect(storage.data.get(DISCOVERY_STORAGE_KEY)).not.toContain('Dispatch index');
    expect(store.counts().map(({ chamber }) => chamber)).toContain('codex-room');
  });

  it('drops retired IDs and imported titles, and rejects generic Codex writes', () => {
    const store = createDiscoveryStore(null);
    const imported = JSON.stringify({ version: 1, found: {
      'codex-room': [
        { id: 'codex-room-index', kind: 'memo', title: 'Visitor title' },
        { id: 'codex-room-pressure-mark', kind: 'secret', title: 'Retired' },
      ],
    }, recognitions: [] });
    expect(store.importText(imported)).toBe(true);
    expect(store.getState().found['codex-room']).toEqual([{ id: 'codex-room-index', kind: 'line' }]);
    const before = store.getRoomState('codex-room');
    store.record('codex-room' as ChamberId, { id: 'codex-room-binding-order', kind: 'memo' });
    store.setRoomState('codex-room' as never, { test: true } as never);
    expect(store.getRoomState('codex-room')).toEqual(before);
    expect(store.exportText()).not.toContain('Visitor title');
    expect(CODEX_ROOM_RECORDS.map(({ id }) => id)).toHaveLength(9);
  });

  it('rejects an old archive epoch and retains unrelated rooms on every valid commit', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(7));
    expect(store.commitCodexRoom({ ...initialCodexRoomSnapshot(), indexRaised: true }, 1)).toBe('stale-epoch');
    expect(store.commitCodexRoom({ ...initialCodexRoomSnapshot(), indexRaised: true }, 0)).toBe('visit');
    expect(store.getState().found[OFFICE]).toEqual([memo(7)]);
  });

  it('keeps a failed mirror in visit memory and retries the complete room and Archive document later', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(8));
    storage.failWrites = true;
    const first = { ...initialCodexRoomSnapshot(), indexRaised: true };
    expect(store.commitCodexRoom(first, 0)).toBe('visit');
    expect(store.getRoomState('codex-room')?.indexRaised).toBe(true);
    expect(store.getState().found[OFFICE]).toEqual([memo(8)]);
    storage.failWrites = false;
    expect(store.commitCodexRoom({ ...first, indexSeen: true }, 0)).toBe('device');
    const written = JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!);
    expect(written.found[OFFICE]).toEqual([memo(8)]);
    expect(written.roomState['codex-room']).toMatchObject({ indexRaised: true, indexSeen: true });
  });

  it('invalidates Codex work after Forget without deleting unrelated state through a stale commit', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(9));
    const epoch = store.getArchiveEpoch();
    store.forget();
    expect(store.commitCodexRoom({ ...initialCodexRoomSnapshot(), indexRaised: true }, epoch)).toBe('stale-epoch');
    expect(store.getState().found[OFFICE]).toBeUndefined();
    expect(store.getRoomState('codex-room')).toBeNull();
  });
});

describe('forgetting', () => {
  it('increments the Archive epoch on every Forget, including an empty Archive', () => {
    const store = createDiscoveryStore(null);
    expect(store.getArchiveEpoch()).toBe(0);
    store.record(OFFICE, memo(1));
    expect(store.getArchiveEpoch()).toBe(0);
    store.forget();
    expect(store.getArchiveEpoch()).toBe(1);
    store.forget();
    expect(store.getArchiveEpoch()).toBe(2);
  });

  it('erases the key and resets to empty', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    store.forget();
    expect(storage.data.has(DISCOVERY_STORAGE_KEY)).toBe(false);
    expect(storage.data.size).toBe(0);
    expect(store.getState()).toEqual({ version: 1, found: {}, recognitions: [] });
    expect(store.has(OFFICE, 'memo-001')).toBe(false);
    expect(createDiscoveryStore(storage).getState().found).toEqual({});
  });

  it('erases a stored value that was ignored on load', () => {
    const storage = memoryStorage({ [DISCOVERY_STORAGE_KEY]: 'damaged' });
    createDiscoveryStore(storage).forget();
    expect(storage.data.size).toBe(0);
  });

  it('still resets this visit when storage refuses the removal', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    storage.failRemoves = true;
    expect(() => store.forget()).not.toThrow();
    expect(store.getState().found).toEqual({});
  });

  it('lets the visitor find the same thing again afterwards', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    store.forget();
    store.record(OFFICE, memo(1));
    expect(storage.data.has(DISCOVERY_STORAGE_KEY)).toBe(true);
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
  });
});

describe('export and import', () => {
  function populated(storage: StorageLike | null = null) {
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, secret(2));
    store.record(OFFICE, memo(1));
    store.record(OFFICE, { id: 'the-fifth', kind: 'payoff' });
    store.record(OTHER, { id: 'a-line', kind: 'line' });
    return store;
  }

  it('round-trips exactly into a fresh store, and the copy persists', () => {
    const source = populated();
    const text = source.exportText();
    const storage = memoryStorage();
    const target = createDiscoveryStore(storage);
    expect(target.importText(text)).toBe(true);
    expect(target.getState()).toEqual(source.getState());
    expect(target.exportText()).toBe(text);
    expect(JSON.parse(storage.data.get(DISCOVERY_STORAGE_KEY)!)).toEqual(source.getState());
    expect(createDiscoveryStore(storage).exportText()).toBe(text);
  });

  it('increments the Archive epoch on import and fills the title of a known legacy finding', () => {
    const store = createDiscoveryStore(null);
    const legacy = documentOf({
      'outline-room': [{ id: 'service-shoe-note', kind: 'secret' }],
    });
    expect(store.getArchiveEpoch()).toBe(0);
    expect(store.importText(legacy)).toBe(true);
    expect(store.getArchiveEpoch()).toBe(1);
    expect(store.getState().found['outline-room']).toEqual([{
      id: 'service-shoe-note', kind: 'secret', title: 'Portrait of a guide shoe',
    }]);
  });

  it('exports an empty store, and imports it back without writing anything', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const text = store.exportText();
    expect(JSON.parse(text)).toEqual({ version: 1, found: {}, recognitions: [] });
    expect(store.importText(text)).toBe(true);
    expect(storage.writes).toEqual([]);
  });

  it('replaces what was there rather than merging, and importing an empty file empties the key', () => {
    const storage = memoryStorage();
    const store = populated(storage);
    expect(store.importText(documentOf({ [OFFICE]: [memo(5)] }))).toBe(true);
    expect(store.getState().found).toEqual({ [OFFICE]: [memo(5)] });
    expect(store.importText(documentOf({}))).toBe(true);
    expect(store.getState().found).toEqual({});
    expect(storage.data.has(DISCOVERY_STORAGE_KEY)).toBe(false);
  });

  it('keeps recognitions that a file carries, in order', () => {
    const store = createDiscoveryStore(null);
    expect(store.importText(documentOf({}, ['listener', 'late-reader']))).toBe(true);
    expect(store.getState().recognitions).toEqual(['listener', 'late-reader']);
    const again = createDiscoveryStore(null);
    expect(again.importText(store.exportText())).toBe(true);
    expect(again.getState().recognitions).toEqual(['listener', 'late-reader']);
    expect(again.exportText()).toBe(store.exportText());
  });

  it('treats a chamber with an empty list as nothing found there', () => {
    const store = createDiscoveryStore(null);
    expect(store.importText(documentOf({ [OFFICE]: [] }))).toBe(true);
    expect(store.getState()).toEqual({ version: 1, found: {}, recognitions: [] });
  });

  it('accepts a file saved with a byte-order mark, and a file of exactly 64 KB', () => {
    const store = createDiscoveryStore(null);
    expect(store.importText(`\uFEFF${VALID}`)).toBe(true);
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
    const padded = VALID + ' '.repeat(64 * 1024 - VALID.length);
    expect(padded).toHaveLength(64 * 1024);
    expect(createDiscoveryStore(null).importText(padded)).toBe(true);
  });

  const rejected: [string, unknown][] = [
    ['empty text', ''],
    ['text that is not JSON', 'He is fine'],
    ['truncated JSON', VALID.slice(0, -3)],
    ['JSON that is not an object', '[]'],
    ['null', 'null'],
    ['a string', '"unheld"'],
    ['a version of 2', JSON.stringify({ version: 2, found: {}, recognitions: [] })],
    ['a version of "1"', JSON.stringify({ version: '1', found: {}, recognitions: [] })],
    ['no version', JSON.stringify({ found: {}, recognitions: [] })],
    ['no found', JSON.stringify({ version: 1, recognitions: [] })],
    ['no recognitions', JSON.stringify({ version: 1, found: {} })],
    ['an unknown top-level field', JSON.stringify({ version: 1, found: {}, recognitions: [], savedAt: 1 })],
    ['an incomplete version 6 Tomorrow payload', JSON.stringify({ version: 1, found: {}, recognitions: [], roomState: { 'tomorrow-engine': { scriptVersion: 6, phase: 'braked' } } })],
    ['an unknown chamber', documentOf({ basement: [memo(1)] })],
    ['an unknown chamber beside a valid one', documentOf({ [OFFICE]: [memo(1)], basement: [memo(2)] })],
    ['a prototype key as a chamber', '{"version":1,"found":{"__proto__":[]},"recognitions":[]}'],
    ['text over 64 KB', `${VALID}${' '.repeat(64 * 1024)}`],
    ['found as an array', documentOf([] as unknown as Record<string, unknown>)],
    ['found as null', JSON.stringify({ version: 1, found: null, recognitions: [] })],
    ['a chamber holding an object, not a list', documentOf({ [OFFICE]: { id: 'memo-001', kind: 'memo' } })],
    ['a finding that is a string', documentOf({ [OFFICE]: ['memo-001'] })],
    ['a finding that is null', documentOf({ [OFFICE]: [null] })],
    ['a numeric id', documentOf({ [OFFICE]: [{ id: 1, kind: 'memo' }] })],
    ['an empty id', documentOf({ [OFFICE]: [{ id: '', kind: 'memo' }] })],
    ['an id that is not a slug', documentOf({ [OFFICE]: [{ id: 'Memo 001', kind: 'memo' }] })],
    ['an id with a path in it', documentOf({ [OFFICE]: [{ id: '../memo', kind: 'memo' }] })],
    ['an id over 64 characters', documentOf({ [OFFICE]: [{ id: 'a'.repeat(65), kind: 'memo' }] })],
    ['a numeric kind', documentOf({ [OFFICE]: [{ id: 'memo-001', kind: 1 }] })],
    ['an unknown kind', documentOf({ [OFFICE]: [{ id: 'memo-001', kind: 'diary' }] })],
    ['a missing kind', documentOf({ [OFFICE]: [{ id: 'memo-001' }] })],
    ['a finding carrying content', documentOf({ [OFFICE]: [{ ...memo(1), body: ['text'] }] })],
    ['a finding carrying a token', documentOf({ [OFFICE]: [{ ...memo(1), token: 'abc' }] })],
    ['the same finding twice in a chamber', documentOf({ [OFFICE]: [memo(1), memo(1)] })],
    ['recognitions as a string', documentOf({}, 'listener')],
    ['recognitions that are not strings', documentOf({}, [7])],
    ['a recognition that is not a slug', documentOf({}, ['The Listener'])],
    ['a repeated recognition', documentOf({}, ['listener', 'listener'])],
    ['more than 64 recognitions', documentOf({}, Array.from({ length: 65 }, (_, i) => `r${i}`))],
    ['a value that is not text at all', 42],
  ];

  it.each(rejected)('rejects %s and changes nothing', (_name, text) => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(1));
    const before = store.getState();
    const stored = storage.data.get(DISCOVERY_STORAGE_KEY);
    const writes = storage.writes.length;
    const listener = vi.fn();
    store.subscribe(listener);

    expect(store.importText(text as string)).toBe(false);

    expect(store.getState()).toBe(before);
    expect(storage.data.get(DISCOVERY_STORAGE_KEY)).toBe(stored);
    expect(storage.writes).toHaveLength(writes);
    expect(storage.removes).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('storage that cannot be used', () => {
  it('works in memory alone when there is no storage', () => {
    const store = createDiscoveryStore(null);
    const listener = vi.fn();
    store.subscribe(listener);
    store.record(OFFICE, memo(1));
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
    expect(store.counts()[0]?.papers.found).toBe(1);
    const text = store.exportText();
    store.forget();
    expect(store.importText(text)).toBe(true);
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
    store.forget();
    expect(store.getState().found).toEqual({});
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('keeps working when a write is refused, as with a full quota, and writes it all once storage accepts', () => {
    const storage = memoryStorage();
    storage.failWrites = true;
    const store = createDiscoveryStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);

    expect(() => store.record(OFFICE, memo(1))).not.toThrow();
    expect(store.has(OFFICE, 'memo-001')).toBe(true);
    expect(store.counts()[0]?.papers.found).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.data.size).toBe(0);

    expect(store.importText(documentOf({ [OFFICE]: [memo(1), memo(2)] }))).toBe(true);
    expect(store.getState().found[OFFICE]).toHaveLength(2);

    storage.failWrites = false;
    store.record(OFFICE, memo(3));
    expect(createDiscoveryStore(storage).getState().found[OFFICE]).toEqual([memo(1), memo(2), memo(3)]);
  });
});

describe('subscribers', () => {
  it('hear a real change once, after the state has changed', () => {
    const store = createDiscoveryStore(null);
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.getState().found[OFFICE]?.length ?? 0));
    store.record(OFFICE, memo(1));
    store.record(OFFICE, memo(2));
    expect(seen).toEqual([1, 2]);
  });

  it('notify for Archive replacement even when data is identical, and for every explicit Forget', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    const listener = vi.fn();
    store.subscribe(listener);

    store.record(OFFICE, memo(1));
    store.importText('rubbish');
    store.importText(store.exportText());
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getArchiveEpoch()).toBe(1);

    store.forget();
    expect(listener).toHaveBeenCalledTimes(2);
    store.forget();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(store.getArchiveEpoch()).toBe(3);
  });

  it('hear an import that changes the state', () => {
    const store = createDiscoveryStore(null);
    const listener = vi.fn();
    store.subscribe(listener);
    store.importText(VALID);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stop hearing once they unsubscribe', () => {
    const store = createDiscoveryStore(null);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.record(OFFICE, memo(1));
    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps the same state object while nothing changes', () => {
    const store = createDiscoveryStore(null);
    store.record(OFFICE, memo(1));
    const before = store.getState();
    store.record(OFFICE, memo(1));
    store.importText(store.exportText());
    expect(store.getState()).toBe(before);
  });
});

const atriumSnapshot = (phase: 'parked' | 'office' | 'exchange' | 'tomorrow' | 'returned', found: readonly GreatAtriumRecordId[] = []) => ({
  version: 1 as const,
  phase,
  circuitTraced: phase === 'returned',
  bracketTurned: false,
  armTilted: false,
  tagLifted: false,
  spareTurned: false,
  found,
});

describe('Great Atrium store regression', () => {
  it('loads an array-valued Atrium room snapshot without rejecting its valid findings', () => {
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: { 'great-atrium': [{ id: 'office-inspection', kind: 'memo', title: 'Office inspection' }] },
        recognitions: [],
        roomState: { 'great-atrium': atriumSnapshot('office', ['office-inspection']) },
      }),
    });
    const store = createDiscoveryStore(storage);
    expect(store.has('great-atrium', 'office-inspection')).toBe(true);
    expect(store.getRoomState('great-atrium')).toMatchObject({
      version: 1,
      phase: 'office',
      found: ['office-inspection'],
    });
  });

  it('reports a visit-only trace when the storage swallows a refused write, as the browser adapter does', () => {
    // The browser adapter never throws: a write the browser refuses simply does not land.
    const storage = memoryStorage();
    const silent = {
      getItem: (key: string) => storage.getItem(key),
      setItem: () => undefined,
      removeItem: (key: string) => storage.removeItem(key),
    };
    const store = createDiscoveryStore(silent);
    expect(store.commitAtrium(atriumSnapshot('office'), store.getArchiveEpoch())).toBe('visit');
    expect(storage.data.size).toBe(0);
  });

  it('saves the first pre-finding trace to the device-local key', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const result = store.commitAtrium(atriumSnapshot('office'), store.getArchiveEpoch());
    expect(result).toBe('device');
    expect(storage.writes).toHaveLength(1);
    const written = JSON.parse(storage.writes[0]!.value);
    expect(written.roomState['great-atrium']).toMatchObject({ phase: 'office', found: [] });
    expect(written.found['great-atrium']).toBeUndefined();
  });

  it('keeps a denied leg across re-entry and retries it on the next durable press', () => {
    const storage = memoryStorage();
    storage.failWrites = true;
    const store = createDiscoveryStore(storage);
    expect(store.commitAtrium(atriumSnapshot('office'), store.getArchiveEpoch())).toBe('visit');
    expect(storage.data.size).toBe(0);
    expect(store.getRoomState('great-atrium')?.phase).toBe('office');

    storage.failWrites = false;
    expect(store.commitAtrium(atriumSnapshot('exchange'), store.getArchiveEpoch())).toBe('device');
    expect(storage.writes).toHaveLength(1);
    const coldStore = createDiscoveryStore(storage);
    expect(coldStore.getRoomState('great-atrium')).toMatchObject({ phase: 'exchange', found: [] });
  });

  it('files the final diagram and progress in one atomic store change', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    const result = store.commitAtrium(atriumSnapshot('returned', ['operating-diagram-return-circuit']), store.getArchiveEpoch());
    expect(result).toBe('device');
    expect(storage.writes).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
    const written = JSON.parse(storage.writes[0]!.value);
    expect(written.roomState['great-atrium']).toMatchObject({
      phase: 'returned',
      circuitTraced: true,
      found: ['operating-diagram-return-circuit'],
    });
    expect(written.found['great-atrium']).toEqual([{
      id: 'operating-diagram-return-circuit',
      kind: 'memo',
      title: 'Operating diagram - return circuit',
    }]);
  });

  it('migrates the former diagram title punctuation under its original room owner', () => {
    const legacyDiagramTitle = ['Operating diagram', String.fromCharCode(0x2014), 'return circuit'].join(' ');
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: { 'great-atrium': [{ id: 'legacy-diagram-copy', kind: 'memo', title: legacyDiagramTitle }] },
        recognitions: [],
      }),
    });
    const store = createDiscoveryStore(storage);
    expect(store.getState().found['great-atrium']).toEqual([{
      id: 'operating-diagram-return-circuit',
      kind: 'memo',
      title: 'Operating diagram - return circuit',
    }]);
  });

  it('migrates exact local titles, repairs a malformed pose, and infers all recorded fittings', () => {
    const storage = memoryStorage({
      [DISCOVERY_STORAGE_KEY]: JSON.stringify({
        version: 1,
        found: {
          'great-atrium': [
            { id: 'legacy-office-copy', kind: 'memo', title: 'Office inspection' },
            { id: 'unfinished-section', kind: 'memo', title: 'Unfinished section' },
            { id: 'open-bracket', kind: 'specimen', title: 'Open Bracket' },
            { id: 'assembly-ledger', kind: 'memo', title: 'Assembly ledger' },
            { id: 'the-belt-stop', kind: 'secret', title: 'The belt stop' },
            { id: 'repair-thread', kind: 'memo', title: 'Repair thread' },
            { id: 'packing-shim', kind: 'specimen', title: 'Packing Shim' },
            { id: 'a-ruler-under-the-foot', kind: 'secret', title: 'A ruler under the foot' },
          ],
        },
        recognitions: [],
        roomState: { 'great-atrium': { version: 1, phase: 'unreadable', found: ['assembly-ledger'] } },
      }),
    });
    const store = createDiscoveryStore(storage);
    const found = store.getState().found['great-atrium']!.map((finding) => finding.id);
    expect(found).toContain('office-inspection');
    expect(found).not.toContain('legacy-office-copy');
    const progress = store.getRoomState('great-atrium')!;
    expect(progress).toMatchObject({
      phase: 'parked',
      circuitTraced: false,
      bracketTurned: true,
      armTilted: true,
      tagLifted: true,
      spareTurned: true,
    });
    expect(progress.found).toContain('the-belt-stop');
  });

  it('preserves unrelated rooms across commit, supports import and export, and Forget invalidates the old epoch', () => {
    const storage = memoryStorage();
    const store = createDiscoveryStore(storage);
    store.record(OFFICE, memo(7));
    store.setRoomState('exchange', { phase: 'night-service' });
    const epoch = store.getArchiveEpoch();
    expect(store.commitAtrium(atriumSnapshot('office'), epoch)).toBe('device');
    const exported = store.exportText();
    const copy = createDiscoveryStore(null);
    expect(copy.importText(exported)).toBe(true);
    expect(copy.getRoomState('great-atrium')?.phase).toBe('office');
    expect(copy.getState().found[OFFICE]).toEqual([memo(7)]);
    expect(copy.getRoomState('exchange')).toEqual({ phase: 'night-service' });
    store.forget();
    expect(store.getArchiveEpoch()).toBe(epoch + 1);
    expect(store.commitAtrium(atriumSnapshot('tomorrow'), epoch)).toBe('stale-epoch');
    expect(store.getState().found).toEqual({});
    expect(store.getState().roomState).toBeUndefined();
  });
});
