import { LEVEL_GAZE, type Gaze, type GazeLimit } from '../gaze.ts';
import type { OutlineViewId } from './contract.ts';
import { dragLook, gazeLimitFor, OUTLINE_KEY_LOOK_RATE, turnGaze } from './stage.ts';

/**
 * Where the visitor is looking from the view the camera rests at. One instance serves the mouse,
 * a touch and the arrow keys, so all three meet the same arc and the same easing at its edge. The
 * gaze belongs to its view: a new view, or a camera in motion, starts level.
 */
export class LookControl {
  gaze: Gaze = LEVEL_GAZE;
  limit: GazeLimit;
  private view: OutlineViewId;
  private settled = true;
  private keys = { yaw: 0, pitch: 0 };

  constructor(view: OutlineViewId, aspect = 1) {
    this.view = view;
    this.limit = gazeLimitFor(view, aspect);
  }

  /** The camera's resting view and whether it has arrived there, for a canvas of this aspect. */
  rest(view: OutlineViewId, settled: boolean, aspect: number): void {
    if (view !== this.view || !settled) this.gaze = LEVEL_GAZE;
    this.view = view;
    this.settled = settled;
    this.limit = gazeLimitFor(view, aspect);
  }

  level(): void {
    this.gaze = LEVEL_GAZE;
  }

  /** A pointer dragged this many pixels: the view follows it, unless the camera is travelling. */
  drag(dx: number, dy: number): void {
    if (this.settled) this.gaze = dragLook(this.gaze, dx, dy, this.limit);
  }

  /** An arrow key went down (`held`) or came up, turning toward `yaw`, `pitch` (each -1, 0 or 1). */
  key(yaw: number, pitch: number, held: boolean): void {
    if (yaw !== 0 && (held || this.keys.yaw === yaw)) this.keys.yaw = held ? yaw : 0;
    if (pitch !== 0 && (held || this.keys.pitch === pitch)) this.keys.pitch = held ? pitch : 0;
  }

  releaseKeys(): void {
    this.keys = { yaw: 0, pitch: 0 };
  }

  /** Advances keyboard look by a frame. True while a held key still turns the view. */
  step(seconds: number): boolean {
    if (!this.settled || (this.keys.yaw === 0 && this.keys.pitch === 0)) return false;
    const turn = OUTLINE_KEY_LOOK_RATE * Math.min(0.05, Math.max(0, seconds));
    this.gaze = turnGaze(this.gaze, this.keys.yaw * turn, this.keys.pitch * turn, this.limit);
    return true;
  }
}
