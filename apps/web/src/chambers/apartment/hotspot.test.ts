import { describe, expect, it } from 'vitest';
import { apartmentView, initialApartmentState, projectFittingCommand, stepApartment } from './model.ts';
import { OBJECTS } from './contract.ts';

describe('Apartment fitting command projection', () => {
  it('maps each visible physical trigger to the same command as its tray action', () => {
    let state = initialApartmentState();
    expect(projectFittingCommand(state, 'transmitter', 'flap')).toBe('open-service-flap');
    expect(projectFittingCommand(state, 'transmitter', 'button')).toBeNull();
    state = stepApartment(state, { type: 'activate-fitting', object: 'transmitter', part: 'flap' }).state;
    expect(projectFittingCommand(state, 'transmitter', 'button')).toBe('test');
    expect(projectFittingCommand(state, 'transmitter', 'wheel')).toBe('test');
    expect(projectFittingCommand(state, 'bent-key', 'key')).toBe('examine-key');
    expect(projectFittingCommand(state, 'service-papers', 'papers')).toBe('read-service-papers');
    expect(projectFittingCommand(state, 'repair-cover', 'cover-tab')).toBe('lift-repair-cover');
    expect(projectFittingCommand(state, 'phone', 'phone')).toBe('lift-phone');
    expect(projectFittingCommand(state, 'bill', 'bill')).toBe('read-bill');
    expect(projectFittingCommand(state, 'cup-saucer', 'cup')).toBe('lift-cup');
    expect(projectFittingCommand(state, 'shopping-list', 'magnet')).toBe('turn-magnet');
    expect(projectFittingCommand(state, 'cushion', 'cushion')).toBe('lift-cushion');
    expect(projectFittingCommand(state, 'table-plate', 'plate')).toBe('read-plate');
    expect(projectFittingCommand(state, 'service-tag', 'tag')).toBe('read-service-tag');
  });

  it('uses the saucer and cup parts for turn, reread and note reopening without extra tray verbs', () => {
    let state = initialApartmentState();
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'cup' }).state;
    state = stepApartment(state, { type: 'close-sheet' }).state;
    expect(projectFittingCommand(state, 'cup-saucer', 'cup')).toBe('lift-cup');
    expect(projectFittingCommand(state, 'cup-saucer', 'saucer')).toBe('turn-saucer');
    state = stepApartment(state, { type: 'activate-fitting', object: 'cup-saucer', part: 'saucer' }).state;
    expect(projectFittingCommand(state, 'cup-saucer', 'saucer')).toBe('reread-saucer');
    expect(projectFittingCommand(state, 'cup-saucer', 'cup')).toBe('lift-cup');
  });

  it('does not expose structural surfaces or hidden internal fittings as bindings', () => {
    const state = initialApartmentState();
    expect(OBJECTS.map(({ id }) => id)).not.toEqual(expect.arrayContaining(['floor', 'wall', 'table-top', 'sofa-body', 'fridge-casing', 'glazing']));
    expect(projectFittingCommand(state, 'service-papers', 'papers')).toBeNull();
    expect(projectFittingCommand(state, 'repair-cover', 'cover-tab')).toBeNull();
    expect(projectFittingCommand(state, 'service-tag', 'tag')).toBeNull();
    expect(stepApartment(state, { type: 'activate-fitting', object: 'repair-cover', part: 'cover-tab' }).state).toBe(state);
    const projected = apartmentView(state);
    expect(projected.sceneBindings.map((binding) => binding.object)).not.toContain('service-papers');
    expect(projected.sceneBindings.map((binding) => binding.testId)).not.toContain('ap-hit-cover-tab');
    expect(projected.sceneBindings.some((binding) => ['floor', 'wall', 'table-top', 'sofa-body'].includes(binding.object))).toBe(false);
    expect(apartmentView(stepApartment(state, { type: 'open-objects' }).state).sceneBindings).toEqual([]);
  });

  it('applies a fitting tap in the reducer and keeps a first cross-station activation selection-only', () => {
    const state = initialApartmentState();
    const selected = stepApartment(state, { type: 'activate-fitting', object: 'cushion', part: 'cushion' });
    expect(selected.state.station).toBe('entry-sofa');
    expect(selected.state.snapshot.cushionUp).toBe(false);
    const operated = stepApartment(selected.state, { type: 'activate-fitting', object: 'cushion', part: 'cushion' });
    expect(operated.state.snapshot.cushionUp).toBe(true);
    expect(operated.state.snapshot.found).toContain('repair-patch');
  });
});
