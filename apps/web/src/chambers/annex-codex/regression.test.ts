import { describe, expect, it } from 'vitest';
import type { Finding } from './contract.ts';
import { availableControls, initialState, objectCatalog, overflowControls, restore, snapshot, step, view } from './model.ts';

const context = (found: readonly Finding[] = []) => ({ found, mode: 'text' as const, reducedMotion: true, archiveEpoch: 0 });
const activate = (state: ReturnType<typeof initialState>, objectId: string, controlId: string) =>
  step(state, { type: 'activate', objectId, controlId }).state;
const traceA = (state: ReturnType<typeof initialState>) => activate(state, 'tin-a', 'trace-tin-a');
const traceB = (state: ReturnType<typeof initialState>) => activate(state, 'tin-b', 'trace-tin-b');
const openByCatch = (state: ReturnType<typeof initialState>) => activate(activate(state, 'lid-handle', 'lift-catch'), 'lid-handle', 'open-lids');
const openPrimary = (state = initialState()) => activate(traceB(traceA(state)), 'lid-handle', 'open-lids');

describe('room regression guards', () => {
  it('a fresh visit selects Tin A', () => {
    expect(initialState().selectedObject).toBe('tin-a');
  });

  it('the second valid trace releases the catch while the lids stay shut', () => {
    const state = traceB(traceA(initialState()));
    expect(state.catch).toBe('free');
    expect(state.lids).toBe('shut');
    expect(state.caption).toBe('Tin B traced on the right. Lid handle unlocked. Open lids.');
  });

  it('an engaged shoe attempt refuses without changing fittings or eligibility', () => {
    let state = activate(initialState(), 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    const before = { shoe: state.shoe, service: state.service, eligible: state.eligible };
    const result = step(state, { type: 'activate', objectId: 'guide-shoe', controlId: 'trace-shoe' });
    expect({ shoe: result.state.shoe, service: result.state.service, eligible: result.state.eligible }).toEqual(before);
    expect(result.state.caption).toBe('Park the pencil first.');
    expect(result.state.focusTarget).toBe('park-pencil');
  });

  it('a successful eligibility action alone leaves the Archive unchanged', () => {
    let state = openByCatch(initialState());
    state = step(state, { type: 'selectObject', id: 'wooden-boat' }).state;
    state = activate(state, 'wooden-boat', 'lift-boat');
    const result = step(state, { type: 'activate', objectId: 'wooden-boat', controlId: 'inspect-underside' });
    expect(result.state.eligible.boat).toBe(true);
    expect(result.state.found).not.toContain('boat-hinge-note');
    expect(result.effects.some((effect) => effect.type === 'record')).toBe(false);
    expect(result.effects.some((effect) => effect.type === 'verify')).toBe(false);
  });
});

describe('acceptance: primary and alternate openings', () => {
  it('completes the three deliberate presses and keeps the result, contents, rail and drawer cue visible', () => {
    const first = traceA(initialState());
    expect(first.caption).toBe('Tin A traced on the left.');
    expect(first.left).toBe('a');
    const second = traceB(first);
    expect(second.caption).toBe('Tin B traced on the right. Lid handle unlocked. Open lids.');
    expect(second.right).toBe('b');
    expect(second.catch).toBe('free');
    expect(second.lids).toBe('shut');
    const third = activate(second, 'lid-handle', 'open-lids');
    const projected = view(third, context());
    expect(third.caption).toBe('Matching outlines. Different contents.');
    expect(projected.result).toBe('Matching outlines. Different contents.\nA holds a wooden boat. B holds a blue bowl in cotton.');
    expect(projected.rail).toContain('Matching outlines establish matching outlines.');
    expect(projected.drawerCue).toBe('Trial record in the service drawer.');
    expect(third.found).toContain('matching-outlines');
  });

  it.each([
    ['blank glass', initialState()],
    ['A only', traceA(initialState())],
    ['wing portrait', activate(initialState(), 'wing-nut', 'trace-wing-nut')],
  ])('opens from %s through the hand catch without changing existing marks', (_name, starting) => {
    const before = { left: starting.left, right: starting.right };
    const opened = openByCatch(starting);
    expect(opened.lids).toBe('open');
    expect(opened.catch).toBe('free');
    expect({ left: opened.left, right: opened.right }).toEqual(before);
    expect(view(opened, context()).result).toBe('Matching outlines. Different contents.\nA holds a wooden boat. B holds a blue bowl in cotton.\nBoth rims fit the same register marks.');
  });

  it.each([
    ['blank glass', initialState()],
    ['A only', traceA(initialState())],
    ['wing portrait', activate(initialState(), 'wing-nut', 'trace-wing-nut')],
  ])('parks the pencil to open both lids from %s without changing marks', (_name, starting) => {
    const before = { left: starting.left, right: starting.right };
    const opened = activate(starting, 'pencil-rest', 'park-pencil');
    expect(opened.grip).toBe('parked');
    expect(opened.catch).toBe('free');
    expect(opened.lids).toBe('open');
    expect({ left: opened.left, right: opened.right }).toEqual(before);
    expect(opened.caption).toBe('Pencil parked. Both lids open.');
    expect(view(opened, context()).result).toBe('Matching outlines. Different contents.\nA holds a wooden boat. B holds a blue bowl in cotton.\nBoth rims fit the same register marks.');
    expect(view(opened, context()).drawerCue).toBe('Trial record in the service drawer.');
  });

  it('groups exposed object choices by station and omits concealed contents', () => {
    const blank = objectCatalog(initialState());
    expect(blank.map((group) => group.label)).toEqual(['Pantograph', 'Specimen hood', 'Service drawer']);
    expect(blank.flatMap((group) => group.objects.map((object) => object.id))).not.toContain('wooden-boat');
    expect(blank.flatMap((group) => group.objects.map((object) => object.id))).not.toContain('trial-record');
    const opened = objectCatalog(openPrimary());
    expect(opened.flatMap((group) => group.objects.map((object) => object.id))).toContain('wooden-boat');
  });

  it('keeps B available while refusing it before A, then frees the catch on the valid second trace', () => {
    const selectedB = step(initialState(), { type: 'selectObject', id: 'tin-b' }).state;
    expect(availableControls(selectedB).map((item) => item.controlId)).toContain('trace-tin-b');
    expect(activate(selectedB, 'tin-b', 'trace-tin-b').caption).toBe('Trace tin A first.');
    const a = traceA(initialState());
    const b = traceB(a);
    expect(b.catch).toBe('free');
    expect(b.lids).toBe('shut');
    expect(b.left).toBe('a');
    expect(b.right).toBe('b');
  });

  it('uses three fixed Tin A actions and the ordered overflow for its fifth action', () => {
    const open = openPrimary();
    const tinA = step(open, { type: 'selectObject', id: 'tin-a' }).state;
    expect(availableControls(tinA).map((item) => item.controlId)).toEqual(['trace-tin-a', 'lift-boat', 'inspect-left-line']);
    expect(overflowControls(tinA).map((item) => item.controlId)).toEqual(['wipe-left', 'inspect-rims']);
    const inspect = activate(tinA, 'tin-a', 'inspect-rims');
    expect(inspect.caption).toBe('The guide touches only the rolled rim.');
    expect(inspect.focusTarget).toBe('more-actions');
  });
});

describe('acceptance: drawer, hints and replay', () => {
  it('allows a deliberate drawer-first read and raises the tab on the later reveal', () => {
    let state = initialState();
    state = step(state, { type: 'selectStation', id: 'service-drawer' }).state;
    const opened = step(state, { type: 'activate', objectId: 'service-drawer', controlId: 'open-drawer' });
    expect(opened.state.drawer).toBe('open');
    const read = step(opened.state, { type: 'activate', objectId: 'trial-record', controlId: 'read-trial-record' });
    expect(read.state.trialRead).toBe(true);
    expect(read.state.reader?.title).toBe('Trial record');
    expect(read.effects.filter((effect) => effect.type === 'record')).toHaveLength(1);
    state = step(read.state, { type: 'panelNavigation', panel: 'reader', direction: 'close' }).state;
    state = openPrimary(state);
    expect(view(state, context()).drawerCue).toBe('Trial record in the service drawer.');
    expect(state.found.filter((id) => id === 'trial-record')).toHaveLength(1);
  });

  it('presents all three hint rungs, then repeats rung three while the target stays valid', () => {
    const state = openPrimary();
    const first = step(state, { type: 'activate', objectId: 'hint', controlId: 'hint' });
    expect(view(first.state, context()).hint).toBe('The service drawer has a raised tab.');
    const second = step(first.state, { type: 'activate', objectId: 'hint', controlId: 'hint' });
    expect(view(second.state, context()).hint).toBe('Pull the brass handle below the tins.');
    const third = step(second.state, { type: 'activate', objectId: 'hint', controlId: 'hint' });
    expect(view(third.state, context()).hint).toBe('Press Open service drawer.');
    const fourth = step(third.state, { type: 'activate', objectId: 'hint', controlId: 'hint' });
    expect(view(fourth.state, context()).hint).toBe('Press Open service drawer.');
  });

  it('resets the hint ladder when the selected target changes and prioritizes an obstruction', () => {
    let state = openPrimary();
    state = step(state, { type: 'activate', objectId: 'hint', controlId: 'hint' }).state;
    expect(view(state, context()).hint).toBe('The service drawer has a raised tab.');
    state = activate(state, 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    state = step(state, { type: 'activate', objectId: 'guide-shoe', controlId: 'trace-shoe' }).state;
    expect(state.caption).toBe('Park the pencil first.');
    state = step(state, { type: 'activate', objectId: 'hint', controlId: 'hint' }).state;
    expect(view(state, context()).hint).toBe('The grip bears on the shoe.');
  });

  it('honours a deliberate boat selection after the trial record is read', () => {
    let state = openPrimary();
    state = step(state, { type: 'selectObject', id: 'service-drawer' }).state;
    state = activate(state, 'service-drawer', 'open-drawer');
    state = step(state, { type: 'activate', objectId: 'trial-record', controlId: 'read-trial-record' }).state;
    state = step(state, { type: 'panelNavigation', panel: 'reader', direction: 'close' }).state;
    state = step(state, { type: 'selectObject', id: 'wooden-boat' }).state;

    const hinted = step(state, { type: 'activate', objectId: 'hint', controlId: 'hint' }).state;

    expect(hinted.hintTarget).toBe('lift-boat');
  });

  it('raises the drawer tab after a drawer-first read and keeps the single find', () => {
    let state = step(initialState(), { type: 'selectObject', id: 'service-drawer' }).state;
    state = activate(state, 'service-drawer', 'open-drawer');
    const read = step(state, { type: 'activate', objectId: 'trial-record', controlId: 'read-trial-record' });
    state = step(read.state, { type: 'panelNavigation', panel: 'reader', direction: 'close' }).state;
    state = activate(state, 'service-drawer', 'close-drawer');
    state = openPrimary(state);
    expect(state.trialRead).toBe(true);
    expect(view(state, context()).drawerCue).toBe('Trial record in the service drawer.');
    expect(state.found.filter((id) => id === 'trial-record')).toHaveLength(1);
  });

  it('keeps an unread drawer cue through closure, wiping and a same-entry restore', () => {
    let state = openPrimary();
    state = activate(state, 'lid-handle', 'close-lids');
    state = activate(state, 'tin-a', 'wipe-left');
    const resumed = restore(snapshot(state), null, []);
    expect(view(resumed, context()).drawerCue).toBe('Trial record in the service drawer.');
    expect(resumed.lids).toBe('shut');
    expect(resumed.left).toBe('clear');
  });
});

describe('acceptance: fittings and repeated input', () => {
  it('guards B and both incomplete comparison requests, then compares and separates manually', () => {
    expect(activate(initialState(), 'tin-b', 'trace-tin-b').caption).toBe('Trace tin A first.');
    expect(activate(initialState(), 'lid-handle', 'compare-outlines').caption).toBe('Trace tin A first.');
    expect(activate(traceA(initialState()), 'lid-handle', 'compare-outlines').caption).toBe('Trace tin B first.');
    const bOnly = activate(openByCatch(traceB(traceA(initialState())),), 'tin-a', 'wipe-left');
    expect(activate(bOnly, 'lid-handle', 'compare-outlines').caption).toBe('Trace tin A first.');

    const traced = traceB(traceA(initialState()));
    const together = activate(traced, 'lid-handle', 'compare-outlines');
    expect(together.panesTogether).toBe(true);
    expect(activate(together, 'tin-a', 'trace-tin-a').panesTogether).toBe(false);
    expect(activate(together, 'lid-handle', 'separate-panes').panesTogether).toBe(false);
  });

  it('wipes both panes manually and preserves repeat feedback without restoring old marks', () => {
    let state = traceB(traceA(initialState()));
    state = activate(state, 'lid-handle', 'compare-outlines');
    expect(state.caption).toBe('The lines fit exactly.');
    state = activate(state, 'tin-a', 'wipe-left');
    expect(state.left).toBe('clear');
    expect(state.right).toBe('b');
    expect(state.caption).toBe('Tin A glass clear.');
    state = activate(state, 'tin-b', 'wipe-right');
    expect(state.right).toBe('clear');
    expect(state.caption).toBe('Tin B glass clear.');
    expect(activate(state, 'tin-b', 'wipe-right').caption).toBe('Right glass already clear.');
  });

  it('returns the shoe on drawer closure and keeps the eligibility mark', () => {
    let state = activate(initialState(), 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    state = activate(state, 'pencil-rest', 'park-pencil');
    state = activate(state, 'guide-shoe', 'trace-shoe');
    expect(state.shoe).toBe('socket');
    expect(state.service).toBe('shoe');
    expect(state.eligible.shoe).toBe(true);
    state = activate(state, 'service-drawer', 'close-drawer');
    expect(state.shoe).toBe('arm');
    expect(state.service).toBe('shoe');
    expect(state.eligible.shoe).toBe(true);
    expect(state.caption).toBe('Shoe back on the arm. Service drawer shut.');
  });

  it('checks the three close obstructions in the approved order', () => {
    let state = openPrimary();
    state = activate(state, 'tin-a', 'lift-boat');
    expect(activate(state, 'lid-handle', 'close-lids').caption).toBe('Replace boat first.');
    state = activate(state, 'wooden-boat', 'replace-boat');
    state = activate(state, 'wooden-boat', 'raise-mast');
    expect(activate(state, 'lid-handle', 'close-lids').caption).toBe('Fold mast first.');
    state = activate(state, 'wooden-boat', 'fold-mast');
    state = activate(state, 'bowl-and-cotton', 'lift-cloth');
    expect(activate(state, 'lid-handle', 'close-lids').caption).toBe('Replace cloth first.');
  });

  it('repeats already-true catch, lid, drawer, boat, mast and cloth requests without reversing them', () => {
    let state = initialState();
    state = activate(state, 'lid-handle', 'lift-catch');
    expect(activate(state, 'lid-handle', 'lift-catch').caption).toBe('Lid handle already unlocked.');
    state = activate(state, 'lid-handle', 'open-lids');
    expect(activate(state, 'lid-handle', 'open-lids').caption).toBe('Both lids already open.');
    state = activate(state, 'tin-a', 'lift-boat');
    expect(activate(state, 'wooden-boat', 'lift-boat').caption).toBe('Boat already in the cradle.');
    state = activate(state, 'wooden-boat', 'raise-mast');
    expect(activate(state, 'wooden-boat', 'raise-mast').caption).toBe('Mast already upright.');
    state = activate(state, 'bowl-and-cotton', 'lift-cloth');
    expect(activate(state, 'bowl-and-cotton', 'lift-cloth').caption).toBe('Cloth already lifted.');
    state = activate(state, 'service-drawer', 'open-drawer');
    expect(activate(state, 'service-drawer', 'open-drawer').caption).toBe('Service drawer already open.');
  });
});

describe('acceptance: Archive and recovery', () => {
  it('starts one verification for a deliberate eligible read and discards a stale completion after close', () => {
    let state = initialState();
    state = activate(state, 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    state = activate(state, 'pencil-rest', 'park-pencil');
    state = activate(state, 'guide-shoe', 'trace-shoe');
    const read = step(state, { type: 'activate', objectId: 'guide-shoe', controlId: 'read-shoe-note' });
    const verify = read.effects.find((effect) => effect.type === 'verify');
    expect(verify?.type).toBe('verify');
    if (verify?.type !== 'verify') throw new Error('Verification effect was not issued');
    const repeated = step(read.state, { type: 'activate', objectId: 'guide-shoe', controlId: 'read-shoe-note' });
    expect(repeated.effects.filter((effect) => effect.type === 'verify')).toHaveLength(0);
    const closed = step(repeated.state, { type: 'panelNavigation', panel: 'reader', direction: 'close' });
    const stale = step(closed.state, { type: 'verificationFinished', requestId: verify.requestId, result: { id: verify.id, kind: 'secret', title: 'Portrait of a guide shoe', body: [] } });
    expect(stale.state.found).not.toContain('service-shoe-note');
    expect(stale.effects).toHaveLength(0);
  });

  it('records a secret only after verified reading, and leaves failed reads retryable', () => {
    let state = initialState();
    state = openByCatch(state);
    state = activate(state, 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    state = activate(state, 'pencil-rest', 'park-pencil');
    state = activate(state, 'guide-shoe', 'trace-shoe');
    const read = step(state, { type: 'activate', objectId: 'guide-shoe', controlId: 'read-shoe-note' });
    const verify = read.effects.find((effect) => effect.type === 'verify');
    if (verify?.type !== 'verify') throw new Error('Verification effect was not issued');
    const failed = step(read.state, { type: 'verificationFinished', requestId: verify.requestId, result: null });
    expect(failed.state.caption).toBe('Note stayed shut. Try again.');
    expect(failed.state.found).not.toContain('service-shoe-note');
    const retry = step(failed.state, { type: 'activate', objectId: 'guide-shoe', controlId: 'read-shoe-note' });
    expect(retry.effects.some((effect) => effect.type === 'verify')).toBe(true);
  });

  it('opens verified papers from an Archive listing without changing hardware', () => {
    const found: Finding[] = [
      { id: 'boat-hinge-note', kind: 'secret', title: 'The hinge nobody ordered' },
      { id: 'trial-record', kind: 'memo', title: 'Trial record' },
    ];
    const state = restore(null, null, found);
    const listing = view(state, context(found)).foundTitles;
    expect(listing.map((item) => item.id)).toEqual(['trial-record', 'boat-hinge-note']);
    const read = step(state, { type: 'openFound', id: 'boat-hinge-note' });
    expect(read.state.lids).toBe('shut');
    expect(read.effects.some((effect) => effect.type === 'verify')).toBe(true);
  });

  it('closes readers on same-entry reload while restoring committed pose and eligibility', () => {
    let state = openPrimary();
    state = activate(state, 'service-drawer', 'open-drawer');
    state = step(state, { type: 'selectObject', id: 'guide-shoe' }).state;
    state = activate(state, 'pencil-rest', 'park-pencil');
    state = activate(state, 'guide-shoe', 'trace-shoe');
    const read = step(state, { type: 'activate', objectId: 'guide-shoe', controlId: 'read-shoe-note' });
    const pose = snapshot(read.state);
    const resumed = restore(pose, null, []);
    expect(resumed.drawer).toBe('open');
    expect(resumed.shoe).toBe('socket');
    expect(resumed.eligible.shoe).toBe(true);
    expect(resumed.reader).toBeNull();
    expect(JSON.stringify(pose)).not.toContain('annex-codex/v2');
  });

  it('migrates legacy eligibility and uses the completed opening when only its finding survives', () => {
    const migrated = restore({
      selectedGuide: 'wingnut',
      hoodOpen: false,
      comparisonRevealed: false,
      discoveryTokens: ['annex-codex/v1/service-shoe/traced'],
      lines: { tinA: 'partial', tinB: 'empty' },
      lineProgress: { tinA: 0.5 },
    }, null, [{ id: 'matching-outlines', kind: 'payoff' }]);
    expect(migrated.revealed).toBe(true);
    expect(migrated.lids).toBe('open');
    expect(migrated.catch).toBe('free');
    expect(migrated.left).toBe('clear');
    expect(migrated.eligible.shoe).toBe(true);
    expect(view(migrated, context()).drawerCue).toBe('Trial record in the service drawer.');
  });

  it('keeps an open reader and the committed bench when presentation is lost', () => {
    const state = initialState();
    const drawer = activate(state, 'service-drawer', 'open-drawer');
    const reader = step(drawer, { type: 'activate', objectId: 'trial-record', controlId: 'read-trial-record' }).state;
    const text = step(reader, { type: 'presentationLost' }).state;
    expect(text.reader?.title).toBe('Trial record');
    expect(text.drawer).toBe('open');
    expect(text.caption).toBe('Text view open.');
  });
});

describe('machine-made mark', () => {
  it('reading the maker plate states the machine-made credit the artwork carries', () => {
    const catalogued = objectCatalog(initialState()).flatMap((group) => group.objects);
    expect(catalogued.find((object) => object.id === 'maker-plate')?.label).toBe('Maker plate');
    let state = step(initialState(), { type: 'selectObject', id: 'maker-plate' }).state;
    state = step(state, { type: 'activate', objectId: 'maker-plate', controlId: 'read-plate' }).state;
    expect(state.caption).toBe('Machine-made · Codex / OpenAI.');
  });
});
