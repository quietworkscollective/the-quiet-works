import { describe, expect, it } from 'vitest';
import { createDiscoveryStore, initialApartmentSnapshot } from '@tqw/engine';
import { initialApartmentState, availableVerbs, createApartmentProgressAdapter, stepApartment } from './model.ts';

function act(state: ReturnType<typeof initialApartmentState>, control: string) {
  return stepApartment(state, { type: 'activate', control: control as never }).state;
}

describe('Apartment reducer', () => {
  it('keeps the selected frame when Escape closes a sheet, then returns wide on the next Escape', () => {
    const selected = stepApartment(initialApartmentState(), { type: 'select-object', id: 'phone' }).state;
    const sheet = stepApartment(selected, { type: 'open-objects' }).state;
    expect(sheet.frame).toBe('fit-phone');

    const closed = stepApartment(sheet, { type: 'escape' }).state;
    expect(closed.sheet).toBeNull();
    expect(closed.frame).toBe('fit-phone');

    const wide = stepApartment(closed, { type: 'escape' }).state;
    expect(wide.frame).toBe('table');
  });

  it('implements the selected-object command matrix with no more than two tray verbs', () => {
    let state = initialApartmentState();
    expect(availableVerbs(state)).toEqual(['open-service-flap']);
    state = act(state, 'open-service-flap');
    expect(availableVerbs(state)).toEqual(['test', 'close-service-flap']);
    state = { ...state, object: 'bent-key' };
    expect(availableVerbs(state)).toEqual(['examine-key']);
    state = { ...state, object: 'phone' };
    expect(availableVerbs(state)).toEqual(['lift-phone']);
    state = act(state, 'lift-phone');
    expect(availableVerbs(state)).toEqual(['read-correspondence', 'set-phone-down']);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = { ...state, object: 'cup-saucer' };
    expect(availableVerbs(state)).toEqual(['lift-cup']);
    state = act(state, 'lift-cup');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    expect(availableVerbs(state)).toEqual(['turn-saucer', 'set-cup-down']);
    state = act(state, 'turn-saucer');
    expect(availableVerbs(state)).toEqual(['reread-saucer', 'set-cup-down']);
    expect(availableVerbs(state).length).toBeLessThanOrEqual(2);
  });

  it('examines and files the key specimen while the service flap is shut', () => {
    const state = { ...initialApartmentState(), object: 'bent-key' as const, explicitlySelected: true };
    const result = stepApartment(state, { type: 'activate', control: 'examine-key' });
    expect(result.state.snapshot.flapOpen).toBe(false);
    expect(result.state.snapshot.found).toContain('bent-house-key');
    expect(result.state.sheet).toMatchObject({ kind: 'reader', ids: ['bent-house-key'] });
    expect(result.effects.some((effect) => effect.type === 'commit')).toBe(true);
  });

  it('restores only eligible reread filings for correspondence and the turned saucer', () => {
    const phoneState = initialApartmentState({ ...initialApartmentState().snapshot, phoneUp: true, found: [] });
    const correspondence = stepApartment(phoneState, { type: 'activate', control: 'read-correspondence' });
    expect(correspondence.state.snapshot.found).toEqual(['phone-message']);
    expect(correspondence.state.newFindings).toEqual(['phone-message']);

    for (const cupPose of ['seated', 'raised'] as const) {
      const ineligible = initialApartmentState({ ...initialApartmentState().snapshot, cupPose, saucerNoteOpen: cupPose !== 'seated', found: [] });
      const result = stepApartment(ineligible, { type: 'activate', control: 'reread-saucer' });
      expect(result.state.snapshot.found).toEqual([]);
      expect(result.state.newFindings).toEqual([]);
      expect(result.effects.some((effect) => effect.type === 'commit')).toBe(false);
    }

    const turned = initialApartmentState({ ...initialApartmentState().snapshot, cupPose: 'turned', saucerNoteOpen: true, found: [] });
    const reread = stepApartment(turned, { type: 'activate', control: 'reread-saucer' });
    expect(reread.state.snapshot.found).toEqual(['saucer-inscription']);
    expect(reread.state.newFindings).toEqual(['saucer-inscription']);
  });

  it('does not file the saucer inscription from a seated or merely raised pose', () => {
    for (const cupPose of ['seated', 'raised'] as const) {
      const prior = initialApartmentState({
        ...initialApartmentState().snapshot,
        cupPose,
        saucerNoteOpen: cupPose === 'raised',
        found: [],
      });
      const result = stepApartment(prior, { type: 'activate', control: 'reread-saucer' });
      expect(result.state.snapshot.found).toEqual([]);
      expect(result.state.newFindings).toEqual([]);
      expect(result.effects).toEqual([]);
    }
  });

  it('emits typed first, repeat-stop and guard feedback with prior settled poses', () => {
    const initial = initialApartmentState();
    const first = stepApartment({ ...initial, object: 'phone' }, { type: 'activate', control: 'lift-phone' });
    expect(first.state.feedback).toMatchObject({
      verbId: 'lift-phone', nodeIds: ['AP_PhoneRest', 'AP_PhoneSleeve', 'AP_PhoneButton', 'AP_Phone'],
      motionRecipeId: 'lift-phone', audioCueIds: ['case-click', 'paper'], occurrence: 'first',
      priorSettledPose: initial.snapshot,
    });
    const repeated = stepApartment({ ...first.state, sheet: null }, { type: 'activate', control: 'lift-phone' });
    expect(repeated.state.feedback).toMatchObject({
      verbId: 'lift-phone', motionRecipeId: 'repeat-contact', audioCueIds: ['case-tick'],
      occurrence: 'repeat-stop', priorSettledPose: first.state.snapshot,
    });
    const guarded = stepApartment(initial, { type: 'activate', control: 'test' });
    expect(guarded.state.feedback).toMatchObject({
      verbId: 'test', motionRecipeId: 'guard.open-first', audioCueIds: ['brass-tick'],
      occurrence: 'guard', priorSettledPose: initial.snapshot,
    });
  });

  it('matches the approved action feedback rows for first actions, repeats, and stale guards', () => {
    const base = initialApartmentState();
    type Row = {
      id: string; action?: 'activate' | 'leave'; control?: string; object: ReturnType<typeof initialApartmentState>['object'];
      changes?: Partial<typeof base.snapshot>; repeatOf?: string; occurrence: 'first' | 'repeat-stop' | 'guard';
      nodes: readonly string[]; recipe: string; cues: readonly string[];
    };
    const rows: readonly Row[] = [
      { id: 'open flap', control: 'open-service-flap', object: 'transmitter', occurrence: 'first', nodes: ['AP_Key','AP_Latch','AP_Flap','AP_StayL','AP_StayR'], recipe: 'open-service-flap', cues: ['brass-scrape','hinge-stop'] },
      { id: 'close flap folds papers and cover', control: 'close-service-flap', object: 'transmitter', changes: { flapOpen: true, servicePapersOpen: true, repairCoverOpen: true, shutterOpen: true, serviceTagTurned: true }, occurrence: 'first', nodes: ['AP_Key','AP_Latch','AP_Flap','AP_StayL','AP_StayR','AP_RecordShutter','AP_ServicePapers','AP_RepairCover'], recipe: 'close-service-flap', cues: ['hinge','latch-click'] },
      { id: 'first Test', control: 'test', object: 'transmitter', changes: { flapOpen: true }, occurrence: 'first', nodes: ['AP_Button','AP_Finger','AP_Rod','AP_Pawl','AP_Wheel','AP_RecordShutter'], recipe: 'test', cues: ['ratchet-click','padded-knock'] },
      { id: 'repeated Test advances linkage and contacts shutter only', control: 'test', object: 'transmitter', changes: { flapOpen: true, tested: true, shutterOpen: true, wheelAngle: 15 }, occurrence: 'repeat-stop', nodes: ['AP_Button','AP_Finger','AP_Rod','AP_Pawl','AP_Wheel','AP_RecordShutter'], recipe: 'test.repeat-shutter-stop', cues: ['ratchet-click','padded-knock'] },
      { id: 'examine key', control: 'examine-key', object: 'bent-key', occurrence: 'first', nodes: ['AP_Key','AP_Latch'], recipe: 'examine-key', cues: ['brass-tick'] },
      { id: 'read service papers', control: 'read-service-papers', object: 'service-papers', changes: { flapOpen: true }, occurrence: 'first', nodes: ['AP_ServicePapers'], recipe: 'read-service-papers', cues: ['paper-flick'] },
      { id: 'lift repair cover', control: 'lift-repair-cover', object: 'repair-cover', changes: { flapOpen: true }, occurrence: 'first', nodes: ['AP_RepairCover','AP_TinPacking'], recipe: 'lift-repair-cover', cues: ['tin-tick'] },
      { id: 'lift phone', control: 'lift-phone', object: 'phone', occurrence: 'first', nodes: ['AP_PhoneRest','AP_PhoneSleeve','AP_PhoneButton','AP_Phone'], recipe: 'lift-phone', cues: ['case-click','paper'] },
      { id: 'read correspondence', control: 'read-correspondence', object: 'phone', changes: { phoneUp: true }, occurrence: 'first', nodes: ['AP_PhoneRest','AP_PhoneSleeve'], recipe: 'read-correspondence', cues: ['case-tick'] },
      { id: 'set phone down', control: 'set-phone-down', object: 'phone', changes: { phoneUp: true }, occurrence: 'first', nodes: ['AP_PhoneRest','AP_PhoneSleeve'], recipe: 'set-phone-down', cues: ['case-tap'] },
      { id: 'read bill', control: 'read-bill', object: 'bill', occurrence: 'first', nodes: ['AP_BillLeaf','AP_BillClip'], recipe: 'read-bill', cues: ['paper-rustle'] },
      { id: 'lift cup', control: 'lift-cup', object: 'cup-saucer', occurrence: 'first', nodes: ['AP_Cup','AP_CupCradle','AP_SaucerNote'], recipe: 'lift-cup', cues: ['ceramic-tick','paper'] },
      { id: 'turn saucer', control: 'turn-saucer', object: 'cup-saucer', changes: { cupPose: 'raised', saucerNoteOpen: true }, occurrence: 'first', nodes: ['AP_SaucerCarrier','AP_SaucerTilt','AP_Saucer'], recipe: 'turn-saucer', cues: ['ceramic-scrape'] },
      { id: 'reread turned saucer', control: 'reread-saucer', object: 'cup-saucer', changes: { cupPose: 'turned', saucerNoteOpen: true }, occurrence: 'first', nodes: ['AP_SaucerCarrier','AP_SaucerTilt','AP_Saucer'], recipe: 'reread-saucer', cues: ['ceramic-tick'] },
      { id: 'set raised cup down', control: 'set-cup-down', object: 'cup-saucer', changes: { cupPose: 'raised', saucerNoteOpen: true }, occurrence: 'first', nodes: ['AP_Cup','AP_CupCradle','AP_SaucerNote','AP_SaucerCarrier','AP_SaucerTilt'], recipe: 'set-cup-down', cues: ['ceramic-tick'] },
      { id: 'set turned cup down', control: 'set-cup-down', object: 'cup-saucer', changes: { cupPose: 'turned', saucerNoteOpen: true }, occurrence: 'first', nodes: ['AP_Cup','AP_CupCradle','AP_SaucerNote','AP_SaucerCarrier','AP_SaucerTilt'], recipe: 'set-cup-down-turned', cues: ['ceramic-scrape','ceramic-tick'] },
      { id: 'turn magnet', control: 'turn-magnet', object: 'shopping-list', occurrence: 'first', nodes: ['AP_Magnet','AP_ListLeaf','AP_ListCarbon'], recipe: 'turn-magnet', cues: ['magnet-snap','paper'] },
      { id: 'lift cushion', control: 'lift-cushion', object: 'cushion', occurrence: 'first', nodes: ['AP_Cushion','AP_SeamFlap','AP_Patch'], recipe: 'lift-cushion', cues: ['cloth-brush'] },
      { id: 'replace cushion', control: 'replace-cushion', object: 'cushion', changes: { cushionUp: true }, occurrence: 'first', nodes: ['AP_Cushion','AP_SeamFlap'], recipe: 'replace-cushion', cues: ['cloth-sigh'] },
      { id: 'read plate', control: 'read-plate', object: 'table-plate', occurrence: 'first', nodes: ['AP_TablePlate'], recipe: 'read-plate', cues: ['brass-tick'] },
      { id: 'read service tag', control: 'read-service-tag', object: 'service-tag', changes: { flapOpen: true }, occurrence: 'first', nodes: ['AP_ServiceTag'], recipe: 'read-service-tag', cues: ['metal-tick'] },
      { id: 'Leave', action: 'leave', object: 'door', occurrence: 'first', nodes: ['AP_DoorLatch','AP_DoorLeaf'], recipe: 'leave', cues: ['latch','door'] },
      { id: 'repeat one-way phone lift', control: 'lift-phone', object: 'phone', changes: { phoneUp: true }, occurrence: 'repeat-stop', nodes: ['AP_PhoneRest'], recipe: 'repeat-contact', cues: ['case-tick'] },
      { id: 'repeat one-way bill read', control: 'read-bill', object: 'bill', changes: { billOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_BillLeaf'], recipe: 'repeat-contact', cues: ['paper-tick'] },
      { id: 'repeat paired service papers read', control: 'read-service-papers', object: 'service-papers', changes: { flapOpen: true, servicePapersOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_ServicePapers'], recipe: 'repeat-contact', cues: ['paper-tick'] },
      { id: 'repeat repair cover lift', control: 'lift-repair-cover', object: 'repair-cover', changes: { flapOpen: true, repairCoverOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_RepairCover'], recipe: 'repeat-contact', cues: ['tin-tick'] },
      { id: 'repeat correspondence read', control: 'read-correspondence', object: 'phone', changes: { phoneUp: true }, repeatOf: 'read-correspondence', occurrence: 'repeat-stop', nodes: ['AP_PhoneRest'], recipe: 'repeat-contact', cues: ['case-tick'] },
      { id: 'repeat cup lift', control: 'lift-cup', object: 'cup-saucer', changes: { cupPose: 'raised', saucerNoteOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_CupCradle'], recipe: 'repeat-contact', cues: ['ceramic-tick'] },
      { id: 'repeat turned saucer read', control: 'reread-saucer', object: 'cup-saucer', changes: { cupPose: 'turned', saucerNoteOpen: true }, repeatOf: 'reread-saucer', occurrence: 'repeat-stop', nodes: ['AP_SaucerCarrier'], recipe: 'repeat-contact', cues: ['ceramic-tick'] },
      { id: 'repeat magnet read', control: 'turn-magnet', object: 'shopping-list', changes: { listOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_Magnet'], recipe: 'repeat-contact', cues: ['paper-tick'] },
      { id: 'repeat cushion lift', control: 'lift-cushion', object: 'cushion', changes: { cushionUp: true }, occurrence: 'repeat-stop', nodes: ['AP_Cushion'], recipe: 'repeat-contact', cues: ['cloth-brush'] },
      { id: 'repeat plate read', control: 'read-plate', object: 'table-plate', changes: { tablePlateRaised: true }, occurrence: 'repeat-stop', nodes: ['AP_TablePlate'], recipe: 'repeat-contact', cues: ['brass-tick'] },
      { id: 'repeat service tag read', control: 'read-service-tag', object: 'service-tag', changes: { flapOpen: true, serviceTagTurned: true }, occurrence: 'repeat-stop', nodes: ['AP_ServiceTag'], recipe: 'repeat-contact', cues: ['metal-tick'] },
      { id: 'repeat already-open flap', control: 'open-service-flap', object: 'transmitter', changes: { flapOpen: true }, occurrence: 'repeat-stop', nodes: ['AP_Key'], recipe: 'stop.flap-open', cues: ['brass-tick'] },
      { id: 'repeat already-closed flap', control: 'close-service-flap', object: 'transmitter', occurrence: 'repeat-stop', nodes: ['AP_Latch'], recipe: 'stop.flap-closed', cues: ['hinge-stop'] },
      { id: 'repeat phone down', control: 'set-phone-down', object: 'phone', occurrence: 'repeat-stop', nodes: ['AP_PhoneRest'], recipe: 'stop.phone-down', cues: ['case-tick'] },
      { id: 'repeat cup seated', control: 'set-cup-down', object: 'cup-saucer', occurrence: 'repeat-stop', nodes: ['AP_CupCradle'], recipe: 'stop.cup-down', cues: ['ceramic-tick'] },
      { id: 'repeat cushion seated', control: 'replace-cushion', object: 'cushion', occurrence: 'repeat-stop', nodes: ['AP_Cushion'], recipe: 'stop.cushion-down', cues: ['cloth-brush'] },
      { id: 'closed-flap guard rocks key', control: 'test', object: 'transmitter', occurrence: 'guard', nodes: ['AP_Key'], recipe: 'guard.open-first', cues: ['brass-tick'] },
      { id: 'seated-cup guard rocks cradle', control: 'turn-saucer', object: 'cup-saucer', occurrence: 'guard', nodes: ['AP_CupCradle'], recipe: 'guard.lift-first', cues: ['ceramic-tick'] },
      { id: 'down-phone correspondence guard', control: 'read-correspondence', object: 'phone', occurrence: 'guard', nodes: ['AP_PhoneRest'], recipe: 'guard.phone-down', cues: ['case-tick'] },
    ];
    for (const row of rows) {
      const station: ReturnType<typeof initialApartmentState>['station'] = row.object === 'shopping-list' ? 'kitchen' : row.object === 'cushion' || row.object === 'door' ? 'entry-sofa' : 'table';
      const prior = {
        ...base, station, object: row.object, snapshot: { ...base.snapshot, ...row.changes },
        feedback: row.repeatOf ? { ...base.feedback, verbId: row.repeatOf, serial: 0, nodeIds: [], motionRecipeId: row.repeatOf, audioCueIds: [], occurrence: 'first', priorSettledPose: base.snapshot } as NonNullable<typeof base.feedback> : null,
      };
      const result = row.action === 'leave'
        ? stepApartment(prior, { type: 'leave' })
        : stepApartment(prior, { type: 'activate', control: row.control as never });
      expect.soft(result.state.feedback, row.id).toMatchObject({
        verbId: row.action === 'leave' ? 'leave' : row.control === 'turn-saucer' && row.changes?.cupPose === 'turned' ? 'reread-saucer' : row.control,
        nodeIds: row.nodes, motionRecipeId: row.recipe, audioCueIds: row.cues, occurrence: row.occurrence,
        priorSettledPose: prior.snapshot,
      });
      if (row.id === 'repeated Test advances linkage and contacts shutter only') {
        expect.soft(result.state.snapshot.wheelAngle).toBe(30);
        expect.soft(result.state.snapshot.shutterOpen).toBe(true);
        expect.soft(result.state.frame).toBe('transmitter-reveal');
      }
    }
  });

  it('keeps a hint rung across same-object selection and unrelated accepted work', () => {
    const start = { ...initialApartmentState(), object: 'bill' as const, explicitlySelected: true };
    const first = stepApartment(start, { type: 'hint' }).state;
    const closed = stepApartment(first, { type: 'close-sheet' }).state;
    const reselected = stepApartment(closed, { type: 'select-object', id: 'bill' }).state;
    const opened = stepApartment(reselected, { type: 'activate', control: 'read-plate' }).state;
    const next = stepApartment(opened, { type: 'hint' }).state;
    expect(next.hint).toMatchObject({ row: 'bill', target: 'bill', rung: 2 });
    const closeHint = stepApartment(next, { type: 'close-sheet' }).state;
    const sameSelection = stepApartment(closeHint, { type: 'select-object', id: 'bill' }).state;
    expect(stepApartment(sameSelection, { type: 'hint' }).state.hint).toMatchObject({ row: 'bill', target: 'bill', rung: 3 });
    const billOpened = stepApartment(sameSelection, { type: 'activate', control: 'read-bill' }).state;
    expect(stepApartment(billOpened, { type: 'hint' }).state.hint).toMatchObject({ row: 'bill', target: 'bill', rung: 1 });
  });

  it('leaves immediately through either dispatch from every sheet during an interruption', () => {
    const initial = initialApartmentState();
    const sheetStates = [
      stepApartment(initial, { type: 'open-objects' }).state,
      stepApartment(initial, { type: 'open-archive' }).state,
      stepApartment(initial, { type: 'hint' }).state,
      stepApartment({ ...initial, object: 'table-plate' as const, explicitlySelected: true }, { type: 'activate', control: 'read-plate' }).state,
      stepApartment({ ...initial, snapshot: { ...initial.snapshot, found: ['missed-call'] } }, { type: 'open-found', id: 'missed-call' }).state,
    ];
    for (const openState of sheetStates) {
      const interrupted = {
        ...openState,
        press: { object: 'phone', control: 'lift-phone', intent: 'act', direction: 'open', visit: openState.visit, sheetEpoch: openState.sheetEpoch, archiveEpoch: openState.archiveEpoch } as const,
      };
      for (const result of [stepApartment(interrupted, { type: 'leave' }), stepApartment(interrupted, { type: 'activate', control: 'leave' })]) {
        expect.soft(result.effects).toEqual([{ type: 'leave' }]);
        expect.soft(result.state.sheet).toBeNull();
        expect.soft(result.state.readerItems).toEqual([]);
        expect.soft(result.state.feedback).toMatchObject({ verbId: 'leave', nodeIds: ['AP_DoorLatch','AP_DoorLeaf'], motionRecipeId: 'leave', audioCueIds: ['latch','door'], occurrence: 'first' });
      }
    }
  });

  it('allows the Test chain without phone evidence and advances 24 times with modulo rollover', () => {
    let state = act(initialApartmentState(), 'open-service-flap');
    for (let index = 0; index < 24; index += 1) state = act(state, 'test');
    expect(state.snapshot.tested).toBe(true);
    expect(state.snapshot.wheelAngle).toBe(0);
    expect(state.snapshot.shutterOpen).toBe(true);
    expect(state.snapshot.found).toContain('a-transmission-recorded');
  });

  it('covers each physical command and its persistent endpoint without waiting for presentation', () => {
    let state = initialApartmentState();
    state = act(state, 'open-service-flap');
    state = act(state, 'examine-key');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'read-service-papers');
    expect(state.snapshot.servicePapersOpen).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'lift-repair-cover');
    expect(state.snapshot.repairCoverOpen).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'test');
    expect(state.snapshot.tested).toBe(true);
    state = act(state, 'close-service-flap');
    expect(state.snapshot.servicePapersOpen).toBe(false);
    expect(state.snapshot.repairCoverOpen).toBe(false);
    state = act(state, 'lift-phone');
    expect(state.snapshot.phoneUp).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'read-correspondence');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'set-phone-down');
    expect(state.snapshot.phoneUp).toBe(false);
    state = act(state, 'read-bill');
    expect(state.snapshot.billOpen).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'lift-cup');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'turn-saucer');
    expect(state.snapshot.cupPose).toBe('turned');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'set-cup-down');
    expect(state.snapshot.cupPose).toBe('seated');
    state = act(state, 'turn-magnet');
    expect(state.snapshot.listOpen).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'lift-cushion');
    expect(state.snapshot.cushionUp).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'replace-cushion');
    expect(state.snapshot.cushionUp).toBe(false);
    state = act(state, 'read-plate');
    expect(state.snapshot.tablePlateRaised).toBe(true);
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'open-service-flap');
    state = act(state, 'read-service-tag');
    expect(state.snapshot.serviceTagTurned).toBe(true);
  });

  it('guards a captured Test with the flap shut and awards no finding', () => {
    const initial = initialApartmentState();
    const step = stepApartment(initial, { type: 'activate', control: 'test' });
    expect(step.state.snapshot).toEqual(initial.snapshot);
    expect(step.state.callout).toBe('Open service flap first.');
    expect(step.effects).toEqual([]);
  });

  it('returns the specified safe contact for stale flap, phone, cup, cushion and saucer commands', () => {
    const initial = initialApartmentState();
    const cases = [
      [{ ...initial, object: 'transmitter' as const }, 'close-service-flap', 'Service flap shut.'],
      [{ ...initial, object: 'phone' as const }, 'set-phone-down', 'Phone down.'],
      [{ ...initial, object: 'cup-saucer' as const }, 'set-cup-down', 'Cup returned to its ring.'],
      [{ ...initial, station: 'entry-sofa' as const, object: 'cushion' as const }, 'replace-cushion', 'Cushion replaced.'],
      [{ ...initial, object: 'cup-saucer' as const }, 'turn-saucer', 'Lift cup first.'],
    ] as const;
    for (const [state, control, caption] of cases) {
      const result = stepApartment(state, { type: 'activate', control });
      expect(result.state.callout).toBe(caption);
      expect(result.state.snapshot).toBe(state.snapshot);
      expect(result.state.newFindings).toEqual([]);
    }
    const open = stepApartment(initial, { type: 'activate', control: 'open-service-flap' }).state;
    expect(stepApartment(open, { type: 'activate', control: 'open-service-flap' }).state.callout).toBe('Service flap open.');
    expect(stepApartment(initial, { type: 'activate', control: 'read-correspondence' }).state.callout).toBe('Phone down.');
  });

  it('applies cross-station fittings as selection first and operates on the next activation', () => {
    let state = initialApartmentState();
    let step = stepApartment(state, { type: 'activate-fitting', object: 'shopping-list', part: 'magnet' });
    state = step.state;
    expect(state.station).toBe('kitchen');
    expect(state.object).toBe('shopping-list');
    expect(state.snapshot.listOpen).toBe(false);
    step = stepApartment(state, { type: 'activate-fitting', object: 'shopping-list', part: 'magnet' });
    expect(step.state.snapshot.listOpen).toBe(true);
    expect(step.state.snapshot.found).toContain('apartment-shopping-list');
  });

  it('selects the physical door before leaving from another station', () => {
    const first = stepApartment(initialApartmentState(), { type: 'activate-fitting', object: 'door', part: 'door' });
    expect(first.state.station).toBe('entry-sofa');
    expect(first.state.object).toBe('door');
    expect(first.effects).toEqual([]);
    const second = stepApartment(first.state, { type: 'activate-fitting', object: 'door', part: 'door' });
    expect(second.effects).toEqual([{ type: 'leave' }]);
  });

  it('selects from Objects without operating and closes its sheet', () => {
    let state = stepApartment(initialApartmentState(), { type: 'open-objects' }).state;
    state = stepApartment(state, { type: 'select-object', id: 'bill' }).state;
    expect(state.object).toBe('bill');
    expect(state.station).toBe('table');
    expect(state.sheet).toBeNull();
    expect(state.snapshot.billOpen).toBe(false);
  });

  it('keeps all three cup poses distinct and lets direct fitting repeats reopen their evidence', () => {
    let state = initialApartmentState();
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'cup' }).state;
    expect(state.snapshot.cupPose).toBe('raised');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'saucer' }).state;
    expect(state.snapshot.cupPose).toBe('turned');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'saucer' }).state;
    expect(state.snapshot.cupPose).toBe('turned');
    expect(state.callout).toBe('Saucer already turned.');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'cup' }).state;
    expect(state.snapshot.cupPose).toBe('turned');
    state = stepApartment(state, { type: 'close-sheet' }).state;
    state = act(state, 'set-cup-down');
    expect(state.snapshot.cupPose).toBe('seated');
    expect(state.snapshot.saucerNoteOpen).toBe(false);
  });

  it('preserves completion and findings through closure and all optional state changes', () => {
    let state = act(initialApartmentState(), 'open-service-flap');
    state = act(state, 'test');
    state = act(state, 'close-service-flap');
    expect(state.snapshot.tested).toBe(true);
    expect(state.snapshot.found).toContain('a-transmission-recorded');
    expect(state.snapshot.flapOpen).toBe(false);
    expect(state.caption).toBe('Message passage recorded; content not recorded.');
  });

  it('rejects captured work after an Archive epoch or visit changes', () => {
    const state = initialApartmentState();
    const press = { object: 'transmitter', control: 'open-service-flap', intent: 'act', direction: 'open', visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch } as const;
    expect(stepApartment(state, { type: 'activate', control: 'open-service-flap', captured: { ...press, archiveEpoch: 9 } }).state).toBe(state);
    const replaced = stepApartment(state, { type: 'archive-replaced', snapshot: null, findings: [], archiveEpoch: 1 }).state;
    expect(stepApartment(replaced, { type: 'activate', control: 'open-service-flap', captured: press }).state).toBe(replaced);
  });

  it('rejects stale captured selection and utility commands before dispatch', () => {
    const state = initialApartmentState();
    const staleSelection = {
      object: 'room', control: 'object-bill', intent: 'select', direction: 'none',
      visit: state.visit, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch - 1,
    } as const;
    expect(stepApartment(state, { type: 'activate', control: 'object-bill', captured: staleSelection }).state).toBe(state);
    const staleLeave = {
      object: 'room', control: 'leave', intent: 'act', direction: 'none',
      visit: state.visit - 1, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch,
    } as const;
    const leave = stepApartment(state, { type: 'activate', control: 'leave', captured: staleLeave });
    expect(leave.state).toBe(state);
    expect(leave.effects).toEqual([]);
  });

  it('rejects a stale captured Leave utility before emitting corridor handoff', () => {
    const state = initialApartmentState();
    const captured = {
      object: 'room', control: 'leave', intent: 'act', direction: 'none',
      visit: state.visit - 1, sheetEpoch: state.sheetEpoch, archiveEpoch: state.archiveEpoch,
    } as const;
    const result = stepApartment(state, { type: 'activate', control: 'leave', captured });
    expect(result.state).toBe(state);
    expect(result.effects).toEqual([]);
  });

  it('cancels a pressed command on drag and keeps a captured multi-click on its original command', () => {
    const initial = initialApartmentState();
    const press = { object: 'transmitter', control: 'open-service-flap', intent: 'act', direction: 'open', visit: initial.visit, sheetEpoch: initial.sheetEpoch, archiveEpoch: initial.archiveEpoch } as const;
    const pressed = stepApartment(initial, { type: 'press-down', press }).state;
    const cancelled = stepApartment(pressed, { type: 'cancel-press', press }).state;
    expect(cancelled.snapshot.flapOpen).toBe(false);
    const opened = stepApartment(initial, { type: 'activate', control: 'open-service-flap', captured: press }).state;
    const continuation = stepApartment(opened, { type: 'activate', control: 'test', captured: press }).state;
    expect(continuation.snapshot.flapOpen).toBe(true);
    expect(continuation.snapshot.tested).toBe(false);
    expect(continuation.snapshot.wheelAngle).toBe(0);
    expect(continuation.callout).toBe('Service flap open.');
  });

  it('advances the selected hint through three rungs without changing hardware or findings', () => {
    const state = { ...initialApartmentState(), object: 'repair-cover' as const, explicitlySelected: true };
    const first = stepApartment(state, { type: 'hint' }).state;
    const second = stepApartment(first, { type: 'hint' }).state;
    const third = stepApartment(second, { type: 'hint' }).state;
    const fourth = stepApartment(third, { type: 'hint' }).state;
    expect([first, second, third, fourth].map((entry) => entry.hint?.rung)).toEqual([1, 2, 3, 3]);
    expect([first, second, third, fourth].every((entry) => entry.hint?.row === 'repair-shut')).toBe(true);
    expect(third.snapshot).toBe(state.snapshot);
    expect(third.snapshot.found).toEqual([]);
  });

  it('selects approved hint rows and targets from independent object and main-chain fixtures', () => {
    const base = initialApartmentState().snapshot;
    const make = (object: ReturnType<typeof initialApartmentState>['object'], changes: Partial<typeof base> = {}, comparisonMade = false) => ({
      ...initialApartmentState({ ...base, ...changes }), object, explicitlySelected: true, comparisonMade,
    });
    const cases = [
      [make('transmitter'), 'main-shut', 'transmitter'],
      [make('transmitter', { flapOpen: true }), 'main-open', 'transmitter'],
      [make('transmitter', { tested: true }), 'tested-phone-unread', 'phone'],
      [make('transmitter', { tested: true, found: ['phone-message'] }), 'compare-shut', 'transmitter'],
      [make('transmitter', { tested: true, flapOpen: true, found: ['phone-message'] }), 'compare-open', 'transmitter'],
      [make('cup-saucer'), 'cup-seated', 'cup-saucer'],
      [make('cup-saucer', { cupPose: 'raised' }), 'cup-raised', 'cup-saucer'],
      [make('cup-saucer', { cupPose: 'turned' }), 'cup-turned', 'cup-saucer'],
      [make('repair-cover'), 'repair-shut', 'repair-cover'],
      [make('repair-cover', { flapOpen: true }), 'repair-open', 'repair-cover'],
      [make('repair-cover', { flapOpen: true, found: ['apartment-tin-packing'] }), 'repair-found', 'repair-cover'],
      [make('service-papers'), 'papers-shut', 'service-papers'],
      [make('service-papers', { flapOpen: true }), 'papers-open', 'service-papers'],
      [make('bent-key'), 'key', 'bent-key'],
      [make('bill'), 'bill', 'bill'],
      [make('shopping-list'), 'list', 'shopping-list'],
      [make('cushion'), 'cushion-down', 'cushion'],
      [make('cushion', { cushionUp: true }), 'cushion-up', 'cushion'],
      [make('table-plate'), 'plate', 'table-plate'],
      [make('service-tag'), 'tag-shut', 'service-tag'],
      [make('service-tag', { flapOpen: true }), 'tag-open', 'service-tag'],
      [make('transmitter', { tested: true, found: ['phone-message'] }, true), 'general-saucer', 'cup-saucer'],
      [make('transmitter', { tested: true, found: ['phone-message'], cupPose: 'raised' }, true), 'cup-raised', 'cup-saucer'],
      [make('transmitter', { tested: true, found: ['phone-message'], cupPose: 'turned', saucerNoteOpen: true }, true), 'cup-turned', 'cup-saucer'],
      [make('transmitter', { tested: true, found: ['phone-message', 'saucer-inscription'] }, true), 'general-tin', 'repair-cover'],
      [make('transmitter', { tested: true, found: ['phone-message', 'saucer-inscription', 'apartment-tin-packing'] }, true), 'general-both', 'objects'],
      [make('door'), 'door', 'door'],
    ] as const;
    for (const [state, expected, target] of cases) {
      const result = stepApartment(state, { type: 'hint' }).state;
      expect(result.sheet).toMatchObject({ kind: 'hint', row: expected, rung: 1 });
      expect(result.hint?.target).toBe(target);
      expect(result.snapshot).toBe(state.snapshot);
    }
    const optionalOverridesMain = stepApartment(make('bill'), { type: 'hint' }).state;
    expect(optionalOverridesMain.sheet).toMatchObject({ row: 'bill' });
  });

  it('chooses hint row and target from physical state and keeps the rung after closing', () => {
    const base = initialApartmentState().snapshot;
    const raised = initialApartmentState({ ...base, tested: true, found: ['phone-message'], cupPose: 'raised', saucerNoteOpen: true });
    const first = stepApartment({ ...raised, comparisonMade: true, object: 'transmitter' }, { type: 'hint' }).state;
    expect(first.hint).toMatchObject({ row: 'cup-raised', target: 'cup-saucer', rung: 1 });
    expect(first.frame).toBe('fit-cup-saucer');
    const closed = stepApartment(first, { type: 'close-sheet' }).state;
    const second = stepApartment(closed, { type: 'hint' }).state;
    expect(second.hint).toMatchObject({ row: 'cup-raised', target: 'cup-saucer', rung: 2 });

    const bothFoundExceptTin = initialApartmentState({ ...base, tested: true, found: ['phone-message', 'saucer-inscription'] });
    const tin = stepApartment({ ...bothFoundExceptTin, comparisonMade: true, object: 'transmitter' }, { type: 'hint' }).state;
    expect(tin.hint).toMatchObject({ row: 'general-tin', target: 'repair-cover' });
    expect(tin.frame).toBe('fit-repair-cover');
  });

  it('commits pose and filing together on the input dispatch and does not wait for motion', () => {
    const opened = act(initialApartmentState(), 'open-service-flap');
    const tested = stepApartment(opened, { type: 'activate', control: 'test' });
    expect(tested.state.snapshot.tested).toBe(true);
    expect(tested.state.snapshot.found).toContain('a-transmission-recorded');
    expect(tested.effects).toEqual([{ type: 'commit', snapshot: tested.state.snapshot, expectedArchiveEpoch: opened.archiveEpoch }]);
  });

  it('keeps arrival write-free and reports visit or device receipt from the shared mirror', () => {
    const visitAdapter = createApartmentProgressAdapter(createDiscoveryStore(null));
    expect(visitAdapter.getRoomState('apartment')).toBeNull();
    expect(visitAdapter.getApartmentReceipt()).toBe('visit');
    const values = new Map<string, string>();
    const deviceStore = createDiscoveryStore({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    });
    const adapter = createApartmentProgressAdapter(deviceStore);
    expect(adapter.getRoomState('apartment')).toBeNull();
    expect(adapter.getApartmentReceipt()).toBe('visit');
    expect(values.size).toBe(0);
    expect(adapter.commitApartment({ ...initialApartmentSnapshot(), listOpen: true }, deviceStore.getArchiveEpoch())).toBe('device');
    expect(adapter.getApartmentReceipt()).toBe('device');
  });

  it('projects paired reader results in requested id order when they resolve backwards', () => {
    const initial = initialApartmentState({
      ...initialApartmentState().snapshot, flapOpen: true,
      found: ['bent-house-key-note', 'apartment-service-card'],
    });
    const opened = stepApartment(initial, { type: 'activate', control: 'read-service-papers' }).state;
    expect(opened.sheet).toMatchObject({ kind: 'reader', ids: ['bent-house-key-note', 'apartment-service-card'] });
    if (opened.sheet?.kind !== 'reader') throw new Error('Expected paired reader');
    const tags = { request: opened.request, visit: opened.visit, archiveEpoch: opened.archiveEpoch, sheetEpoch: opened.sheetEpoch };
    const serviceCard = { id: 'apartment-service-card', kind: 'memo', title: 'Service card', body: [] } as const;
    const keyNote = { id: 'bent-house-key-note', kind: 'memo', title: 'Key and latch', body: [] } as const;
    const secondFirst = stepApartment(opened, { type: 'reader-resolved', id: 'apartment-service-card', item: serviceCard, ...tags }).state;
    const both = stepApartment(secondFirst, { type: 'reader-resolved', id: 'bent-house-key-note', item: keyNote, ...tags }).state;
    expect(both.readerItems.map(({ id }) => id)).toEqual(opened.sheet.ids);
  });

  it('restarts other pending reader members when retrying a failed pair member', () => {
    const initial = initialApartmentState({
      ...initialApartmentState().snapshot, flapOpen: true,
      found: ['bent-house-key-note', 'apartment-service-card'],
    });
    const opened = stepApartment(initial, { type: 'activate', control: 'read-service-papers' }).state;
    const oldTags = { request: opened.request, visit: opened.visit, archiveEpoch: opened.archiveEpoch, sheetEpoch: opened.sheetEpoch };
    const failed = stepApartment(opened, { type: 'reader-failed', id: 'bent-house-key-note', ...oldTags }).state;
    const retry = stepApartment(failed, { type: 'retry-record', id: 'bent-house-key-note' });
    expect(retry.effects[0]).toMatchObject({ type: 'open-records', ids: ['bent-house-key-note', 'apartment-service-card'] });
    const effect = retry.effects[0];
    if (effect?.type !== 'open-records') throw new Error('Expected reader restart');
    const resolved = stepApartment(retry.state, {
      type: 'reader-resolved', id: 'apartment-service-card',
      item: { id: 'apartment-service-card', kind: 'memo', title: 'Service card', body: [] },
      request: effect.request, visit: effect.visit, archiveEpoch: effect.archiveEpoch, sheetEpoch: effect.sheetEpoch,
    });
    expect(resolved.state.readerItems.map(({ id }) => id)).toEqual(['apartment-service-card']);
  });

  it('clears decrypted reader items immediately on Leave', () => {
    const initial = initialApartmentState({
      version: 1, flapOpen: false, tested: false, wheelAngle: 0, shutterOpen: false, repairCoverOpen: false,
      phoneUp: false, cupPose: 'seated', listOpen: false, cushionUp: false, billOpen: false,
      servicePapersOpen: false, saucerNoteOpen: false, tablePlateRaised: false, serviceTagTurned: false,
      found: ['missed-call'],
    });
    const opening = stepApartment(initial, { type: 'open-found', id: 'missed-call' }).state;
    const item = { id: 'missed-call', kind: 'memo', title: 'Missed call', body: ['synthetic test content'] } as const;
    const loaded = stepApartment(opening, {
      type: 'reader-resolved', id: 'missed-call', item, request: opening.request,
      visit: opening.visit, archiveEpoch: opening.archiveEpoch, sheetEpoch: opening.sheetEpoch,
    }).state;
    expect(loaded.readerItems).toHaveLength(1);
    const left = stepApartment(loaded, { type: 'leave' }).state;
    expect(left.readerItems).toEqual([]);
    expect(left.sheet).toBeNull();
  });
});
