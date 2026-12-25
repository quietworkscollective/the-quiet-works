import { CHAMBERS } from '@tqw/engine';
import { describe, expect, it } from 'vitest';
import { CHAMBER_MODULES } from '../../chambers/registry.ts';
import { ANNEX, bayCentreZ, BLANK_DOORS, CHAMBER_SLOTS, CORRIDOR, LOBBY, REPEAT_DOOR_KEYS, REPEAT_DOOR_SPECS, WALK_LIMITS, blankDoorAt } from '../layout.ts';
import { ART, PLAQUE_ATLAS, PlaqueLayout, uvRect } from './artLayout.ts';
import { BANKER_LAMP_SOURCE, LOBBY_MID_Z, TROPHY_ZONE } from './architecture/lobbyPlan.ts';
import { BOARD_DEPTH, CLIPPINGS, CLIPPING_SIZE, FREE_EDGE_STANDOFF, SLEEVE, boardToWorld } from './board.ts';
import { createCorridorAnimation } from '../animation.ts';
import { CLIPPING_ATLAS, clippingCell, clippingDatelineLines } from './textures/clippings.ts';
import { BUCKET_KEYS, triangleTotal } from './buckets.ts';
import { buildWorld } from './build.ts';
import { CORRIDOR_LOOK } from '../../look/profiles.ts';
import { buildSconce, SCONCE_FAR_Z, sconceGroups, sconceMounts } from './fixtures.ts';
import { LOBBY_SCONCES, MAX_LAMPS } from './lighting.ts';
import { PROPS } from '../props.ts';
import { FRAME, gapOf, placements } from './openings.ts';
import { CORRIDOR_END_BAYS, CORRIDOR_END_Z } from './extent.ts';
import { CORRIDOR_START_Z } from './architecture/corridor.ts';
import { ENTRANCE_DOORS } from './doorKit/lobbyDoors.ts';
import { DECOR_DRAW_CALLS, DECOR_TRIANGLES } from './decor/budget.ts';
import { DECOR_LAYOUT } from './decor/layout.ts';
import decorManifest from './decor/lod/manifest.json';
import { buildInterior, interiorStyleFor } from './doorKit/interior.ts';

const world = buildWorld();

