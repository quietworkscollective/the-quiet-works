import type { CodexRoomCue } from './types.ts';
import type { AudioCue, Feedback } from '../chambers/codex-room/model.ts';

export interface CodexRoomAudioPort {
  playCodexRoom?(cue: CodexRoomCue): void;
  stopCodexRoom?(): void;
}

export interface ScheduledCodexCue {
  readonly cue: CodexRoomCue;
  readonly atMs: number;
}

const SOUND_CUE: Readonly<Record<AudioCue, CodexRoomCue>> = {
  'brass-tick': 'brass-tick', 'cloth-creak': 'cloth-creak', 'paper-brush': 'paper-brush',
  'paper-rasp': 'paper-rasp', 'paper-tick': 'paper-tick', 'card-hinge': 'card-hinge',
  'felt-contact': 'felt-contact', 'hinge-tick': 'hinge-tick', 'linen-rasp': 'linen-rasp',
  'linen-tick': 'linen-tick', 'board-contact': 'board-contact', 'wood-tick': 'wood-tick',
  latch: 'door-latch', hinge: 'door-hinge', 'paper-tick-interface': 'paper-tick',
};

function cueTime(feedback: Feedback, cue: AudioCue, index: number): number {
  if (feedback.motionRecipeId === 'read-index') return 220;
  if (feedback.motionRecipeId === 'open-register') return index === 0 ? 0 : 240;
  if (feedback.motionRecipeId === 'close-register') {
    if (cue === 'card-hinge') return 260;
    if (cue === 'linen-rasp') return 470;
    if (cue === 'paper-brush') return 980;
    return 1440;
  }
  if (feedback.motionRecipeId.startsWith('turn-leaf-')) return 160;
  if (feedback.motionRecipeId === 'overlay-1976') return cue === 'card-hinge' ? 130 : 280;
  if (feedback.motionRecipeId === 'lift-cloth-guard') return 220;
  if (feedback.motionRecipeId === 'leave') return cue === 'latch' ? 0 : 240;
  if (feedback.occurrence !== 'first') return 60;
  return Math.min(120, index * 48 + 60);
}

export function codexRoomCueSchedule(feedback: Feedback): readonly ScheduledCodexCue[] {
  return feedback.audioCueIds.map((cue, index) => ({
    cue: feedback.verbId === 'read-comparison' && cue === 'paper-tick' ? 'card-tick' : SOUND_CUE[cue],
    atMs: cueTime(feedback, cue, index),
  })).sort((a, b) => a.atMs - b.atMs);
}

export interface CodexRoomAudioGate {
  begin(feedback: Feedback, now: number): void;
  tick(now: number, muted: boolean): void;
  cancel(): void;
  pendingCount(): number;
}

export function createCodexRoomAudioGate(port: CodexRoomAudioPort): CodexRoomAudioGate {
  let activeSerial: number | null = null;
  let startedAt = 0;
  let scheduled: readonly ScheduledCodexCue[] = [];
  let cursor = 0;

  const clearPending = (): void => {
    activeSerial = null;
    scheduled = [];
    cursor = 0;
  };
  const cancel = (): void => {
    clearPending();
    port.stopCodexRoom?.();
  };

  return {
    begin(feedback, now) {
      if (feedback.serial === activeSerial) return;
      clearPending();
      activeSerial = feedback.serial;
      startedAt = now;
      scheduled = codexRoomCueSchedule(feedback);
    },
    tick(now, muted) {
      if (muted) { cancel(); return; }
      if (activeSerial === null) return;
      while (cursor < scheduled.length && (scheduled[cursor]?.atMs ?? Number.POSITIVE_INFINITY) <= now - startedAt) {
        const event = scheduled[cursor];
        cursor += 1;
        if (event) port.playCodexRoom?.(event.cue);
      }
      if (cursor >= scheduled.length) clearPending();
    },
    cancel,
    pendingCount() { return activeSerial === null ? 0 : scheduled.length - cursor; },
  };
}
