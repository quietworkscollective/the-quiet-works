import type { Phase } from '../contract.ts';
import { easeInOut } from './stage.ts';

/**
 * Where the set rests for a state, and how it gets there. A state change starts eased motions and
 * timed jobs; `sample` turns the clock into one complete pose. Nothing reads a pose back, so no
 * motion can change the room: the reducer alone decides what is true, and reduced motion shows the
 * same final poses with no travel.
 */
export type SetChannel = 'cover' | 'bracket' | 'arm' | 'leather' | 'tag' | 'spare' | 'ticket' | 'memo';
export const SET_CHANNELS: readonly SetChannel[] = ['cover', 'bracket', 'arm', 'leather', 'tag', 'spare', 'ticket', 'memo'];

export const ATRIUM_MOTION_MS = {
  cover: 850, bracket: 600, arm: 500, leather: 450, tag: 450, spare: 600, ticket: 450, memo: 400,
  /** The pencil slides onto the Office mark. */
  seat: 500,
  /** The pencil draws one leg of the route. */
  stroke: 1100,
  /** The pencil goes straight to where a restored or restarted trace puts it. */
  reset: 600,
  press: 90, nudge: 220, support: 500,
} as const;

export type SheetPoint = readonly [x: number, y: number];

/** The sheet's route in fabrication metres: where the pencil parks, and the three drawn legs. */
export interface RouteGeometry {
  readonly parked: SheetPoint;
  readonly lines: Readonly<Record<1 | 2 | 3, readonly SheetPoint[]>>;
}

export interface DirectorInput {
  readonly phase: Phase;
  readonly poses: {
    readonly cover: 'shut' | 'open';
    readonly bracket: 'rest' | 'turned';
    readonly arm: 'rest' | 'tilted';
    readonly leather: 'folded' | 'exposed';
    readonly tag: 'down' | 'lifted';
    readonly spare: 'sewn' | 'turned';
    readonly officeCopy: 'closed' | 'open';
    readonly tomorrowCopy: 'closed' | 'open';
  };
  /** The last contact the reducer reported, its serial, and the model node it belongs to. */
  readonly contact: 'pressed' | 'released' | 'stop' | null;
  readonly contactSerial: number;
  readonly contactNode: string | null;
  /** The selected roof square, as a stable key, or none. */
  readonly square: string | null;
}

export interface SetPose {
  readonly channels: Readonly<Record<SetChannel, number>>;
  /** The pencil shoe's centre on the sheet. */
  readonly pencil: SheetPoint;
  /** Share of each leg drawn so far, along its path. */
  readonly drawn: readonly [number, number, number];
  /** A held key or fitting, and how far down it is. */
  readonly press: { readonly node: string; readonly depth: number } | null;
  /** The small answer a fitting gives to a touch: how far through its hop, or its rattle when refused. */
  readonly nudge: { readonly node: string; readonly amount: number; readonly refused: boolean } | null;
  /** Share of the selected square's support path drawn. */
  readonly support: number;
}

export function channelTargets(input: Pick<DirectorInput, 'phase' | 'poses'>): Record<SetChannel, number> {
  const { phase, poses } = input;
  return {
    cover: poses.cover === 'open' ? 1 : 0,
    bracket: poses.bracket === 'turned' ? 1 : 0,
    arm: poses.arm === 'tilted' ? 1 : 0,
    leather: poses.leather === 'exposed' ? 1 : 0,
    tag: poses.tag === 'lifted' ? 1 : 0,
    spare: poses.spare === 'turned' ? 1 : 0,
    ticket: phase === 'exchange' || phase === 'tomorrow' || phase === 'returned' || poses.tomorrowCopy === 'open' ? 1 : 0,
    memo: poses.officeCopy === 'open' ? 1 : 0,
  };
}

/** How many legs of the route a phase has drawn. */
export function drawnLegs(phase: Phase): 0 | 1 | 2 | 3 {
  return phase === 'exchange' ? 1 : phase === 'tomorrow' ? 2 : phase === 'returned' ? 3 : 0;
}

function last(points: readonly SheetPoint[]): SheetPoint {
  const point = points[points.length - 1];
  if (!point) throw new Error('a drawn leg needs at least one point');
  return point;
}

/** Where the pencil rests in a phase: parked beside the mark, on the Office mark, or at the end of the last leg. */
export function pencilStop(route: RouteGeometry, phase: Phase): SheetPoint {
  if (phase === 'parked') return route.parked;
  const legs = drawnLegs(phase);
  if (legs === 0) {
    const start = route.lines[1][0];
    if (!start) throw new Error('the first leg has no start');
    return start;
  }
  return last(route.lines[legs]);
}

