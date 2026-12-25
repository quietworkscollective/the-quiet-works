import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import rigJson from '../rig.json';
import { DESKTOP_PICTURES, PHONE_PICTURES, picturesFor } from './pictures.ts';
import type { AtriumRig, Vec3 } from './rig-types.ts';

const rig = rigJson as unknown as AtriumRig;
const headingOf = (from: Vec3, to: Vec3) => Math.atan2(to[0] - from[0], -(to[2] - from[2])) * 180 / Math.PI;

describe('Great Atrium station pictures', () => {
  for (const [mode, pictures] of [['desktop', DESKTOP_PICTURES], ['phone', PHONE_PICTURES]] as const) {
    it(`stands every ${mode} station inside a picture taken from its own camera`, () => {
      for (const station of ['inspectionTable', 'lowArm', 'repairAnchor', 'bench'] as const) {
        const camera = rig.cameras[station][mode];
        const matches = pictures.filter((picture) => picture.position.every((value, axis) => Math.abs(value - camera.position[axis]!) < 1e-6));
        expect(matches, station).toHaveLength(1);
        const turn = headingOf(camera.position, camera.target) - matches[0]!.heading;
        expect(Math.abs(((turn + 540) % 360) - 180), `${station} heading`).toBeLessThan(0.01);
      }
    });

    it(`gives every other ${mode} picture a close view's camera`, () => {
      const cameras = [...Object.values(rig.cameras).map((pair) => pair[mode].position), ...rig.closeUps.map((view) => view.position)];
      for (const picture of pictures) expect(cameras.some((position) => position.every((value, axis) => Math.abs(value - picture.position[axis]!) < 1e-6)), picture.url).toBe(true);
    });
  }

  it('names only pictures that exist', () => {
    for (const { url } of [...DESKTOP_PICTURES, ...PHONE_PICTURES]) {
      const name = url.split('/').at(-1)!.split('?')[0]!;
      expect(existsSync(new URL(`../assets/${name}`, import.meta.url)), name).toBe(true);
    }
  });

  it('gives the lighting workbench the live hall and every visit its own device', () => {
    for (const phone of [true, false]) {
      expect(picturesFor(phone, true, '?quality=high&bake=off')).toEqual([]);
      expect(picturesFor(phone, false, '?bake=off')).toBe(phone ? PHONE_PICTURES : DESKTOP_PICTURES);
      expect(picturesFor(phone, true, '')).toBe(phone ? PHONE_PICTURES : DESKTOP_PICTURES);
    }
  });
});