describe('placements', () => {
  const places = placements();

  it('puts the chamber doors in corridor order, on the sides the registry names', () => {
    const chamber = places.filter((p) => p.chamber !== null).sort((a, b) => b.z - a.z);
    expect(chamber.map((p) => p.chamber)).toEqual(CHAMBERS.map((c) => c.id));
    for (const p of chamber) {
      expect(p.side).toBe(CHAMBERS.find((c) => c.id === p.chamber)!.side);
      expect(p.spec).toBe(CHAMBER_MODULES[p.chamber!].door);
    }
    expect(chamber.map((p) => p.z)).toEqual(CHAMBER_SLOTS.map((s) => s.z));
  });

  it('converts the former bay-four right blank into the only Codex opening and preserves the far repeat contract', () => {
    expect(CHAMBER_SLOTS.filter((slot) => slot.chamber)).toHaveLength(7);
    expect(BLANK_DOORS).toHaveLength(8);
    expect(CHAMBER_SLOTS.find((slot) => slot.chamber === 'codex-room')).toEqual({
      key: 'codex-room', chamber: 'codex-room', side: 'right', z: bayCentreZ(4),
    });
    const converted = places.filter((place) => place.side === 'right' && place.z === bayCentreZ(4));
    expect(converted).toHaveLength(1);
    expect(converted[0]).toMatchObject({ key: 'codex-room', chamber: 'codex-room', far: false });
    expect(blankDoorAt(4, 'right')).toBeNull();
    const motion = createCorridorAnimation(CHAMBERS.map((chamber) => chamber.id));
    expect(Object.keys(motion)).toHaveLength(7);
    expect(motion).toHaveProperty('codex-room', {
      open: 0, handle: 0, rattle: 0, attention: 0,
    });
    expect(REPEAT_DOOR_KEYS).toEqual([
      'blank-0L', 'blank-2R', 'blank-3R', 'blank-0R', 'blank-5L', 'blank-1L', 'blank-7L', 'blank-7R', 'repeat-braced',
    ]);
    const farKey = (bay: number, side: 'left' | 'right'): string | null => {
      const placement = places.find((place) => place.side === side && Math.abs(place.z - bayCentreZ(bay)) < 1e-6);
      if (!placement) return null;
      if (!placement.far) return placement.key;
      return REPEAT_DOOR_KEYS.find((key) => REPEAT_DOOR_SPECS[key] === placement.spec) ?? null;
    };
    expect(Array.from({ length: 6 }, (_, index) => {
      const bay = index + 7;
      return [farKey(bay, 'left'), farKey(bay, 'right')];
    })).toEqual([
      ['blank-7L', 'blank-7R'],
      ['blank-5L', 'blank-3R'],
      [null, 'blank-7R'],
      ['blank-1L', 'blank-0R'],
      ['blank-2R', null],
      ['blank-7L', 'blank-5L'],
    ]);
  });

  it('places both Annex room doors opposite each other in bay six beneath the shared sign', () => {
    const annexDoors = places.filter((p) => p.chamber === 'exchange' || p.chamber === 'outline-room');
    expect(annexDoors.map((p) => p.chamber)).toEqual(['exchange', 'outline-room']);
    expect(annexDoors.map((p) => p.side)).toEqual(['right', 'left']);
    expect(annexDoors.map((p) => p.z)).toEqual([bayCentreZ(ANNEX.bay), bayCentreZ(ANNEX.bay)]);
  });

  it('keeps every opening and its architrave clear of the next, on both sides, all the way to the fog', () => {
    for (const side of ['left', 'right'] as const) {
      const spans = places
        .filter((p) => p.side === side)
        .map((p) => [p.z - gapOf(p.spec).width / 2, p.z + gapOf(p.spec).width / 2] as const)
        .sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < spans.length; i += 1) expect(spans[i]![0], `${side} openings ${i - 1}/${i}`).toBeGreaterThan(spans[i - 1]![1] + 0.1);
      expect(spans[0]![0]).toBeGreaterThan(CORRIDOR_END_Z);
      expect(spans[spans.length - 1]![1]).toBeLessThan(CORRIDOR.innerDoorZ - 0.5);
    }
  });

  it('carries the corridor wall behind the architrave on surround insertions', () => {
    for (const p of places.filter((place) => place.spec.surround)) {
      const hole = p.spec.surround!.width;
      expect(gapOf(p.spec).width, p.key).toBeLessThan(hole);
      expect(hole - gapOf(p.spec).width, p.key).toBeCloseTo(0.04, 5);
    }
  });

  it('dresses complete far bays through the corridor end and marks them far', () => {
    const far = places.filter((p) => p.far);
    expect(far.length).toBeGreaterThan(6);
    expect(Math.min(...far.map((p) => p.z))).toBeLessThan(CORRIDOR_END_Z + 3);
    expect(Math.max(...far.map((p) => p.z))).toBeGreaterThan(CORRIDOR_END_Z);
    expect(CORRIDOR_END_BAYS).toBe(13);
    for (const p of far) expect(p.chamber).toBeNull();
    // Each reveal is 0.22 m deep; the architrave is 0.1 m wide.
    expect(FRAME.reveal).toBe(0.22);
  });
});

