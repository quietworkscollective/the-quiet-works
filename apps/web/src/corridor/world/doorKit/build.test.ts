import { CHAMBERS } from '@tqw/engine';
import { describe, expect, it } from 'vitest';
import { CHAMBER_MODULES } from '../../../chambers/registry.ts';
import type { DoorSpec } from '../../doorKit.ts';
import { BLANK_DOORS, REPEAT_DOOR_SPECS } from '../../layout.ts';
import { PlaqueLayout } from '../artLayout.ts';
import { BUCKET_KEYS, type Buckets } from '../buckets.ts';
import { linear } from '../colour.ts';
import { buildDoor } from './build.ts';
import { createCtx } from './ctx.ts';
import { buildTransom } from './families.ts';
import { LEAF_GAP, planDoor } from './plan.ts';

const specs = CHAMBERS.map((c) => ({ id: c.id, spec: CHAMBER_MODULES[c.id].door }));
const plaques = new PlaqueLayout(specs.flatMap((s) => (s.spec.plaque ? [s.spec.plaque] : [])));
const build = (spec: DoorSpec, animated = false, lod: 'near' | 'far' = 'near') => buildDoor(spec, { lod, plaques, animated, seed: 1 });
const tris = (b: Buckets, key: (typeof BUCKET_KEYS)[number]): number => b[key].triangleCount;
const total = (b: Buckets): number => BUCKET_KEYS.reduce((n, k) => n + b[k].triangleCount, 0);
const withoutClosure = (spec: DoorSpec): DoorSpec => {
  const { closure: _closure, ...rest } = spec;
  return rest;
};

