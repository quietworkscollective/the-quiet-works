import { describe, expect, it, vi } from 'vitest';
import type { Feedback } from '../chambers/codex-room/model.ts';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { createCodexRoomAudioGate } from './codexRoom.ts';

function feedback(serial: number, id: Feedback['id'], verbId: Feedback['verbId'], audioCueIds: Feedback['audioCueIds']): Feedback {
  return {
    serial, id, verbId, nodeIds: [], motionRecipeId: id, audioCueIds, occurrence: 'first',
    priorSettledPose: initialCodexRoomSnapshot(),
  };
}

describe('Codex Room sound gate', () => {
  it('aligns contact cues to the reducer motion plan', () => {
    const playCodexRoom = vi.fn();
    const gate = createCodexRoomAudioGate({ playCodexRoom });
    gate.begin(feedback(1, 'read-index', 'read-index', ['brass-tick']), 100);
    gate.tick(319, false);
    expect(playCodexRoom).not.toHaveBeenCalled();
    gate.tick(320, false);
    expect(playCodexRoom).toHaveBeenCalledExactlyOnceWith('brass-tick');
    gate.cancel();
  });

  it('cancels every future cue when a newer reducer feedback interrupts the motion', () => {
    const playCodexRoom = vi.fn();
    const gate = createCodexRoomAudioGate({ playCodexRoom });
    gate.begin(feedback(1, 'open-register', 'open-register', ['cloth-creak', 'paper-brush']), 0);
    gate.tick(1, false);
    expect(playCodexRoom).toHaveBeenCalledExactlyOnceWith('cloth-creak');
    gate.begin(feedback(2, 'leave', 'leave', ['latch', 'hinge']), 100);
    gate.tick(340, false);
    expect(playCodexRoom.mock.calls.map(([cue]) => cue)).toEqual(['cloth-creak', 'door-latch', 'door-hinge']);
    gate.cancel();
  });

  it('cancels pending room cues when sound is muted and remains cancelled on exit', () => {
    const playCodexRoom = vi.fn();
    const gate = createCodexRoomAudioGate({ playCodexRoom });
    gate.begin(feedback(1, 'open-register', 'open-register', ['cloth-creak', 'paper-brush']), 0);
    gate.tick(0, false);
    gate.tick(10, true);
    gate.tick(2_000, false);
    gate.cancel();
    expect(playCodexRoom).toHaveBeenCalledExactlyOnceWith('cloth-creak');
    expect(gate.pendingCount()).toBe(0);
  });

  it('plays the immediate Leave contact before exit cancels the remaining room cues', () => {
    const playCodexRoom = vi.fn();
    const gate = createCodexRoomAudioGate({ playCodexRoom });
    gate.begin(feedback(1, 'leave', 'leave', ['latch', 'hinge']), 100);
    gate.tick(100, false);
    gate.cancel();
    gate.tick(1_000, false);
    expect(playCodexRoom).toHaveBeenCalledExactlyOnceWith('door-latch');
    expect(gate.pendingCount()).toBe(0);
  });

  it('stops an already-playing room cue when the room gate is cancelled', () => {
    let playing = false;
    const gate = createCodexRoomAudioGate({
      playCodexRoom: () => { playing = true; },
      stopCodexRoom: () => { playing = false; },
    });
    gate.begin(feedback(1, 'open-register', 'open-register', ['cloth-creak', 'paper-brush']), 0);
    gate.tick(0, false);
    expect(playing).toBe(true);
    gate.cancel();
    expect(playing).toBe(false);
  });
});
