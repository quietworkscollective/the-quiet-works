import { describe, expect, it } from 'vitest';
import { PointLight, SpotLight } from 'three';
import rigJson from '../rig.json';
import { ATRIUM_AMBIENCE, ATRIUM_LOOK, createAtriumLight } from './lighting.ts';
import type { AtriumRig } from './rig-types.ts';

const rig = rigJson as unknown as AtriumRig;

describe('Great Atrium lighting', () => {
  it('lights the hall from fixtures alone: no hemisphere or ambient fill', () => {
    expect(rig.runtimeLights.length).toBeLessThanOrEqual(7);
    for (const spec of rig.runtimeLights) {
      expect(['PointLight', 'SpotLight'], spec.name).toContain(spec.type);
      const light = createAtriumLight(spec);
      expect(light instanceof PointLight || light instanceof SpotLight, spec.name).toBe(true);
      // Every lamp falls off with the square of distance and ends inside the hall.
      expect((light as PointLight).decay).toBe(2);
      expect((light as PointLight).distance).toBeGreaterThan(0);
      expect((light as PointLight).distance).toBeLessThanOrEqual(5);
    }
  });

  it('gives every spot a full penumbra, so no pool has a hard edge, and one lamp casts', () => {
    const spots = rig.runtimeLights.filter((spec) => spec.type === 'SpotLight');
    for (const spec of spots) expect(spec.penumbra, spec.name).toBe(1);
    expect(rig.runtimeLights.filter((spec) => spec.castShadow).map((spec) => spec.name)).toEqual(['GA_Light_Pencil']);
  });

  it('draws no cone, shaft, fog or dust in the air', () => {
    expect(ATRIUM_AMBIENCE).toEqual([]);
    expect(ATRIUM_LOOK.atmosphere.cones).toEqual({ specs: [], maxVisible: 0 });
    expect(ATRIUM_LOOK.atmosphere.heightFog.every((layer) => layer.density === 0)).toBe(true);
    expect(ATRIUM_LOOK.atmosphere.dust.count).toBe(0);
    expect(ATRIUM_LOOK.environment.intensity).toBeLessThanOrEqual(0.02);
  });
});