describe('the built world', () => {
  it('stays inside the 213k triangle and 125 draw-call budgets', () => {
    // Doors are counted whole even where a part also merged, so this is an upper bound. The
    // triangle total includes the dressing and the props lane's full allowance.
    const doors = world.chamberDoors.reduce(
      (n, d) => n + triangleTotal(d.build.flat) + triangleTotal(d.build.fixed) + d.build.leaves.reduce((m, leaf) => m + triangleTotal(leaf.body), 0),
      0,
    );
    const lantern = (detail: 'near' | 'far'): number => {
      const sconce = buildSconce(detail);
      return sconce.brass.triangleCount + sconce.glass.triangleCount;
    };
    const groups = sconceGroups();
    const instanced = groups.near.length * lantern('near') + groups.far.length * lantern('far');
    // The restored entrance doors and complete lobby partitions add a small amount of static joinery.
    expect(world.triangles + doors + instanced + DECOR_TRIANGLES + 25_000).toBeLessThanOrEqual(213_000);
    const drawn = BUCKET_KEYS.filter((k) => world.buckets[k].triangleCount > 0).length;
    const mergedInteriorCalls = world.chamberDoors.reduce((calls, door) => {
      if (!door.placement.spec.spill || !door.placement.chamber) return calls;
      const proxy = buildInterior(door.placement.spec, interiorStyleFor(door.placement.chamber));
      return calls + BUCKET_KEYS.filter((key) => proxy[key].triangleCount > 0).length;
    }, 0);
    const sharedInteriorCalls = [world.interiorStatic, world.interiorDynamic].reduce(
      (calls, proxies) => calls + BUCKET_KEYS.filter((key) => proxies[key].triangleCount > 0).length,
      0,
    );
    const desktopFinishCalls = 7 + 2 + 1 + 2 * CORRIDOR_LOOK.bloom.levels;
    // Interior proxies share material buckets within their existing static/dynamic bake groups.
    // The converted door's separate smoked-glass material adds one bucket draw.
    expect(drawn + 6 + world.chamberDoors.length * 8 - mergedInteriorCalls + sharedInteriorCalls + 1 + 4 + DECOR_DRAW_CALLS + desktopFinishCalls).toBeLessThanOrEqual(125);
  });

  it('only the sconces the visitor can never approach get the light-weight lantern', () => {
    const { near, far } = sconceGroups();
    // Every sconce is in exactly one group.
    expect(near.length + far.length).toBe(sconceMounts().length);
    expect(far.length).toBeGreaterThan(3);
    // Nothing the visitor can walk up to, or see from within eight metres of the end of the walk, is thinned.
    for (const m of near) expect(m.position[2]).toBeGreaterThanOrEqual(SCONCE_FAR_Z);
    for (const m of far) expect(m.position[2]).toBeLessThan(WALK_LIMITS.minZ - 7.99);
    const full = buildSconce('near');
    const light = buildSconce('far');
    const weight = (b: typeof full): number => b.brass.triangleCount + b.glass.triangleCount;
    // The far lantern costs under half the near one, and keeps its glass shade and brass cap.
    expect(weight(light)).toBeLessThan(weight(full) / 2);
    expect(light.glass.triangleCount).toBeGreaterThan(0);
    expect(light.brass.triangleCount).toBeGreaterThan(0);
  });

  it('sets a 1.16 m glossier walked strip down the centre of the corridor floor', () => {
    const walk = world.buckets.terrazzoWalk;
    expect(walk.triangleCount).toBeGreaterThan(0);
    const bounds = walk.bounds();
    expect(bounds.min[0]).toBeCloseTo(-0.58, 5);
    expect(bounds.max[0]).toBeCloseTo(0.58, 5);
    expect(bounds.min[2]).toBeCloseTo(CORRIDOR_END_Z, 5);
    expect(bounds.max[2]).toBeCloseTo(CORRIDOR.innerDoorZ, 5);
  });

  it('carries the lobby terrazzo beneath the closed entrance leaves', () => {
    const floor = world.buckets.terrazzo.bounds();
    expect(floor.max[2]).toBeGreaterThan(LOBBY.startZ + 0.1);
    expect(floor.max[2]).toBeLessThan(LOBBY.startZ + 0.2);
  });

  it('runs both ceilings behind the walls and partition joins', () => {
    const plaster = world.buckets.plaster;
    let minLobbyX = Infinity;
    let maxLobbyX = -Infinity;
    let minLobbyZ = Infinity;
    let maxLobbyZ = -Infinity;
    for (let i = 0; i < plaster.pos.length; i += 3) {
      if (Math.abs(plaster.pos[i + 1]! - LOBBY.height) > 1e-4 || plaster.nor[i + 1]! > -0.9) continue;
      const x = plaster.pos[i]!;
      const z = plaster.pos[i + 2]!;
      minLobbyX = Math.min(minLobbyX, x);
      maxLobbyX = Math.max(maxLobbyX, x);
      minLobbyZ = Math.min(minLobbyZ, z);
      maxLobbyZ = Math.max(maxLobbyZ, z);
    }

    expect(minLobbyX).toBeLessThan(-LOBBY.width / 2 - 0.05);
    expect(maxLobbyX).toBeGreaterThan(LOBBY.width / 2 + 0.05);
    expect(minLobbyZ).toBeLessThan(CORRIDOR.innerDoorZ);
    expect(maxLobbyZ).toBeGreaterThan(LOBBY.startZ);
  });

  it('overlaps the inner partition plaster behind the dado cap on both faces', () => {
    const plaster = world.buckets.plaster;
    const lowestFaceY = (z: number, normalZ: number): number => {
      let lowest = Infinity;
      for (let i = 0; i < plaster.pos.length; i += 3) {
        if (Math.abs(plaster.pos[i + 2]! - z) > 1e-4 || plaster.nor[i + 2]! * normalZ < 0.9) continue;
        if (plaster.pos[i]! < -1.5) lowest = Math.min(lowest, plaster.pos[i + 1]!);
      }
      return lowest;
    };

    expect(lowestFaceY(CORRIDOR.innerDoorZ, 1)).toBeLessThan(CORRIDOR.dado);
    expect(lowestFaceY(CORRIDOR.innerDoorZ - 0.3, -1)).toBeLessThan(CORRIDOR.dado);
  });

  it('fills the inner partition between its faces at both door shoulders and above the head', () => {
    const plaster = world.buckets.plaster;
    let coreVertices = 0;
    for (let i = 0; i < plaster.pos.length; i += 3) {
      const x = plaster.pos[i]!;
      const y = plaster.pos[i + 1]!;
      const z = plaster.pos[i + 2]!;
      if (z > CORRIDOR_START_Z && z < CORRIDOR.innerDoorZ && Math.abs(x) > 1.3 && y < LOBBY.height) coreVertices += 1;
      if (z > CORRIDOR_START_Z && z < CORRIDOR.innerDoorZ && Math.abs(x) < 1.3 && y >= 3.1) coreVertices += 1;
    }
    expect(coreVertices).toBeGreaterThan(30);
  });

  it('closes the corridor at the same thirteen-bay line as its floor', () => {
    expect(world.buckets.terrazzoWalk.bounds().min[2]).toBeCloseTo(CORRIDOR_END_Z, 5);
    const cap = world.buckets.plaster;
    let facingCorridor = 0;
    for (let i = 0; i < cap.pos.length; i += 3) {
      if (Math.abs(cap.pos[i + 2]! - CORRIDOR_END_Z) < 1e-4 && cap.nor[i + 2]! > 0.9) facingCorridor += 1;
    }
    expect(facingCorridor).toBeGreaterThanOrEqual(4);
  });

  it('lights the real banker lamp on the hall table from a visible warm source', () => {
    const lamp = world.lamps.find((item) => item.id === 'lobby-banker-lamp');
    expect(lamp?.position).toEqual(BANKER_LAMP_SOURCE);
    expect(lamp?.position[1]).toBeGreaterThan(1);
    expect(lamp?.range).toBeLessThanOrEqual(3);
  });

  it('has no non-finite vertex data and unit normals', () => {
    // Plain loops, one assertion per bucket: an expect() per scalar was millions of calls.
    const nonFinite = (values: readonly number[]): number => {
      let n = 0;
      for (const v of values) if (!Number.isFinite(v)) n += 1;
      return n;
    };
    for (const key of BUCKET_KEYS) {
      const b = world.buckets[key];
      expect(nonFinite(b.pos), `${key} positions`).toBe(0);
      expect(nonFinite(b.uv), `${key} uvs`).toBe(0);
      for (let i = 0; i < b.nor.length; i += 3) {
        const l = Math.hypot(b.nor[i]!, b.nor[i + 1]!, b.nor[i + 2]!);
        if (Math.abs(l - 1) > 1e-3) throw new Error(`${key}: normal ${i / 3} has length ${l}`);
      }
      let highest = -1;
      for (const i of b.idx) if (i > highest) highest = i;
      expect(highest, `${key} indices`).toBeLessThan(b.vertexCount);
    }
  });

  it('keeps every vertex inside the lobby and corridor volume (or just beyond the walls, for door recesses)', () => {
    const { min, max } = (() => {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const key of BUCKET_KEYS) {
        if (world.buckets[key].triangleCount === 0) continue;
        const b = world.buckets[key].bounds();
        for (let k = 0; k < 3; k += 1) {
          lo[k] = Math.min(lo[k]!, b.min[k]!);
          hi[k] = Math.max(hi[k]!, b.max[k]!);
        }
      }
      return { min: lo, max: hi };
    })();
    // Behind the walls only the openings' reveals and the interior proxy (built separately) go.
    expect(min[0]!).toBeGreaterThan(-LOBBY.width / 2 - 0.4);
    expect(max[0]!).toBeLessThan(LOBBY.width / 2 + 0.4);
    expect(min[1]!).toBeGreaterThanOrEqual(-0.005);
    expect(max[1]!).toBeLessThanOrEqual(LOBBY.height + 0.05);
    expect(min[2]!).toBeGreaterThanOrEqual(CORRIDOR.farZ - 0.01);
    expect(max[2]!).toBeLessThanOrEqual(LOBBY.startZ + 0.4);
  });

  it('merges the closed entrance leaves into the lobby rear wall', () => {
    const oak = world.buckets.oak;
    let leafVertices = 0;
    for (let i = 0; i < oak.pos.length; i += 3) {
      const x = oak.pos[i]!;
      const y = oak.pos[i + 1]!;
      const z = oak.pos[i + 2]!;
      if (Math.abs(x) < ENTRANCE_DOORS.width / 2 && y > 0.3 && y < ENTRANCE_DOORS.height && z > LOBBY.startZ && z < LOBBY.startZ + 0.12) {
        leafVertices += 1;
      }
    }
    expect(leafVertices).toBeGreaterThan(100);
  });

  it('finishes the full lobby-width corridor face of the inner partition with oak wainscot', () => {
    const oak = world.buckets.oak;
    let corridorFacingOak = 0;
    let leftShoulderOak = 0;
    let rightShoulderOak = 0;
    for (let i = 0; i < oak.pos.length; i += 3) {
      const x = oak.pos[i]!;
      const y = oak.pos[i + 1]!;
      const z = oak.pos[i + 2]!;
      const corridorFace = x > -LOBBY.width / 2 && x < LOBBY.width / 2 && y < 1.2 && Math.abs(z - CORRIDOR_START_Z) < 0.055 && oak.nor[i + 2]! < -0.9;
      if (corridorFace) {
        corridorFacingOak += 1;
        if (x < -CORRIDOR.width / 2 - 0.05) leftShoulderOak += 1;
        if (x > CORRIDOR.width / 2 + 0.05) rightShoulderOak += 1;
      }
    }
    expect(corridorFacingOak).toBeGreaterThan(20);
    expect(leftShoulderOak).toBeGreaterThan(10);
    expect(rightShoulderOak).toBeGreaterThan(10);
  });

  it('finishes both splayed side returns between the corridor and lobby walls', () => {
    const oak = world.buckets.oak;
    const corridorHalf = CORRIDOR.width / 2;
    const corridorSideNearZ = CORRIDOR_START_Z + 0.12;
    const dx = LOBBY.width / 2 - corridorHalf;
    const dz = CORRIDOR.innerDoorZ - corridorSideNearZ;
    const length = Math.hypot(dx, dz);
    const nx = dz / length;
    const nz = dx / length;
    let leftReturn = 0;
    let rightReturn = 0;
    for (let i = 0; i < oak.pos.length; i += 3) {
      const x = oak.pos[i]!;
      const y = oak.pos[i + 1]!;
      const z = oak.pos[i + 2]!;
      if (y >= 0.17 && y < 1.2) {
        if (Math.abs(nx * (x + LOBBY.width / 2) + nz * (z - CORRIDOR.innerDoorZ)) < 0.002) leftReturn += 1;
        if (Math.abs(-nx * (x - corridorHalf) + nz * (z - corridorSideNearZ)) < 0.002) rightReturn += 1;
      }
    }
    expect(leftReturn).toBeGreaterThan(10);
    expect(rightReturn).toBeGreaterThan(10);
  });

  it('uses at most MAX_LAMPS static lamps and none further than the fog can show', () => {
    expect(world.lamps.length).toBeLessThanOrEqual(MAX_LAMPS);
    for (const l of world.lamps) expect(l.position[2]).toBeGreaterThan(-62);
  });

  it('washes every door whose character names a lamp, at the colour and strength the data gives, and no other door', () => {
    const lamps = world.lamps.filter((l) => l.kind === 'door-lamp');
    const named = world.places.filter((p) => p.spec.character?.lamp && !p.far).map((p) => p.key);
    expect(lamps.map((l) => l.id).sort()).toEqual(named.map((k) => `door-lamp-${k}`).sort());
    // Every authored chamber door has its named lamp; both Annex doors are included.
    expect(named).toEqual(expect.arrayContaining([
      'certification-office', 'apartment', 'tomorrow-engine', 'codex-room', 'great-atrium', 'exchange', 'outline-room',
    ]));
    // Warmer data is redder: 2800 K carries a higher red-to-blue ratio than 3400 K.
    const ratio = (id: string): number => {
      const l = lamps.find((x) => x.id === id);
      if (!l) throw new Error(`no lamp ${id}`);
      return l.colour[0] / l.colour[2];
    };
    expect(ratio('door-lamp-apartment')).toBeGreaterThan(ratio('door-lamp-tomorrow-engine'));
  });
});

