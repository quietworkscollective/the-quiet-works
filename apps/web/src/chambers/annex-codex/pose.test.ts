import { describe, expect, it } from 'vitest';
import type { SceneCue, SceneSet } from './contract.ts';
import { armPose, boatPose, channelTargets, createSetDirector, leafX, OUTLINE_MOTION_MS, outlinePath, pathPoint, roundedOutline } from './pose.ts';
import { STAGE_DATA } from './stage.ts';

const REST: SceneSet = {
  left: 'clear', right: 'clear', service: 'clear', catch: 'held', panesTogether: false, lids: 'shut',
  grip: 'engaged', shoe: 'arm', drawer: 'shut', boat: 'seated', mast: 'folded', cloth: 'tucked',
};
const leaves = STAGE_DATA.leaves;
const engaged = STAGE_DATA.pantograph.engaged;

function settled(set: SceneSet) {
  const director = createSetDirector();
  director.update(set, null, 0, false);
  return director;
}

describe('the set answers a request with motion', () => {
  it('rests still on arrival, whatever the restored state', () => {
    const director = settled({ ...REST, left: 'a', lids: 'open', drawer: 'open' });
    const { pose, moving } = director.sample(0);
    expect(moving).toBe(false);
    expect(pose.channels.lids).toBe(1);
    expect(pose.channels.drawer).toBe(1);
    expect(pose.left).toEqual({ shape: 'a', draw: 1, wipe: null });
  });

  it('tracing tin A carries the pencil round the outline, drawing the line behind it', () => {
    const director = settled(REST);
    director.update({ ...REST, left: 'a' }, null, 1000, false);
    const start = director.sample(1000);
    expect(start.moving).toBe(true);
    expect(start.pose.left.draw).toBe(0);
    expect(start.pose.pencil).toEqual(engaged);

    const mid = director.sample(1000 + OUTLINE_MOTION_MS.trace / 2);
    expect(mid.moving).toBe(true);
    expect(mid.pose.left.shape).toBe('a');
    expect(mid.pose.left.draw).toBeGreaterThan(0.3);
    expect(mid.pose.left.draw).toBeLessThan(0.7);
    // The pencil's point is the line's leading end, on the left leaf.
    const lead = pathPoint(outlinePath('a'), mid.pose.left.draw);
    expect(mid.pose.pencil[0]).toBeCloseTo(leaves.left.x + lead[0], 9);
    expect(mid.pose.pencil[1]).toBeCloseTo(leaves.centreHeight + lead[1], 9);
    // The feeler is on tin A's rim, the same outline smaller by the fixed ratio.
    const ratio = STAGE_DATA.outline.width / (STAGE_DATA.tins.size[0] ?? 1);
    expect(mid.pose.stylus.x).toBeCloseTo(STAGE_DATA.tins.a + lead[0] / ratio, 9);
    expect(mid.pose.stylus.reach).toBeCloseTo(lead[1] / ratio, 9);

    // The line only ever grows.
    let drawn = 0;
    for (let time = 1000; time <= 1000 + OUTLINE_MOTION_MS.trace; time += 25) {
      const now = director.sample(time).pose.left.draw;
      expect(now).toBeGreaterThanOrEqual(drawn);
      drawn = now;
    }
    const end = director.sample(1000 + OUTLINE_MOTION_MS.trace + 1);
    expect(end.moving).toBe(false);
    expect(end.pose.left).toEqual({ shape: 'a', draw: 1, wipe: null });
    expect(end.pose.pencil).toEqual(engaged);
    expect(end.pose.stylus).toEqual({ x: STAGE_DATA.stylus.park, reach: 0 });
  });

  it('tracing tin B draws on the right leaf and lifts the catch', () => {
    const director = settled({ ...REST, left: 'a' });
    director.update({ ...REST, left: 'a', right: 'b', catch: 'free' }, null, 0, false);
    const mid = director.sample(OUTLINE_MOTION_MS.trace / 2);
    expect(mid.pose.right.shape).toBe('b');
    expect(mid.pose.pencil[0]).toBeLessThan(0);
    expect(mid.pose.stylus.x).toBeLessThan(0);
    expect(mid.pose.left).toEqual({ shape: 'a', draw: 1, wipe: null });
    expect(director.sample(OUTLINE_MOTION_MS.catch / 2).pose.channels.catch).toBeGreaterThan(0);
    expect(director.sample(OUTLINE_MOTION_MS.catch + 1).pose.channels.catch).toBe(1);
  });

  it('opening the lids, the drawer and the catch eases each from where it is', () => {
    const director = settled({ ...REST, catch: 'free' });
    director.update({ ...REST, catch: 'free', lids: 'open', drawer: 'open' }, null, 0, false);
    const lids = director.sample(OUTLINE_MOTION_MS.lids / 2).pose.channels.lids;
    expect(lids).toBeGreaterThan(0.2);
    expect(lids).toBeLessThan(0.8);
    // Closing mid-swing starts from the visible pose, not from fully open.
    director.update({ ...REST, catch: 'free', drawer: 'open' }, null, OUTLINE_MOTION_MS.lids / 2, false);
    const after = director.sample(OUTLINE_MOTION_MS.lids / 2 + 30).pose.channels.lids;
    expect(after).toBeLessThanOrEqual(lids);
    expect(after).toBeGreaterThan(lids - 0.2);
    const done = director.sample(5000);
    expect(done.moving).toBe(false);
    expect(done.pose.channels.lids).toBe(0);
    expect(done.pose.channels.drawer).toBe(1);
  });

  it('wiping sends the sled across the leaf, clearing only what it has passed, then home', () => {
    const director = settled({ ...REST, left: 'a' });
    director.update(REST, null, 0, false);
    const early = director.sample(OUTLINE_MOTION_MS.wipe * 0.3);
    expect(early.pose.left.shape).toBe('a');
    expect(early.pose.sled).toBeGreaterThan(STAGE_DATA.sled.park);
    // The clearing edge stands where the sled does, measured from the leaf's centre.
    expect(early.pose.left.wipe).toBeCloseTo(early.pose.sled - leafX('left', 0), 9);
    const far = director.sample(OUTLINE_MOTION_MS.wipe * 0.74);
    expect(far.pose.sled).toBeGreaterThan(leaves.left.x + leaves.width / 2);
    const returning = director.sample(OUTLINE_MOTION_MS.wipe * 0.9);
    expect(returning.pose.sled).toBeLessThan(far.pose.sled);
    expect(returning.pose.left.wipe).toBeGreaterThan(leaves.width / 2);
    const end = director.sample(OUTLINE_MOTION_MS.wipe + 1);
    expect(end.moving).toBe(false);
    expect(end.pose.left.shape).toBeNull();
    expect(end.pose.sled).toBe(STAGE_DATA.sled.park);
  });

  it('replays a repeated trace and rattles a refused fitting, once per cue', () => {
    const traced: SceneSet = { ...REST, left: 'a' };
    const director = settled(traced);
    const replay: SceneCue = { kind: 'replay', target: 'trace-tin-a', serial: 4 };
    director.update(traced, replay, 0, false);
    expect(director.sample(OUTLINE_MOTION_MS.trace / 2).pose.left.draw).toBeLessThan(1);
    director.update(traced, replay, 5000, false);
    expect(director.sample(5000).moving).toBe(false);

    const nudge: SceneCue = { kind: 'nudge', target: 'open-lids', serial: 5 };
    director.update(traced, nudge, 6000, false);
    const rattling = director.sample(6000 + OUTLINE_MOTION_MS.nudge / 2);
    expect(rattling.pose.nudge?.target).toBe('lids');
    expect(rattling.pose.nudge?.amount).toBeCloseTo(1, 5);
    // A refusal moves nothing for good.
    expect(rattling.pose.channels.lids).toBe(0);
    expect(director.sample(6000 + OUTLINE_MOTION_MS.nudge + 1).pose.nudge).toBeNull();
  });

  it('reduced motion shows the same final pose with no travel', () => {
    const next: SceneSet = { ...REST, left: 'a', right: 'b', catch: 'free', lids: 'open', drawer: 'open', boat: 'turned' };
    const full = settled(REST);
    full.update(next, null, 0, false);
    const reduced = settled(REST);
    reduced.update(next, null, 0, true);
    const at = reduced.sample(0);
    expect(at.moving).toBe(false);
    expect(at.pose).toEqual(full.sample(60_000).pose);
    expect(at.pose.channels).toEqual(channelTargets(next));
  });
});

