import type { SceneCue, SceneSet } from './contract.ts';
import { easeInOut, STAGE_DATA } from './stage.ts';

/**
 * Where the set rests for a state, and how it gets there. A state change starts eased motions and
 * timed jobs; `sample` turns the clock into one complete pose. Nothing reads a pose back, so no
 * motion can change the room: the reducer alone decides what is true, and reduced motion shows the
 * same final poses with no travel.
 */
export type SetChannel = 'lids' | 'catch' | 'drawer' | 'panes' | 'boat' | 'mast' | 'cloth' | 'shoe' | 'grip';
export const SET_CHANNELS: readonly SetChannel[] = ['lids', 'catch', 'drawer', 'panes', 'boat', 'mast', 'cloth', 'shoe', 'grip'];

export const OUTLINE_MOTION_MS = {
  lids: 850, catch: 180, drawer: 550, panes: 700, boat: 600, mast: 300, cloth: 450, shoe: 450, grip: 450,
  trace: 1450, wipe: 900, service: 1000, nudge: 220,
} as const;

export type LineShape = 'a' | 'wing' | 'b';
export type LineSide = 'left' | 'right';

export interface LinePose {
  /** The outline on this leaf, or none. */
  readonly shape: LineShape | null;
  /** Share of the outline drawn so far, along its path. */
  readonly draw: number;
  /** Where the wiper stands over this leaf, as an x offset from the leaf's centre, while it wipes. */
  readonly wipe: number | null;
}

export interface SetPose {
  readonly channels: Readonly<Record<SetChannel, number>>;
  readonly left: LinePose;
  readonly right: LinePose;
  /** Share of the drawer glass's outline drawn. */
  readonly service: number;
  /** The pencil's point in the leaf plane: [x, height]. */
  readonly pencil: readonly [number, number];
  /** The rim feeler: its carriage along the hood rail and its arm's reach in depth. */
  readonly stylus: { readonly x: number; readonly reach: number };
  /** The wiper sled along its rail. */
  readonly sled: number;
  /** A refused or repeated request's small answer: which fitting, and how far through its rattle. */
  readonly nudge: { readonly target: NudgeTarget; readonly amount: number } | null;
}

export type NudgeTarget = 'lids' | 'pencil' | 'drawer' | 'panes' | 'sled' | 'boat';

const data = STAGE_DATA;
const RATIO = data.outline.width / at(data.tins.size, 0);

function at(values: readonly number[], index: number): number {
  const value = values[index];
  if (value === undefined) throw new Error(`stage data has no value at ${index}`);
  return value;
}

export function channelTargets(set: SceneSet): Record<SetChannel, number> {
  return {
    lids: set.lids === 'open' ? 1 : 0,
    catch: set.catch === 'free' ? 1 : 0,
    drawer: set.drawer === 'open' ? 1 : 0,
    panes: set.panesTogether ? 1 : 0,
    boat: set.boat === 'seated' ? 0 : set.boat === 'cradled' ? 1 : 2,
    mast: set.mast === 'raised' ? 1 : 0,
    cloth: set.cloth === 'lifted' ? 1 : 0,
    shoe: set.shoe === 'socket' ? 1 : 0,
    grip: set.grip === 'parked' ? 1 : 0,
  };
}

function channelMs(channel: SetChannel, from: number, to: number): number {
  return OUTLINE_MOTION_MS[channel] * Math.max(1, Math.abs(to - from));
}

/** A closed rounded rectangle about the origin, anticlockwise from the middle of its lower edge. */
export function roundedOutline(width: number, height: number, radius: number, arcSteps = 5): readonly (readonly [number, number])[] {
  const points: [number, number][] = [[0, -height / 2]];
  const corners: readonly (readonly [number, number, number])[] = [
    [width / 2 - radius, -height / 2 + radius, -Math.PI / 2],
    [width / 2 - radius, height / 2 - radius, 0],
    [-width / 2 + radius, height / 2 - radius, Math.PI / 2],
    [-width / 2 + radius, -height / 2 + radius, Math.PI],
  ];
  for (const [cx, cy, start] of corners) {
    for (let step = 0; step <= arcSteps; step += 1) {
      const angle = start + (Math.PI / 2) * (step / arcSteps);
      points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
    }
  }
  points.push([0, -height / 2]);
  return points;
}

/** The outline a shape leaves on its leaf, as offsets [x, height] from the leaf's centre. */
export function outlinePath(shape: LineShape): readonly (readonly [number, number])[] {
  if (shape === 'wing') return data.wingOutline.map((point) => [at(point, 0), at(point, 1)] as const);
  return roundedOutline(data.outline.width, data.outline.height, data.outline.radius);
}

