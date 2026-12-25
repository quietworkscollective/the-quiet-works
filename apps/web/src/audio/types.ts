import type { ChamberId, Cue, SpineCue } from '@tqw/engine';
import type { GreatAtriumCue } from './greatAtrium.ts';
import type { ApartmentFeedback } from '../chambers/apartment/model.ts';

/** Material cues exposed by the shared sound desk to the Codex Room lane. */
export type CodexRoomCue =
  | 'brass-tick'
  | 'cloth-creak'
  | 'paper-brush'
  | 'paper-rasp'
  | 'paper-tick'
  | 'card-hinge'
  | 'felt-contact'
  | 'card-tick'
  | 'hinge-tick'
  | 'linen-rasp'
  | 'linen-tick'
  | 'board-contact'
  | 'wood-tick'
  | 'door-latch'
  | 'door-hinge';

/** Where the visitor is, for room tone: the corridor (and lobby) or inside a chamber. */
export type SoundRoom = 'corridor' | ChamberId;

/**
 * Runtime sound. Procedural Web Audio only: no files, no network.
 *
 * Contract: no AudioContext exists until `unlock()` is called from inside a deliberate user
 * gesture handler (pointer/key/click). `unlock()` is idempotent and does nothing while muted.
 */
export interface SoundDesk {
  unlock(): void;
  setMuted(muted: boolean): void;
  /** Schedule the sound for one engine cue, honouring `TIMING`. No-op before unlock or while muted. */
  play(cue: Cue): void;
  /** Atrium furniture cues use its local contact vocabulary and the shared procedural voices. */
  playAtrium?(cue: GreatAtriumCue): void;
  /** Apartment cues are supplied by the reducer's immutable action feedback descriptor. */
  playApartment?(feedback: ApartmentFeedback): void;
  /** Codex material contacts use the shared procedural voices; timing stays with its motion plan. */
  playCodexRoom?(cue: CodexRoomCue): void;
  /** Stop active Codex material voices when its room-owned audio gate closes. */
  stopCodexRoom?(): void;
  /** Spine sounds: a door opening or rattling, the board, a door closing behind the visitor. */
  playSpine(cue: SpineCue): void;
  /** Footsteps follow walking speed in metres per second; 0 stops them. No-op before unlock. */
  setWalk(speedMps: number): void;
  /**
   * Crossfade the room tone to `room`. Each room has its own; the office's hum belongs to the
   * office only. The desk remembers the room before unlock and starts in it.
   */
  setRoom(room: SoundRoom): void;
  /** Stop all sources and close the context. The desk is unusable afterwards. */
  dispose(): void;
}
