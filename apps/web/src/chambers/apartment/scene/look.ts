import type { Gaze } from '../../gaze.ts';
import { dragApartmentLook, stepApartmentLook } from './stage.ts';

/** One small look controller shared by pointer drags and discrete keyboard turns. */
export class ApartmentLookControl {
  gaze: Gaze = { yaw: 0, pitch: 0 };

  drag(dx: number, dy: number): void {
    this.gaze = dragApartmentLook(this.gaze, dx, dy);
  }

  arrow(direction: 'left' | 'right'): void {
    this.gaze = stepApartmentLook(this.gaze, direction);
  }

  level(): void {
    this.gaze = { yaw: 0, pitch: 0 };
  }
}