/** The point a share `u` of the way along a path, by length. */
export function pathPoint(path: readonly (readonly [number, number])[], u: number): readonly [number, number] {
  const first = path[0];
  if (!first) throw new Error('an outline needs at least one point');
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1] ?? first;
    const b = path[index] ?? first;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push(length);
    total += length;
  }
  let wanted = Math.min(1, Math.max(0, u)) * total;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index] ?? 0;
    const a = path[index] ?? first;
    const b = path[index + 1] ?? first;
    if (wanted <= length || index === lengths.length - 1) {
      const t = length > 0 ? Math.min(1, wanted / length) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    wanted -= length;
  }
  return first;
}

/** A leaf's centre along x for a share of the comparison slide. */
export function leafX(side: LineSide, panes: number): number {
  const leaf = data.leaves[side];
  return leaf.x - Math.sign(leaf.x) * data.leaves.togetherTravel * panes;
}

function pencilRest(grip: number): readonly [number, number] {
  const engaged = data.pantograph.engaged;
  const parked = data.pantograph.parked;
  return [at(engaged, 0) + (at(parked, 0) - at(engaged, 0)) * grip, at(engaged, 1) + (at(parked, 1) - at(engaged, 1)) * grip];
}

// 140 ms to engage, 1100 ms of working stroke, 210 ms to lift and settle.
const APPROACH = 140 / 1450;
const RETURN = 1240 / 1450;

/** A trace in three parts: reach the outline's start, follow it round, come back to rest. */
function tracePhase(progress: number): { readonly reach: number; readonly along: number; readonly back: number } {
  if (progress < APPROACH) return { reach: easeInOut(progress / APPROACH), along: 0, back: 0 };
  if (progress < RETURN) return { reach: 1, along: (progress - APPROACH) / (RETURN - APPROACH), back: 0 };
  return { reach: 1, along: 1, back: easeInOut((progress - RETURN) / (1 - RETURN)) };
}

const mix2 = (a: readonly [number, number], b: readonly [number, number], t: number): readonly [number, number] =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The wiper engages and crosses the leaf in the first 670 ms of 900, then returns. */
const WIPE_OUT = 670 / 900;

interface Motion { from: number; to: number; start: number; ms: number }
interface DrawJob { kind: 'draw'; side: LineSide | 'service'; shape: LineShape | null; start: number; ms: number }
interface WipeJob { kind: 'wipe'; side: LineSide; shape: LineShape; start: number; ms: number }
type Job = DrawJob | WipeJob;

const NUDGE_BY_REQUEST: Readonly<Record<string, NudgeTarget>> = {
  'open-lids': 'lids', 'close-lids': 'lids', 'lift-catch': 'lids', 'lid-handle': 'lids',
  'lift-boat': 'lids', 'replace-boat': 'boat', 'inspect-underside': 'boat', 'read-boat-note': 'boat', 'wooden-boat': 'boat',
  'raise-mast': 'lids', 'fold-mast': 'lids', 'lift-cloth': 'lids', 'replace-cloth': 'lids', 'bowl-and-cotton': 'lids',
  'trace-tin-a': 'pencil', 'trace-tin-b': 'pencil', 'trace-wing-nut': 'pencil', 'park-pencil': 'pencil', 'resume-tracing': 'pencil',
  'pencil-rest': 'pencil', 'tin-a': 'pencil', 'tin-b': 'pencil', 'wing-nut': 'pencil',
  'compare-outlines': 'panes', 'separate-panes': 'panes',
  'wipe-left': 'sled', 'wipe-right': 'sled', eraser: 'sled',
  'open-drawer': 'drawer', 'close-drawer': 'drawer', 'read-trial-record': 'drawer', 'trace-shoe': 'drawer', 'return-shoe': 'drawer',
  'read-shoe-note': 'drawer', 'service-drawer': 'drawer', 'trial-record': 'drawer', 'guide-shoe': 'drawer',
};

export function nudgeTargetFor(request: string): NudgeTarget {
  return NUDGE_BY_REQUEST[request] ?? 'pencil';
}

const REPLAY: Readonly<Record<string, { side: LineSide | 'service'; shape: LineShape | null }>> = {
  'trace-tin-a': { side: 'left', shape: 'a' },
  'trace-wing-nut': { side: 'left', shape: 'wing' },
  'trace-tin-b': { side: 'right', shape: 'b' },
  'trace-shoe': { side: 'service', shape: null },
};

const lineShape = (value: SceneSet['left'] | SceneSet['right']): LineShape | null => value === 'clear' ? null : value;

