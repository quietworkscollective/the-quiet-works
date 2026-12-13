import { describe, expect, it } from 'vitest';
import { greatAtriumRuntime, type AtriumState } from '../model.ts';
import { fixtureRig } from './__fixtures__/rig.ts';
import { ATRIUM_MOTION_MS, createSetDirector, drawnLegs, pathPoint, pencilStop, type SetDirector } from './pose.ts';
import { directorInput, routeGeometry, settledSetPose } from './scene-model.ts';

const route = routeGeometry(fixtureRig);
const fresh = (): AtriumState => greatAtriumRuntime.restore(null, null, [], 0);

function press(state: AtriumState, object: 'drawing' | 'bracket' | 'low-arm', control: Parameters<typeof directorInput>[1] & string): AtriumState {
  const captured = { object, control, intent: 'act', visit: state.visit, sheet: state.sheet } as const;
  return greatAtriumRuntime.step(state, { type: 'activate', press: captured }).state;
}

function show(director: SetDirector, state: AtriumState, now: number, control?: string, reducedMotion = false): void {
  director.update(directorInput(greatAtriumRuntime.view(state), control as never), now, reducedMotion);
}

describe('Great Atrium set director', () => {
  it('settles on the first state it is given and reports no motion', () => {
    const director = createSetDirector(route);
    show(director, fresh(), 0);
    const { pose, moving } = director.sample(0);
    expect(moving).toBe(false);
    expect(pose.pencil).toEqual(route.parked);
    expect(pose.drawn).toEqual([0, 0, 0]);
    expect(pose).toEqual(settledSetPose(fixtureRig, greatAtriumRuntime.view(fresh())));
  });

  it('slides the pencil from its park onto the Office mark when the trace starts', () => {
    const director = createSetDirector(route);
    const parked = fresh();
    show(director, parked, 0);
    show(director, press(parked, 'drawing', 'trace-return'), 100, 'trace-return');
    const mid = director.sample(100 + ATRIUM_MOTION_MS.seat / 2);
    expect(mid.moving).toBe(true);
    expect(mid.pose.pencil[0]).toBeGreaterThan(route.lines[1][0]![0]);
    expect(mid.pose.pencil[0]).toBeLessThan(route.parked[0]);
    const end = director.sample(100 + ATRIUM_MOTION_MS.seat + ATRIUM_MOTION_MS.nudge);
    expect(end.pose.pencil).toEqual(route.lines[1][0]);
    expect(end.moving).toBe(false);
  });

  it('draws a leg behind the pencil: the stroke grows along its path and ends whole', () => {
    const director = createSetDirector(route);
    const office = press(fresh(), 'drawing', 'trace-return');
    show(director, office, 0);
    const exchange = press(office, 'drawing', 'dest-exchange');
    expect(exchange.phase).toBe('exchange');
    show(director, exchange, 1000, 'dest-exchange');

    const start = director.sample(1000);
    expect(start.pose.drawn[0]).toBe(0);
    expect(start.pose.pencil).toEqual(route.lines[1][0]);
    let last = 0;
    for (const share of [0.25, 0.5, 0.75]) {
      const { pose, moving } = director.sample(1000 + ATRIUM_MOTION_MS.stroke * share);
      expect(moving).toBe(true);
      expect(pose.drawn[0]).toBeGreaterThan(last);
      expect(pose.drawn[0]).toBeLessThan(1);
      // The pencil stands at the stroke's leading end.
      const lead = pathPoint(route.lines[1], pose.drawn[0]);
      expect(pose.pencil[0]).toBeCloseTo(lead[0], 9);
      expect(pose.pencil[1]).toBeCloseTo(lead[1], 9);
      last = pose.drawn[0];
    }
    const end = director.sample(1000 + ATRIUM_MOTION_MS.stroke + ATRIUM_MOTION_MS.nudge);
    expect(end.pose.drawn).toEqual([1, 0, 0]);
    expect(end.pose.pencil).toEqual(pencilStop(route, 'exchange'));
    expect(end.moving).toBe(false);
  });

  it('eases a turned bracket from rest to its stop', () => {
    const director = createSetDirector(route);
    const selected = greatAtriumRuntime.step(fresh(), { type: 'select-object', id: 'bracket' }).state;
    show(director, selected, 0);
    show(director, press(selected, 'bracket', 'turn-bracket'), 0, 'turn-bracket');
    const quarter = director.sample(ATRIUM_MOTION_MS.bracket * 0.25).pose.channels.bracket;
    const half = director.sample(ATRIUM_MOTION_MS.bracket * 0.5).pose.channels.bracket;
    expect(quarter).toBeGreaterThan(0);
    expect(quarter).toBeLessThan(0.25);
    expect(half).toBeCloseTo(0.5, 6);
    expect(director.sample(ATRIUM_MOTION_MS.bracket).pose.channels.bracket).toBe(1);
  });

  it('shows the same final poses at once under reduced motion', () => {
    const director = createSetDirector(route);
    const office = press(fresh(), 'drawing', 'trace-return');
    show(director, office, 0, undefined, true);
    const exchange = press(office, 'drawing', 'dest-exchange');
    show(director, exchange, 10, 'dest-exchange', true);
    const { pose, moving } = director.sample(10);
    expect(moving).toBe(false);
    expect(pose.drawn).toEqual([1, 0, 0]);
    expect(pose.pencil).toEqual(pencilStop(route, 'exchange'));
    expect(pose.nudge).toBeNull();
  });

  it('rattles a refused key and hops a touched fitting, then rests', () => {
    const director = createSetDirector(route);
    const parked = fresh();
    show(director, parked, 0);
    // A destination before the trace has started is refused.
    const refused = press(parked, 'drawing', 'dest-tomorrow');
    expect(refused.phase).toBe('parked');
    show(director, refused, 0, 'dest-tomorrow');
    const mid = director.sample(ATRIUM_MOTION_MS.nudge / 2);
    expect(mid.pose.nudge).toMatchObject({ node: 'GA_KeyTomorrow', refused: true });
    expect(mid.pose.nudge!.amount).toBeCloseTo(1, 6);
    expect(mid.moving).toBe(true);
    const after = director.sample(ATRIUM_MOTION_MS.nudge);
    expect(after.pose.nudge).toBeNull();
    expect(after.moving).toBe(false);
  });

  it('draws a newly selected square\'s support path out from the roof', () => {
    const director = createSetDirector(route);
    show(director, fresh(), 0);
    const square = { batch: 'GA_Squares_B', instanceId: 3 } as const;
    show(director, greatAtriumRuntime.step(fresh(), { type: 'select-object', id: 'square', square }).state, 0);
    expect(director.sample(0).pose.support).toBe(0);
    expect(director.sample(ATRIUM_MOTION_MS.support / 2).pose.support).toBeCloseTo(0.5, 6);
    expect(director.sample(ATRIUM_MOTION_MS.support).pose.support).toBe(1);
  });

  it('counts the legs a phase has drawn', () => {
    expect((['parked', 'office', 'exchange', 'tomorrow', 'returned'] as const).map(drawnLegs)).toEqual([0, 0, 1, 2, 3]);
  });
});