describe('notice board layout', () => {
  it('has one clipping per chamber, each rotated within +-2 degrees', () => {
    expect(CLIPPINGS.map((c) => c.chamberIndex).sort()).toEqual(CHAMBERS.map((_, i) => i));
    for (const c of CLIPPINGS) expect(Math.abs(c.tiltDeg)).toBeLessThanOrEqual(2);
  });

  it('keeps clippings and the sleeve on the felt and off each other', () => {
    const halfW = (LOBBY.board.width - 2 * LOBBY.board.frame) / 2;
    const halfH = (LOBBY.board.height - 2 * LOBBY.board.frame) / 2;
    const boxes = [
      ...CLIPPINGS.map((c) => ({ u: c.u, v: c.v, w: CLIPPING_SIZE, h: CLIPPING_SIZE })),
      { u: SLEEVE.u, v: SLEEVE.v, w: SLEEVE.w, h: SLEEVE.h },
    ];
    for (const b of boxes) {
      expect(Math.abs(b.u) + b.w / 2).toBeLessThan(halfW);
      expect(Math.abs(b.v) + b.h / 2).toBeLessThan(halfH);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = Math.abs(a.u - b.u) < (a.w + b.w) / 2 && Math.abs(a.v - b.v) < (a.h + b.h) / 2;
        expect(overlap, `items ${i} and ${j} overlap`).toBe(false);
      }
    }
  });

  it('separates the rotated clipping corners from each other and the sleeve', () => {
    type Point = readonly [number, number];
    const corners = (item: { u: number; v: number; w: number; h: number; tiltDeg?: number }): Point[] => {
      const angle = ((item.tiltDeg ?? 0) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]): Point => [
        item.u + (sx! * item.w * cos - sy! * item.h * sin) / 2,
        item.v + (sx! * item.w * sin + sy! * item.h * cos) / 2,
      ]);
    };
    const separatesWithGap = (a: Point[], b: Point[], gap: number): boolean => {
      const axes = [a, b].flatMap((poly) => poly.map((point, index) => {
        const next = poly[(index + 1) % poly.length]!;
        const dx = next[0] - point[0];
        const dy = next[1] - point[1];
        const length = Math.hypot(dx, dy);
        return [-dy / length, dx / length] as Point;
      }));
      return axes.some(([x, y]) => {
        const av = a.map(([px, py]) => px * x + py * y);
        const bv = b.map(([px, py]) => px * x + py * y);
        const a0 = Math.min(...av);
        const a1 = Math.max(...av);
        const b0 = Math.min(...bv);
        const b1 = Math.max(...bv);
        return a1 + gap <= b0 || b1 + gap <= a0;
      });
    };
    const paper = CLIPPINGS.map((clipping) => corners({ u: clipping.u, v: clipping.v, w: CLIPPING_SIZE, h: CLIPPING_SIZE, tiltDeg: clipping.tiltDeg }));
    const sleeve = corners(SLEEVE);
    for (const polygon of paper) {
      for (const [u, v] of polygon) {
        expect(Math.abs(u)).toBeLessThan((LOBBY.board.width - 2 * LOBBY.board.frame) / 2);
        expect(Math.abs(v)).toBeLessThan((LOBBY.board.height - 2 * LOBBY.board.frame) / 2);
      }
      expect(separatesWithGap(polygon, sleeve, 0.01)).toBe(true);
    }
    for (let i = 0; i < paper.length; i += 1) {
      for (let j = i + 1; j < paper.length; j += 1) {
        expect(separatesWithGap(paper[i]!, paper[j]!, 0.01), `clippings ${i} and ${j}`).toBe(true);
      }
    }
  });

  it('keeps the seventh clipping inside its atlas cell and prints a one-part dateline without a number', () => {
    expect(CLIPPINGS).toHaveLength(7);
    expect(CLIPPING_ATLAS).toEqual({ width: 1024, height: 2048, cell: 512 });
    expect(clippingCell(6)).toEqual({ x: 0, y: 1536, w: 512, h: 512 });
    expect(clippingCell(6).y + clippingCell(6).h).toBe(CLIPPING_ATLAS.height);
    expect(clippingDatelineLines(CHAMBERS[3]!.clipping.dateline)).toEqual(['CERTIFICATION OFFICE']);
    expect(clippingDatelineLines(CHAMBERS[0]!.clipping.dateline)).toEqual(['NOTICE NO. 001', 'DEPARTMENT OF CERTIFICATION']);
  });

  it('is swivelled by the contract\'s 15 degrees toward the entrance, hinged 56 mm off the wall and standing off by its free edge', () => {
    const origin = boardToWorld(0, 0, 0);
    const out = boardToWorld(0, 0, 1);
    const normal = [out[0] - origin[0], out[2] - origin[2]];
    expect((Math.atan2(normal[1]!, normal[0]!) * 180) / Math.PI).toBeCloseTo(LOBBY.board.swivelDeg, 6);
    // Centred where the contract puts it, at the contract height.
    expect(origin[2]).toBeCloseTo(LOBBY.board.z, 6);
    expect(origin[1]).toBeCloseTo(LOBBY.board.y, 6);
    // The hinged edge (toward the entrance, +z) is just proud of the 50 mm dado cap; the free edge stands off by width x sin(swivel).
    const hinge = boardToWorld(-LOBBY.board.width / 2, 0, 0);
    const free = boardToWorld(LOBBY.board.width / 2, 0, 0);
    expect(hinge[0] - -LOBBY.width / 2).toBeGreaterThan(0.05);
    expect(hinge[2]).toBeGreaterThan(free[2]);
    expect(free[0] - hinge[0]).toBeCloseTo(LOBBY.board.width * Math.sin((LOBBY.board.swivelDeg * Math.PI) / 180), 6);
    // The plank closing the free edge reaches the wall.
    expect(free[0] - FREE_EDGE_STANDOFF * Math.cos((LOBBY.board.swivelDeg * Math.PI) / 180)).toBeLessThan(-LOBBY.width / 2 + 0.005);
    expect(BOARD_DEPTH.frontOfFrame - BOARD_DEPTH.back).toBeCloseTo(LOBBY.board.frame, 6);
    expect(BOARD_DEPTH.clipping).toBeGreaterThan(BOARD_DEPTH.felt);
    expect(BOARD_DEPTH.clipping).toBeLessThan(BOARD_DEPTH.frontOfFrame);
  });
});