/** The sled's far stop over a leaf, as an x offset from the park. */
function sledReach(side: LineSide, panes: number): number {
  const centre = leafX(side, panes);
  const direction = Math.sign(data.leaves[side].x);
  return centre + direction * (data.leaves.width / 2 + data.sled.padWidth / 2) - data.sled.park;
}

export interface SetDirector {
  /** Takes the room's current truth. The first call settles at once; later calls start motions. */
  update(set: SceneSet, cue: SceneCue | null, now: number, reducedMotion: boolean): void;
  sample(now: number): { readonly pose: SetPose; readonly moving: boolean };
}

export function createSetDirector(): SetDirector {
  let current: SceneSet | null = null;
  let values: Record<SetChannel, number> | null = null;
  const motions = new Map<SetChannel, Motion>();
  let jobs: Job[] = [];
  let nudge: { target: NudgeTarget; start: number } | null = null;
  let cueSerial: number | null = null;

  function startDraw(side: LineSide | 'service', shape: LineShape | null, now: number): void {
    jobs = jobs.filter((job) => job.side !== side);
    jobs.push({ kind: 'draw', side, shape, start: now, ms: side === 'service' ? OUTLINE_MOTION_MS.service : OUTLINE_MOTION_MS.trace });
  }

  return {
    update(set, cue, now, reducedMotion) {
      const targets = channelTargets(set);
      const previous = current;
      current = set;
      const fresh = values === null || previous === null;
      if (fresh || reducedMotion) {
        values = { ...targets };
        motions.clear();
        jobs = [];
        nudge = null;
        cueSerial = cue?.serial ?? null;
        return;
      }
      const running = values;
      if (!running || !previous) return;
      for (const channel of SET_CHANNELS) {
        const destination = motions.get(channel)?.to ?? running[channel];
        if (destination === targets[channel]) continue;
        motions.set(channel, { from: running[channel], to: targets[channel], start: now, ms: channelMs(channel, running[channel], targets[channel]) });
      }
      for (const side of ['left', 'right'] as const) {
        const before = lineShape(previous[side]);
        const after = lineShape(set[side]);
        if (before === after) continue;
        if (after === null && before !== null) {
          jobs = jobs.filter((job) => job.side !== side);
          jobs.push({ kind: 'wipe', side, shape: before, start: now, ms: OUTLINE_MOTION_MS.wipe });
        } else if (after !== null) startDraw(side, after, now);
      }
      if (previous.service !== set.service) {
        if (set.service === 'shoe') startDraw('service', null, now);
        else jobs = jobs.filter((job) => job.side !== 'service');
      }
      if (cue && cue.serial !== cueSerial) {
        if (cue.kind === 'replay') {
          const replay = REPLAY[cue.target];
          if (replay) startDraw(replay.side, replay.shape, now);
        } else if (cue.kind === 'nudge') nudge = { target: nudgeTargetFor(cue.target), start: now };
      }
      cueSerial = cue?.serial ?? cueSerial;
    },

    sample(now) {
      const set = current;
      const running = values;
      if (!set || !running) throw new Error('the set has no state to pose');
      for (const [channel, motion] of motions) {
        const progress = Math.min(1, (now - motion.start) / motion.ms);
        running[channel] = progress >= 1 ? motion.to : motion.from + (motion.to - motion.from) * easeInOut(progress);
        if (progress >= 1) motions.delete(channel);
      }
      jobs = jobs.filter((job) => now - job.start < job.ms);
      if (nudge && now - nudge.start >= OUTLINE_MOTION_MS.nudge) nudge = null;

      const rest = pencilRest(running.grip);
      let pencil: readonly [number, number] = rest;
      let stylus = { x: data.stylus.park, reach: 0 };
      let sled = data.sled.park;
      let service = set.service === 'shoe' ? 1 : 0;
      const lines: Record<LineSide, LinePose> = {
        left: { shape: lineShape(set.left), draw: 1, wipe: null },
        right: { shape: lineShape(set.right), draw: 1, wipe: null },
      };

      for (const job of jobs) {
        const progress = Math.min(1, Math.max(0, (now - job.start) / job.ms));
        if (job.kind === 'draw' && job.side === 'service') {
          service = easeInOut(progress);
          continue;
        }
        if (job.kind === 'draw' && job.shape !== null) {
          const side = job.side as LineSide;
          const phase = tracePhase(progress);
          const centre: readonly [number, number] = [leafX(side, running.panes), data.leaves.centreHeight];
          const path = outlinePath(job.shape);
          const offset = pathPoint(path, phase.along);
          const onPath: readonly [number, number] = [centre[0] + offset[0], centre[1] + offset[1]];
          pencil = phase.back > 0 ? mix2(onPath, rest, phase.back) : mix2(rest, onPath, phase.reach);
          lines[side] = { shape: job.shape, draw: phase.along, wipe: null };
          if (job.shape !== 'wing') {
            // The feeler rides the tin's rim while the pencil draws it larger by the fixed ratio.
            const tin = job.shape === 'a' ? data.tins.a : data.tins.b;
            const reach = phase.back > 0 ? 1 - phase.back : phase.reach;
            stylus = { x: data.stylus.park + (tin + offset[0] / RATIO - data.stylus.park) * reach, reach: (offset[1] / RATIO) * reach };
          }
          continue;
        }
        if (job.kind === 'wipe') {
          // Out across the leaf, clearing as it goes, then home.
          const out = progress < WIPE_OUT ? easeInOut(progress / WIPE_OUT) : 1 - easeInOut((progress - WIPE_OUT) / (1 - WIPE_OUT));
          const reach = sledReach(job.side, running.panes);
          sled = data.sled.park + reach * out;
          const swept = progress < WIPE_OUT ? sled : data.sled.park + reach;
          lines[job.side] = { shape: job.shape, draw: 1, wipe: swept - leafX(job.side, running.panes) };
        }
      }

      const moving = motions.size > 0 || jobs.length > 0 || nudge !== null;
      return {
        moving,
        pose: {
          channels: { ...running },
          left: lines.left,
          right: lines.right,
          service,
          pencil,
          stylus,
          sled,
          nudge: nudge ? { target: nudge.target, amount: Math.sin(Math.PI * Math.min(1, (now - nudge.start) / OUTLINE_MOTION_MS.nudge)) } : null,
        },
      };
    },
  };
}

