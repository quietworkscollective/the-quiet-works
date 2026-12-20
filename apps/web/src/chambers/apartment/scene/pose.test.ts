import { describe, expect, it } from 'vitest';
import { APARTMENT_MOTION_MS, apartmentIdleAt, apartmentPoseFor, createApartmentPoseDirector, easeApartmentMotion } from './pose.ts';
import { initialApartmentState, stepApartment } from '../model.ts';
import { fixtureRig } from './__fixtures__/rig.ts';

describe('Apartment pose director', () => {
  it('keeps the pendant, indicator and flat-phone pip moving without touching room state', () => {
    expect(apartmentIdleAt(0, false, false)).toEqual({ pendantDegrees: 0, fridgeIndicator: 0.85, phonePip: 0.25 });
    expect(apartmentIdleAt(2, false, false).pendantDegrees).toBeCloseTo(2, 10);
    expect(apartmentIdleAt(1.25, false, false).fridgeIndicator).toBe(1);
    expect(apartmentIdleAt(4.5, false, false).phonePip).toBe(0.15);
    expect(apartmentIdleAt(4.5, false, true).phonePip).toBe(0);
    expect(apartmentIdleAt(30, true, false)).toEqual({ pendantDegrees: 0, fridgeIndicator: 0.85, phonePip: 0.25 });
  });

  it('keeps the approved action durations, including the longer turned cup return', () => {
    expect(APARTMENT_MOTION_MS['open-service-flap']).toBe(480);
    expect(APARTMENT_MOTION_MS.test).toBe(420);
    expect(APARTMENT_MOTION_MS['examine-key']).toBe(160);
    expect(APARTMENT_MOTION_MS['read-service-papers']).toBe(220);
    expect(APARTMENT_MOTION_MS['set-cup-down']).toBe(300);
    expect(APARTMENT_MOTION_MS['set-cup-down-turned']).toBe(420);
    expect(APARTMENT_MOTION_MS.leave).toBe(240);
    expect(easeApartmentMotion(0.5)).toBeCloseTo(0.875, 12);
  });

  it('eases a fitting only when the reducer supplies a new feedback serial', () => {
    const initial = initialApartmentState();
    const opened = stepApartment(initial, { type: 'activate-fitting', object: 'transmitter', part: 'flap' }).state;
    expect(opened.feedback?.motionRecipeId).toBe('open-service-flap');
    const director = createApartmentPoseDirector(fixtureRig);
    director.update(initial.snapshot, null, 0, false);
    director.update(opened.snapshot, opened.feedback, 100, false);
    expect(director.sample(100).values.AP_Flap).toBe(0);
    expect(director.sample(170).values.AP_Key).toBeGreaterThan(80);
    expect(director.sample(170).values.AP_Flap).toBe(0);
    expect(director.sample(290).values.AP_Key).toBe(0);
    expect(director.sample(290).values.AP_Flap).toBeGreaterThan(0);
    expect(director.sample(340).values.AP_Flap).toBeGreaterThan(55);
    expect(director.sample(340).values.AP_Flap).toBeLessThan(70);
    expect(director.sample(580).values.AP_Flap).toBe(85);
    expect(director.sample(581).moving).toBe(false);
  });

  it('gives an inspect action its short eased key rock and return from its reducer recipe', () => {
    const initial = initialApartmentState();
    const selected = stepApartment(initial, { type: 'select-object', id: 'bent-key' }).state;
    const examined = stepApartment(selected, { type: 'activate', control: 'examine-key' }).state;
    const director = createApartmentPoseDirector(fixtureRig);
    director.update(selected.snapshot, null, 0, false);
    director.update(examined.snapshot, examined.feedback, 100, false);
    expect(director.sample(180).values.AP_Key).toBe(2);
    expect(director.sample(260).values.AP_Key).toBe(0);
  });

  it('plays the full Test sequence, advancing one wheel tooth and raising the shutter', () => {
    const initial = initialApartmentState();
    const opened = stepApartment(initial, { type: 'activate-fitting', object: 'transmitter', part: 'flap' }).state;
    const tested = stepApartment(opened, { type: 'activate-fitting', object: 'transmitter', part: 'button' }).state;
    const director = createApartmentPoseDirector(fixtureRig);
    director.update(opened.snapshot, opened.feedback, 0, false);
    director.update(tested.snapshot, tested.feedback, 500, false);
    expect(director.sample(530).values.AP_Button).toBeLessThan(0);
    const stroke = director.sample(570);
    expect(stroke.values.AP_Button).toBeLessThan(0);
    expect(stroke.values.AP_Finger).toBeGreaterThan(0);
    const capture = director.sample(760);
    expect(capture.values.AP_Wheel).toBe(15);
    expect(capture.values.AP_RecordShutter).toBe(32);
    expect(capture.values.AP_Pawl).toBe(0);
    const settled = director.sample(920);
    expect(settled.values.AP_Wheel).toBe(15);
    expect(settled.values.AP_RecordShutter).toBe(32);
    expect(tested.snapshot.shutterOpen).toBe(true);
  });

  it('keeps immediate final poses and distinct stop contact in reduced motion', () => {
    const initial = initialApartmentState();
    const stopped = stepApartment(initial, { type: 'activate', control: 'test' }).state;
    const director = createApartmentPoseDirector(fixtureRig);
    director.update(initial.snapshot, null, 0, true);
    director.update(stopped.snapshot, stopped.feedback, 10, true);
    const sample = director.sample(10);
    expect(sample.moving).toBe(false);
    expect(sample.contact).toBe('stop');
    expect(sample.values).toEqual(apartmentPoseFor(stopped.snapshot, fixtureRig));
  });
});