describe('the lobby\'s anchors for the props lane', () => {
  it('keeps the right wall clear from the cabinet\'s anchor to the photograph\'s, to the height of the cabinet group', () => {
    expect(TROPHY_ZONE.z1 - TROPHY_ZONE.z0).toBeGreaterThan(2);
    // Sconces, the bench and everything else on the right wall stand outside the zone.
    // The cabinet's own light is the one exception: it hangs above the group, over its top.
    const cabinetLight = LOBBY_SCONCES.find((x) => x.id === 'lobby-cabinet');
    expect(cabinetLight && (cabinetLight.y ?? 0), 'the cabinet has a light above it').toBeGreaterThanOrEqual(1.9);
    for (const l of LOBBY_SCONCES.filter((x) => x.x > 0 && x.id !== 'lobby-cabinet')) {
      expect(l.z < TROPHY_ZONE.z0 - 0.15 || l.z > TROPHY_ZONE.z1 + 0.15, `${l.id} at z=${l.z} in the trophy zone ${TROPHY_ZONE.z0}..${TROPHY_ZONE.z1}`).toBe(true);
    }
    const bench = DECOR_LAYOUT.bench;
    const halfBench = decorManifest.models['bench-painted-wood'].dimensions[0]! * (bench.scale ?? 1) / 2;
    expect(bench.position[2] - halfBench > TROPHY_ZONE.z1 || bench.position[2] + halfBench < TROPHY_ZONE.z0).toBe(true);
    // The anchors really are where the contract says: the cabinet and the photograph on the right, the can on the left.
    const cabinet = PROPS.find((p) => p.id === 'trophy-cabinet');
    const photo = PROPS.find((p) => p.id === 'team-photo');
    expect(cabinet && cabinet.side).toBe('right');
    expect(photo && photo.side).toBe('right');
    for (const p of [cabinet, photo]) {
      const z = LOBBY_MID_Z + (p?.along ?? 0);
      expect(z, p?.id).toBeGreaterThan(TROPHY_ZONE.z0);
      expect(z, p?.id).toBeLessThan(TROPHY_ZONE.z1);
    }
  });

});