/** The point a share `u` of the way along a path, by length. */
export function pathPoint(path: readonly SheetPoint[], u: number): SheetPoint {
  const first = path[0];
  if (!first) throw new Error('a path needs at least one point');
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

interface Motion { from: number; to: number; start: number; ms: number }
type PencilJob =
  | { kind: 'stroke'; leg: 1 | 2 | 3; start: number; ms: number }
  | { kind: 'slide'; from: SheetPoint; to: SheetPoint; start: number; ms: number };

export interface SetDirector {
  /** Takes the room's current truth. The first call settles at once; later calls start motions. */
  update(input: DirectorInput, now: number, reducedMotion: boolean): void;
  sample(now: number): { readonly pose: SetPose; readonly moving: boolean };
}

export function createSetDirector(route: RouteGeometry): SetDirector {
  let current: DirectorInput | null = null;
  let values: Record<SetChannel, number> | null = null;
  const motions = new Map<SetChannel, Motion>();
  let pencilJob: PencilJob | null = null;
  let pencil: SheetPoint = route.parked;
  let press: { node: string; start: number; released: number | null; instant: boolean } | null = null;
  let nudge: { node: string; start: number; refused: boolean } | null = null;
  let support: { start: number } | null = null;
  let serial: number | null = null;

  function pencilAt(now: number, phase: Phase): { point: SheetPoint; stroke: { leg: 1 | 2 | 3; share: number } | null } {
    const job = pencilJob;
    if (!job) return { point: pencilStop(route, phase), stroke: null };
    const progress = Math.min(1, Math.max(0, (now - job.start) / job.ms));
    if (job.kind === 'slide') {
      const t = easeInOut(progress);
      return { point: [job.from[0] + (job.to[0] - job.from[0]) * t, job.from[1] + (job.to[1] - job.from[1]) * t], stroke: null };
    }
    const share = easeInOut(progress);
    return { point: pathPoint(route.lines[job.leg], share), stroke: { leg: job.leg, share } };
  }

  return {
    update(input, now, reducedMotion) {
      const targets = channelTargets(input);
      const previous = current;
      if (previous && values) pencil = pencilAt(now, previous.phase).point;
      current = input;
      if (values === null || previous === null || reducedMotion) {
        values = { ...targets };
        motions.clear();
        pencilJob = null;
        pencil = pencilStop(route, input.phase);
        nudge = null;
        support = null;
        // A held press is a state, not a travel: reduced motion shows it at once and drops it at once.
        press = input.contact === 'pressed' && input.contactNode ? { node: input.contactNode, start: now, released: null, instant: true } : null;
        serial = input.contactSerial;
        return;
      }
      const running = values;
      for (const channel of SET_CHANNELS) {
        const destination = motions.get(channel)?.to ?? running[channel];
        if (destination === targets[channel]) continue;
        motions.set(channel, { from: running[channel], to: targets[channel], start: now, ms: ATRIUM_MOTION_MS[channel] });
      }
      if (previous.phase !== input.phase) {
        const before = drawnLegs(previous.phase);
        const after = drawnLegs(input.phase);
        if (after === before + 1) pencilJob = { kind: 'stroke', leg: after as 1 | 2 | 3, start: now, ms: ATRIUM_MOTION_MS.stroke };
        else {
          const seat = previous.phase === 'parked' && input.phase === 'office';
          pencilJob = { kind: 'slide', from: pencil, to: pencilStop(route, input.phase), start: now, ms: seat ? ATRIUM_MOTION_MS.seat : ATRIUM_MOTION_MS.reset };
        }
      }
      if (input.square !== previous.square && input.square !== null) support = { start: now };
      if (input.contactSerial !== serial) {
        serial = input.contactSerial;
        if (input.contact === 'pressed' && input.contactNode) {
          press = { node: input.contactNode, start: now, released: null, instant: false };
        } else {
          if (press && press.released === null) press.released = now;
          if (input.contactNode && input.contact !== null) nudge = { node: input.contactNode, start: now, refused: input.contact === 'stop' };
        }
      }
    },

    sample(now) {
      const input = current;
      const running = values;
      if (!input || !running) throw new Error('the set has no state to pose');
      for (const [channel, motion] of motions) {
        const progress = Math.min(1, (now - motion.start) / motion.ms);
        running[channel] = progress >= 1 ? motion.to : motion.from + (motion.to - motion.from) * easeInOut(progress);
        if (progress >= 1) motions.delete(channel);
      }
      const at = pencilAt(now, input.phase);
      if (pencilJob && now - pencilJob.start >= pencilJob.ms) pencilJob = null;
      pencil = at.point;
      const legs = drawnLegs(input.phase);
      const drawn: [number, number, number] = [legs >= 1 ? 1 : 0, legs >= 2 ? 1 : 0, legs >= 3 ? 1 : 0];
      if (at.stroke) drawn[at.stroke.leg - 1] = at.stroke.share;

      let pressPose: SetPose['press'] = null;
      let pressing = false;
      if (press) {
        const down = press.instant ? 1 : Math.min(1, (now - press.start) / ATRIUM_MOTION_MS.press);
        const up = press.released === null ? 0 : Math.min(1, (now - press.released) / ATRIUM_MOTION_MS.press);
        if (up >= 1) press = null;
        else {
          pressPose = { node: press.node, depth: easeInOut(down) * (1 - easeInOut(up)) };
          pressing = down < 1 || press.released !== null;
        }
      }
      if (nudge && now - nudge.start >= ATRIUM_MOTION_MS.nudge) nudge = null;
      const supportShare = support ? Math.min(1, (now - support.start) / ATRIUM_MOTION_MS.support) : 1;
      if (support && supportShare >= 1) support = null;

      return {
        moving: motions.size > 0 || pencilJob !== null || pressing || nudge !== null || support !== null,
        pose: {
          channels: { ...running },
          pencil,
          drawn,
          press: pressPose,
          nudge: nudge ? { node: nudge.node, refused: nudge.refused, amount: Math.sin(Math.PI * Math.min(1, (now - nudge.start) / ATRIUM_MOTION_MS.nudge)) } : null,
          support: easeInOut(supportShare),
        },
      };
    },
  };
}