describe('the linkage holds together', () => {
  it('keeps both bars their length and the pencil at the tip, right round each outline', () => {
    const [sx = 0, , sh = 0] = STAGE_DATA.pantograph.shoulder;
    const upper = STAGE_DATA.pantograph.upperArm;
    const fore = STAGE_DATA.pantograph.foreArm;
    for (const side of ['left', 'right'] as const) {
      for (const shape of ['a', 'wing'] as const) {
        for (let u = 0; u <= 1; u += 0.05) {
          const offset = pathPoint(outlinePath(shape), u);
          const pencil: readonly [number, number] = [leafX(side, 0) + offset[0], leaves.centreHeight + offset[1]];
          const arm = armPose(pencil);
          expect(Math.hypot(arm.elbow[0] - sx, arm.elbow[1] - sh)).toBeCloseTo(upper, 6);
          expect(arm.elbow[0]).toBeCloseTo(sx + Math.cos(arm.upper) * upper, 6);
          const tip = [arm.elbow[0] + Math.cos(arm.fore) * fore, arm.elbow[1] + Math.sin(arm.fore) * fore];
          expect(tip[0]).toBeCloseTo(pencil[0], 6);
          expect(tip[1]).toBeCloseTo(pencil[1], 6);
        }
      }
    }
  });

  it('draws both tins as the same outline, inside their leaves', () => {
    expect(outlinePath('a')).toEqual(outlinePath('b'));
    const path = roundedOutline(STAGE_DATA.outline.width, STAGE_DATA.outline.height, STAGE_DATA.outline.radius);
    expect(path[0]).toEqual(path[path.length - 1]);
    for (const [x, y] of [...path, ...outlinePath('wing')]) {
      expect(Math.abs(x)).toBeLessThan(leaves.width / 2);
      expect(Math.abs(y)).toBeLessThan(leaves.height / 2);
    }
    // Slid together, both leaves stand on the same centre and the outlines coincide.
    expect(leafX('left', 1)).toBeCloseTo(leafX('right', 1), 9);
  });

  it('lifts the boat clear of its tin before it turns', () => {
    expect(boatPose(0).offset.map(Math.abs)).toEqual([0, 0, 0]);
    expect(boatPose(0).roll).toBe(0);
    expect(boatPose(0.5).offset[2]).toBeGreaterThan(0.1);
    expect(boatPose(1).roll).toBe(0);
    expect(boatPose(2).roll).toBeGreaterThan(Math.PI * 0.9);
    expect(boatPose(2).offset).toEqual(boatPose(1).offset);
  });
});
