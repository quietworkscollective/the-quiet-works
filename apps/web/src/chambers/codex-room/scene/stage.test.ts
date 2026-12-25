import { describe, expect, it } from 'vitest';
import rigSource from '../rig.json';
import { initialState, step, type CodexRoomState } from '../model.ts';
import { cameraPoseFor, dragCodexLook, escapeActionsFor, stepCodexLook } from './stage.ts';
import type { CodexRoomRig } from './rig-types.ts';

describe('Codex Room gaze and Escape', () => {
  it('turns a full phone drag through the complete station arc', () => {
    expect(dragCodexLook({ yaw: 0, pitch: 0 }, 390, 0).yaw).toBeCloseTo(Math.PI / 2, 4);
    expect(dragCodexLook({ yaw: 0, pitch: 0 }, -390, 0).yaw).toBeCloseTo(-Math.PI / 2, 4);
  });

  it('moves keyboard gaze in 15 degree increments and holds the 90 degree limit', () => {
    const right = stepCodexLook({ yaw: 0, pitch: 0 }, 'right');
    expect(right.yaw).toBeCloseTo(Math.PI / 12, 6);
    expect(stepCodexLook({ yaw: Math.PI / 2, pitch: 0 }, 'right').yaw).toBe(Math.PI / 2);
  });

  it('frames the phone Index station with the authored arrival camera', () => {
    const rig = rigSource as unknown as CodexRoomRig;
    const pose = cameraPoseFor(rig, initialState(), 'phone', { yaw: 0, pitch: 0 });

    expect(pose.position).toEqual(rig.cameras.arrival!.phone.position);
    expect(pose.target).toEqual(rig.cameras.arrival!.phone.target);
  });

  it('closes a sheet without changing its frame, and clears gaze before a station-wide Escape', () => {
    const sheetState = { ...initialState(), frame: 'index-evidence' as const, yaw: 0.3, sheet: { kind: 'objects' as const } };
    expect(escapeActionsFor(sheetState)).toEqual([{ type: 'escape' }]);
    const aimedState = { ...initialState(), frame: 'fit-register' as const, yaw: 0.3 };
    expect(escapeActionsFor(aimedState)).toEqual([{ type: 'look', yaw: 0 }, { type: 'escape' }]);
    let escaped: CodexRoomState = aimedState;
    for (const action of escapeActionsFor(aimedState)) escaped = step(escaped, action).state;
    expect(escaped).toMatchObject({ frame: 'index', yaw: 0 });
  });
});
