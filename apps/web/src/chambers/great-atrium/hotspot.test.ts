import { describe, expect, it } from 'vitest';
import { greatAtriumRuntime, hotspotActions, type AtriumState, type ModelAction, type SceneHit } from './model.ts';

const fresh = (): AtriumState => greatAtriumRuntime.restore(null, null, [], 0);
const run = (state: AtriumState, actions: readonly ModelAction[]): AtriumState => actions.reduce((current, action) => greatAtriumRuntime.step(current, action).state, state);
const tap = (state: AtriumState, hit: SceneHit): AtriumState => run(state, hotspotActions(state, hit));

describe('Great Atrium scene taps', () => {
  it('carries out the pencil, a key and the door through the reducer\'s own presses', () => {
    const office = tap(fresh(), { objectId: 'drawing', controlId: 'trace-return' });
    expect(office.phase).toBe('office');
    const exchange = tap(office, { objectId: 'drawing', controlId: 'dest-exchange' });
    expect(exchange.phase).toBe('exchange');
    expect(exchange.caption).toBe('Line drawn to THE EXCHANGE.');
    const leave = hotspotActions(exchange, { objectId: 'interior-door', controlId: 'leave' });
    expect(greatAtriumRuntime.step(exchange, leave[0]!).effects).toContainEqual({ type: 'leave' });
  });

  it('returns to the drawing before the pencil acts from another fitting', () => {
    const plate = greatAtriumRuntime.step(fresh(), { type: 'select-object', id: 'desk-plate' }).state;
    const actions = hotspotActions(plate, { objectId: 'drawing', controlId: 'trace-return' });
    expect(actions.map((action) => action.type)).toEqual(['select-object', 'activate']);
    expect(run(plate, actions)).toMatchObject({ object: 'drawing', phase: 'office' });
  });

  it('acts on a fitting already in view, one step further at each tap', () => {
    const station = greatAtriumRuntime.step(fresh(), { type: 'select-station', id: 'low-arm' }).state;
    const tilted = tap(station, { objectId: 'low-arm' });
    expect(tilted).toMatchObject({ armTilted: true, caption: 'Arm tilted. Leather stop in view.' });
    const rubbed = tap(tilted, { objectId: 'low-arm' });
    expect(rubbed.leatherExposed).toBe(true);
    // The ledger is its own part of the fitting: a tap on it reads it, whatever step the arm is at.
    const ledger = tap(tilted, { objectId: 'low-arm', prefer: 'read-ledger' });
    expect(ledger.found).toContain('assembly-ledger');
  });

  it('travels to a fitting seen from another view and acts on the next tap', () => {
    const arrival = fresh();
    const first = hotspotActions(arrival, { objectId: 'bracket' });
    expect(first).toEqual([{ type: 'select-object', id: 'bracket' }]);
    const close = run(arrival, first);
    expect(close).toMatchObject({ object: 'bracket', bracketTurned: false });
    expect(tap(close, { objectId: 'bracket' })).toMatchObject({ bracketTurned: true });
  });

  it('selects the tapped roof square, and answers nothing behind a full panel', () => {
    const square = { batch: 'GA_Squares_A', instanceId: 7 } as const;
    expect(tap(fresh(), { objectId: 'square', square })).toMatchObject({ object: 'square', square });
    const objects = greatAtriumRuntime.step(fresh(), { type: 'activate', press: { object: 'room', control: 'objects', intent: 'review', visit: 1, sheet: 1 } }).state;
    expect(objects.panel).toBe('objects');
    expect(hotspotActions(objects, { objectId: 'bracket' })).toEqual([]);
  });
});