export interface ArmPose {
  /** The upper arm's angle about the shoulder, anticlockwise from +x in the leaf plane. */
  readonly upper: number;
  readonly elbow: readonly [number, number];
  readonly fore: number;
}

/** Two bars from the shoulder to the pencil, elbow kept high so the arms clear the leaves. */
export function armPose(pencil: readonly [number, number]): ArmPose {
  const shoulder = data.pantograph.shoulder;
  const sx = at(shoulder, 0);
  const sh = at(shoulder, 2);
  const a = data.pantograph.upperArm;
  const b = data.pantograph.foreArm;
  const dx = pencil[0] - sx;
  const dh = pencil[1] - sh;
  const reach = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-4, Math.hypot(dx, dh)));
  const base = Math.atan2(dh, dx);
  const inner = Math.acos(Math.min(1, Math.max(-1, (a * a + reach * reach - b * b) / (2 * a * reach))));
  const candidates = [base + inner, base - inner].map((upper) => ({ upper, elbow: [sx + Math.cos(upper) * a, sh + Math.sin(upper) * a] as const }));
  const chosen = candidates.reduce((best, next) => next.elbow[1] > best.elbow[1] ? next : best);
  const tip: readonly [number, number] = [sx + Math.cos(base) * reach, sh + Math.sin(base) * reach];
  return { upper: chosen.upper, elbow: chosen.elbow, fore: Math.atan2(tip[1] - chosen.elbow[1], tip[0] - chosen.elbow[0]) };
}

export const LID_OPEN_RADIANS = (data.tins.lidOpenDegrees * Math.PI) / 180;
export const BOAT_TURN_RADIANS = (data.boat.turnDegrees * Math.PI) / 180;
export const CLOTH_LIFT_RADIANS = (data.cloth.liftDegrees * Math.PI) / 180;

/** The boat's path out of its tin: up and forward onto the cradle, then rolled onto its deck. */
export function boatPose(value: number): { readonly offset: readonly [x: number, depth: number, height: number]; readonly roll: number } {
  const lift = Math.min(1, Math.max(0, value));
  const rest = data.boat.rest;
  const cradle = data.boat.cradle;
  return {
    offset: [
      (at(cradle, 0) - at(rest, 0)) * lift,
      (at(cradle, 1) - at(rest, 1)) * lift,
      (at(cradle, 2) - at(rest, 2)) * lift + data.boat.arc * Math.sin(Math.PI * lift),
    ],
    roll: BOAT_TURN_RADIANS * Math.min(1, Math.max(0, value - 1)),
  };
}

/** The shoe's hop from its arm recess to the spare socket, as an offset from the recess. */
export function shoeOffset(value: number): readonly [x: number, depth: number, height: number] {
  const from = data.drawer.shoeArm;
  const to = data.drawer.shoeSocket;
  return [
    (at(to, 0) - at(from, 0)) * value,
    (at(to, 1) - at(from, 1)) * value,
    (at(to, 2) - at(from, 2)) * value + data.drawer.shoeHop * Math.sin(Math.PI * value),
  ];
}