describe('lettered art layout', () => {
  it('gives every distinct plaque its own slot on the atlas, inside it, without overlap', () => {
    const specs = [
      ...CHAMBERS.flatMap((c) => {
        const plaque = CHAMBER_MODULES[c.id].door.plaque;
        return plaque ? [plaque, plaque] : [];
      }),
      { text: 'ANNEX', code: 'BAY 6' },
    ];
    const layout = new PlaqueLayout(specs);
    expect(PLAQUE_ATLAS.capacity).toBe(8);
    expect(layout.all).toHaveLength(7);
    expect(layout.all.length).toBe(new Set(specs.map((p) => `${p.text}\u0000${p.subtitle ?? ''}\u0000${p.code ?? ''}`)).size);
    const rects = layout.all.map((p) => layout.rect(p));
    for (const r of rects) {
      expect(r.y + r.h).toBeLessThanOrEqual(PLAQUE_ATLAS.height);
      expect(r.x + r.w).toBeLessThanOrEqual(PLAQUE_ATLAS.width);
    }
    for (let i = 1; i < rects.length; i += 1) expect(rects[i]!.y).toBeGreaterThanOrEqual(rects[i - 1]!.y + rects[i - 1]!.h);
    for (const p of layout.all) {
      for (const v of layout.uv(p)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(new Set(layout.all.map((p) => layout.uv(p).join(','))).size).toBe(layout.all.length);
  });

  it('refuses a plaque it never registered, rather than drawing the wrong words', () => {
    expect(() => new PlaqueLayout([]).rect('NOT THERE')).toThrow();
  });

  it('converts canvas pixel rectangles to WebGL UVs (v up)', () => {
    expect(uvRect({ x: 0, y: 0, w: 512, h: 256 }, 1024, 1024)).toEqual([0, 0.75, 0.5, 1]);
    expect(ART.section.w / ART.section.h).toBeCloseTo(1.6, 6);
  });
});