describe('door geometry', () => {
  it('the Atrium chain rests on one leaf without a padlock across the opening', () => {
    const atrium = specs.find((s) => s.id === 'great-atrium')!.spec;
    expect(atrium.closure).toBe('chain');
    const chained = build(atrium);
    const bare = build(withoutClosure(atrium));
    expect(tris(chained.flat, 'iron')).toBeGreaterThan(tris(bare.flat, 'iron') + 200);
    expect(chained.plan.parts.find((part) => part.kind === 'closure-chain')?.leaf).toBe(0);
    expect(chained.plan.parts.some((part) => part.kind === 'closure-padlock')).toBe(false);
  });

  it('a bolt, a seal and a padlock each add geometry on their own', () => {
    // The closure on its own: the character's locks (which name a bolt of their own) are set aside.
    const { character: _character, ...base } = specs.find((s) => s.id === 'apartment')!.spec;
    const none = total(build(withoutClosure({ ...base, fittings: [] })).flat);
    for (const closure of ['bolt', 'seal', 'padlock'] as const) {
      expect(total(build({ ...base, fittings: [], closure }).flat), closure).toBeGreaterThan(none);
    }
  });

  it('a blank door has no plaque mesh; a door with a plaque has one', () => {
    for (const door of BLANK_DOORS) expect(tris(build(door.spec).flat, 'plaque'), door.key).toBe(0);
    const office = specs.find((s) => s.id === 'certification-office')!.spec;
    expect(tris(build(office).flat, 'plaque')).toBeGreaterThan(0);
    // The Apartment has no plaque in its spec, so none is built, but it has its brass numeral.
    const apartment = specs.find((s) => s.id === 'apartment')!.spec;
    expect(tris(build(apartment).flat, 'plaque')).toBe(0);
    expect(tris(build(apartment).flat, 'numeral')).toBeGreaterThan(0);
  });

  it('a blank door carries no departmental fittings in geometry: no numeral, doormat, glow or lit lamp glass', () => {
    for (const door of BLANK_DOORS) {
      const flat = build(door.spec).flat;
      expect(tris(flat, 'numeral')).toBe(0);
      expect(tris(flat, 'rubber')).toBe(0);
      expect(tris(flat, 'glow')).toBe(0);
    }
  });

  it('the leaf is the size the spec says, less its hanging clearances', () => {
    for (const { id, spec } of specs) {
      // Closures and fittings that overhang the leaf edge (a seal strip) are not leaf members.
      const members = build(withoutClosure({ ...spec, fittings: [] }), true);
      const plan = planDoor(spec);
      members.leaves.forEach((leaf, i) => {
        const { min, max } = (() => {
          let lo = [Infinity, Infinity];
          let hi = [-Infinity, -Infinity];
          for (const key of BUCKET_KEYS) {
            if (key === 'glow') continue;
            const b = leaf.body[key];
            if (b.triangleCount === 0) continue;
            const bounds = b.bounds();
            lo = [Math.min(lo[0]!, bounds.min[0]), Math.min(lo[1]!, bounds.min[1])];
            hi = [Math.max(hi[0]!, bounds.max[0]), Math.max(hi[1]!, bounds.max[1])];
          }
          return { min: lo, max: hi };
        })();
        expect(max[0]! - min[0]!, `${id} leaf ${i} width`).toBeCloseTo(plan.leaves[i]!.width, 3);
        expect(max[1]! - min[1]!, `${id} leaf ${i} height`).toBeCloseTo(plan.leaves[i]!.height, 3);
        expect(min[1]! , `${id} leaf ${i} bottom`).toBeCloseTo(LEAF_GAP.bottom, 3);
      });
    }
  });

  it('the Office leaf has a hatch of 280 x 160 mm and the Apartment door does not', () => {
    const office = specs.find((s) => s.id === 'certification-office')!.spec;
    const withHatch = build(office, true).leaves[0]!.body;
    const { hatch: _hatch, ...noHatch } = office;
    const without = build(noHatch, true).leaves[0]!.body;
    expect(total(withHatch)).toBeGreaterThan(total(without));
    expect(office.hatch).toMatchObject({ width: 0.28, height: 0.16 });
  });

  it('builds the Apartment transom as an opaque secondary-colour pane with no leaf glazing', () => {
    const apartment = specs.find((s) => s.id === 'apartment')!.spec;
    const built = build(apartment, true);
    expect(apartment.material.glazing).toBe('none');
    expect(built.flat.glass.triangleCount).toBe(0);
    expect(built.flat.wired.triangleCount + built.flat.frosted.triangleCount + built.flat.reeded.triangleCount).toBe(0);

    const secondary = linear(apartment.material.secondary!);
    const paint = built.flat.paint;
    const hasOpaqueTransomVertex = paint.pos.some((_, index) => {
      if (index % 3 !== 1 || (paint.pos[index] ?? 0) <= apartment.height + 0.05) return false;
      const vertex = Math.floor(index / 3) * 3;
      return secondary.every((channel, offset) => Math.abs((paint.col[vertex + offset] ?? 0) - channel) < 1e-6);
    });
    expect(hasOpaqueTransomVertex).toBe(true);
  });

  it('builds only the Codex narrow smoked pane and retains the diagonal repeat brace', () => {
    const codex = specs.find((entry) => entry.id === 'codex-room')!.spec;
    const built = build(codex, true);
    const glass = built.leaves[0]!.body.smoked;
    expect(glass.triangleCount).toBeGreaterThan(0);
    expect(glass.bounds().max[0] - glass.bounds().min[0]).toBeCloseTo(0.09, 5);
    expect(glass.bounds().max[1] - glass.bounds().min[1]).toBeCloseTo(0.43, 5);
    expect(built.leaves[0]!.body.glass.triangleCount).toBe(0);
    const bracedCtx = createCtx(planDoor(codex), 'near', plaques, 1);
    const unbracedCtx = createCtx(planDoor(codex), 'near', plaques, 1);
    unbracedCtx.spec = { ...unbracedCtx.spec };
    delete unbracedCtx.spec.transomBracing;
    buildTransom(bracedCtx);
    buildTransom(unbracedCtx);
    expect(bracedCtx.fixed.oak.triangleCount).toBeGreaterThan(unbracedCtx.fixed.oak.triangleCount);

    const repeat = REPEAT_DOOR_SPECS['repeat-braced'];
    expect(repeat.character?.motif).toBe('diagonal-bracing');
    const braced = build(repeat);
    const unbraced = { ...repeat, character: { ...repeat.character!, motif: 'round-aperture' as const } };
    const plain = build(unbraced);
    expect(total(braced.flat)).toBeGreaterThan(total(plain.flat));
  });

  it('animated doors split into a leaf per hinge, each with its own handle pivot at 1.0 m', () => {
    for (const { spec } of specs) {
      const built = build(spec, true);
      expect(built.leaves).toHaveLength(spec.family === 'ceremonial-double' ? 2 : 1);
      for (const leaf of built.leaves) {
        if (!leaf.handle) continue;
        expect(leaf.handle.pivot[1]).toBe(1.0);
        // The pivot is on the leaf's face, and the handle's own geometry is built about it.
        const bounds = leaf.handle.geo.brass.triangleCount > 0 ? leaf.handle.geo.brass.bounds() : leaf.handle.geo.iron.bounds();
        expect(Math.abs((bounds.min[1] + bounds.max[1]) / 2)).toBeLessThan(0.15);
      }
    }
  });

  it('far doors are built with less geometry than near ones', () => {
    const spec = BLANK_DOORS[0]!.spec;
    expect(total(build(spec, false, 'far').flat)).toBeLessThan(total(build(spec, false, 'near').flat));
  });

  it('every door is under a sensible triangle budget', () => {
    for (const { spec } of specs) expect(total(build(spec, true).flat)).toBeLessThan(14000);
    for (const door of BLANK_DOORS) expect(total(build(door.spec).flat)).toBeLessThan(9000);
  });
});
