import { describe, expect, it } from 'vitest';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { initialState, step } from '../model.ts';
import { codexIdleAt, codexPoseFor, CODEX_MOTION_MS, createCodexPoseDirector, easeCodexMotion, presentationSerialToSettle } from './pose.ts';
import { fixtureRig } from './__fixtures__/rig.ts';

describe('Codex Room pose director', () => {
  it('uses absolute rig endpoints for the index, cover, leaves, duplicate and guard', () => {
    const pose = codexPoseFor({ ...initialCodexRoomSnapshot(), indexRaised: true, registerOpen: true, leaf: 'back', duplicateDown: true, guardLifted: true }, fixtureRig);
    expect(pose).toMatchObject({ indexBoard: 60, registerCover: -170, leaf1974: 165, leaf1972: 165, leaf1976: 0, duplicateCard: 0, clothGuard: 110 });
    expect(codexPoseFor(initialCodexRoomSnapshot(), fixtureRig)).toMatchObject({ indexBoard: 42, registerCover: 0, duplicateCard: 110 });
  });

  it('turns the leaves above the exposed one and leaves the exposed one flat', () => {
    const turned = (leaf: 'front' | 'middle' | 'back') => {
      const pose = codexPoseFor({ ...initialCodexRoomSnapshot(), registerOpen: true, leaf }, fixtureRig);
      return [pose.leaf1974, pose.leaf1972, pose.leaf1976];
    };
    expect(turned('front')).toEqual([0, 0, 0]);
    expect(turned('middle')).toEqual([165, 0, 0]);
    expect(turned('back')).toEqual([165, 165, 0]);
  });

  it('moves every leaf the turn changes, with no jump at the start', () => {
    const director = createCodexPoseDirector(fixtureRig);
    let state = initialState();
    for (const [index, action] of ([{ type: 'select-object', id: 'register' }, { type: 'activate', control: 'open-register' }, { type: 'select-object', id: 'leaf-2' }] as const).entries()) {
      state = step(state, action).state;
      director.update(state, index * 1_000, false);
      director.sample(index * 1_000 + 900);
    }
    state = step(state, { type: 'activate', control: 'turn-leaf-2' }).state;
    director.update(state, 5_000, false);
    expect(director.sample(5_000).values.leaf1974).toBe(0);
    expect(director.sample(5_400).values.leaf1974).toBe(165);
  });

  it('keeps the approved travel times and cubic ease', () => {
    expect(CODEX_MOTION_MS['open-register']).toBe(360);
    expect(CODEX_MOTION_MS['turn-leaf-3']).toBe(320);
    expect(CODEX_MOTION_MS['close-register']).toBe(1440);
    expect(CODEX_MOTION_MS.leave).toBe(240);
    expect(easeCodexMotion(0.5)).toBeCloseTo(0.875, 12);
  });

  it('animates only from a new reducer feedback serial and lands on its committed pose', () => {
    const initial = initialState();
    const raised = step(initial, { type: 'activate', control: 'read-index' }).state;
    const director = createCodexPoseDirector(fixtureRig);
    director.update(initial, 0, false);
    director.update(raised, 100, false);
    expect(director.sample(100).values.indexBoard).toBe(42);
    expect(director.sample(210).values.indexBoard).toBeGreaterThan(57);
    director.update(raised, 220, false);
    expect(director.sample(320).moving).toBe(false);
    expect(director.sample(320).values).toMatchObject(codexPoseFor(raised.snapshot, fixtureRig));
  });

  it('advances the duplicate pose after a fitting selection and physical action', () => {
    const director = createCodexPoseDirector(fixtureRig);
    let state = initialState();
    director.update(state, 0, false);
    state = step(state, { type: 'select-object', id: 'register' }).state;
    director.update(state, 10, false);
    state = step(state, { type: 'activate', control: 'open-register' }).state;
    director.update(state, 20, false);
    state = step(state, { type: 'select-object', id: 'leaf-3' }).state;
    director.update(state, 400, false);
    state = step(state, { type: 'activate', control: 'turn-leaf-3' }).state;
    director.update(state, 410, false);
    director.sample(800);
    state = step(state, { type: 'select-object', id: 'duplicate' }).state;
    director.update(state, 810, false);
    state = step(state, { type: 'activate', control: 'overlay-1976' }).state;
    director.update(state, 820, false);

    expect(state.snapshot.duplicateDown).toBe(true);
    expect(director.sample(1_200).values.duplicateCard).toBe(0);
  });

  it('settles a physical presentation after interface feedback has advanced its serial', () => {
    const selected = step(initialState(), { type: 'select-object', id: 'register' }).state;
    const state = step(selected, { type: 'activate', control: 'open-register' }).state;
    const director = createCodexPoseDirector(fixtureRig);
    director.update(state, 0, false);
    const sample = director.sample(400);

    expect(state.pending?.motionSerial).not.toBe(state.feedback?.serial);
    expect(presentationSerialToSettle(state, sample)).toBe(state.pending?.motionSerial);
  });

  it('uses independent shade and cord periods and stills them under reduced motion', () => {
    expect(codexIdleAt(2, false).shadeDegrees).toBeCloseTo(3, 8);
    expect(codexIdleAt(11 / 12, false).cordDegrees).not.toBe(0);
    expect(codexIdleAt(5, true)).toEqual({ shadeDegrees: 0, cordDegrees: 0, diffuser: 0.96 });
  });
});
