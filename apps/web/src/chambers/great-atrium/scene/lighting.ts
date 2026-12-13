import { Color, PointLight, SpotLight, type Light } from 'three';
import { ATMOSPHERES, EXCHANGE_LOOK, type AtmosphereLamp, type LookProfile } from '../../../look/index.ts';
import type { AtriumRig } from './rig-types.ts';

/**
 * The hall's fixed lights, each at a fixture the model shows (the rig's `runtimeLights`). The hall
 * is a dark atrium at night with one believable pool: the pendant over the inspection table, a soft
 * round spot with a full penumbra that reaches the table and little of the floor. The three other
 * stations and the door each have one small practical of short range, and the two windows a faint
 * cool glow with no cast pattern. There is no hemisphere or ambient fill, and no lamp draws a cone
 * in the air. All are static, so they stay inside the bake's static hash.
 */
export type AtriumLightSpec = AtriumRig['runtimeLights'][number];

/** The pendant alone casts: the table shades its own frame and the floor under it. */
const SHADOW_MAP = 1024;

export function createAtriumLight(spec: AtriumLightSpec): Light {
  const colour = new Color().setRGB(...spec.colour);
  if (spec.type === 'PointLight') {
    const light = new PointLight(colour, spec.intensity, spec.distance, spec.decay ?? 2);
    light.name = spec.name;
    light.position.set(...spec.position);
    return light;
  }
  const light = new SpotLight(colour, spec.intensity, spec.distance, ((spec.angleDegrees ?? 45) * Math.PI) / 180, spec.penumbra ?? 1, spec.decay ?? 2);
  light.name = spec.name;
  light.position.set(...spec.position);
  if (spec.target) light.target.position.set(...spec.target);
  if (spec.castShadow) {
    light.castShadow = true;
    light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    light.shadow.camera.near = 0.3;
    light.shadow.camera.far = 9;
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.02;
    light.shadow.radius = 4;
  }
  return light;
}

const base = ATMOSPHERES.exchange;

/**
 * The shared finishing stack with the hall's own numbers. The dark stays dark: almost no
 * environment, a light grade that does not lift the shadows, and no visible air. No lamp carries a
 * drawn cone, so the stack adds no shaft and no patch of its own to the walls or the floor.
 */
export const ATRIUM_LOOK: LookProfile = {
  ...EXCHANGE_LOOK,
  ao: { ...EXCHANGE_LOOK.ao, radius: 0.3, intensity: 0.38 },
  bloom: { ...EXCHANGE_LOOK.bloom, strength: 0.14, threshold: 1.2 },
  lut: { intensity: 0.1, mobileIntensity: 0.1 },
  vignette: { ...EXCHANGE_LOOK.vignette, amount: 0.06 },
  grain: { amount: 0.02 },
  exposure: 1,
  environment: { ...EXCHANGE_LOOK.environment, intensity: 0.012 },
  atmosphere: {
    ...base,
    heightFog: base.heightFog.map((layer) => ({ ...layer, density: 0 })),
    farGlow: { ...base.farGlow, strength: 0 },
    cones: { specs: [], maxVisible: 0 },
    haze: { ...base.haze, amplitude: 0 },
    dust: { ...base.dust, count: 0 },
  },
};

/** No lamp draws a cone in the air: the pool on the table is the pendant's only mark. */
export const ATRIUM_AMBIENCE: readonly AtmosphereLamp[] = [];
