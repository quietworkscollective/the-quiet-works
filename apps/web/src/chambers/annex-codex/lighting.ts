import { ATMOSPHERES, EXCHANGE_LOOK, type AtmosphereLamp, type LookProfile } from '../../look/index.ts';
import { fromAuthored, STAGE_DATA } from './stage.ts';

const point = (values: readonly number[]) => fromAuthored(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0);
const tins = STAGE_DATA.tins;
const drawer = STAGE_DATA.drawer;
const room = STAGE_DATA.room;
const DEGREES = Math.PI / 180;

/**
 * The room's fixed lights, each at a fixture the model shows. The room is pitch black but for one
 * believable pool: the articulated task lamp hangs half a metre over the bed and throws a soft
 * round pool across the bench and the instrument, from the visitor's left so the arms cast
 * displaced shadows. Two small opal bulbs inside the hood show the tins, and a screened lamp over
 * the open drawer catches the record; a second, fainter one under the nosing keeps the maker's
 * plate legible. The side window is a faint cool breath on the rear wall and a fainter one on the
 * plan chest beneath it: soft-edged glows with no cast pattern, so no hard shape of light appears
 * anywhere. A pilot jewel on the right wall's switch box picks out the cupboard and the shelf
 * beside it. The lamps are a warm white, not amber, so lit oak and iron keep their own colour.
 * There is no hemisphere or ambient fill. All are static, so they stay inside the bake's static hash.
 */
export const OUTLINE_LIGHTING = {
  task: {
    kelvin: 4300, intensity: 18, angle: 46 * DEGREES, penumbra: 1, distance: 2.4, shadow: true,
    position: point(STAGE_DATA.lamp.at), target: point(STAGE_DATA.lamp.aim), shadowMap: 1024,
  },
  window: {
    kelvin: 4800, intensity: 28, angle: 22 * DEGREES, penumbra: 1, distance: 0, shadow: false,
    position: point(STAGE_DATA.window.sun), target: point(STAGE_DATA.window.aim), shadowMap: 512,
  },
  points: [
    { id: 'hood-bulb-a', kelvin: 4000, intensity: 0.85, distance: 1, position: fromAuthored(tins.a, tins.depth - 0.19, tins.base + 0.4) },
    { id: 'hood-bulb-b', kelvin: 4000, intensity: 0.85, distance: 1, position: fromAuthored(tins.b, tins.depth - 0.19, tins.base + 0.4) },
    { id: 'window-glow', kelvin: 5600, intensity: 1.2, distance: 3.2, position: fromAuthored(room.halfWidth - 0.6, 4.8, 2.35) },
    { id: 'pilot', kelvin: 5200, intensity: 0.22, distance: 1.8, position: fromAuthored(-(room.halfWidth - 0.3), 2.55, 1.455) },
    { id: 'apron-lamp', kelvin: 3600, intensity: 0.09, distance: 0.55, position: fromAuthored(0.28, STAGE_DATA.bench.front - 0.22, 0.93) },
    { id: 'drawer-lamp', kelvin: 3600, intensity: 0.3, distance: 0.9, position: fromAuthored(drawer.x, drawer.front - 0.4, 0.93) },
  ],
} as const;

/**
 * The static set takes its bounced light from the bake. A moving fitting cannot (its shadow would
 * stay behind when it left), so it takes this one even share of the same bounce instead: the
 * irradiance the bake leaves around the bench, as a colour and a strength.
 */
export const OUTLINE_LIVE_BOUNCE = { colour: '#FFE2C4', intensity: 0.05 } as const;

export const OUTLINE_LIGHT_COUNT = 2 + OUTLINE_LIGHTING.points.length;

const base = ATMOSPHERES.exchange;

/**
 * The shared finishing stack with the room's own numbers. The dark stays dark: almost no
 * environment, a light grade that does not lift the shadows, and no visible air. No lamp carries a
 * drawn cone, so the stack adds no shaft and no patch of its own to the walls.
 */
export const OUTLINE_ROOM_LOOK: LookProfile = {
  ...EXCHANGE_LOOK,
  ao: { ...EXCHANGE_LOOK.ao, radius: 0.2, intensity: 0.38 },
  bloom: { ...EXCHANGE_LOOK.bloom, strength: 0.14, threshold: 1.2 },
  lut: { intensity: 0.1, mobileIntensity: 0.1 },
  vignette: { ...EXCHANGE_LOOK.vignette, amount: 0.06 },
  grain: { amount: 0.02 },
  exposure: 1,
  environment: { ...EXCHANGE_LOOK.environment, intensity: 0.012 },
  atmosphere: {
    ...base,
    ceilingY: STAGE_DATA.room.height,
    heightFog: base.heightFog.map((layer) => ({ ...layer, density: 0 })),
    farGlow: { ...base.farGlow, strength: 0 },
    cones: { specs: [], maxVisible: 0 },
    haze: { ...base.haze, amplitude: 0 },
    dust: { ...base.dust, count: 0 },
  },
};

/** No lamp draws a cone in the air: the pool on the bench is the lamp's only mark. */
export const OUTLINE_AMBIENCE: readonly AtmosphereLamp[] = [];
