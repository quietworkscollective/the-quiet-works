import { describe, expect, it } from 'vitest';
import { codexRoomBakeReady } from './bake-ready.ts';

describe('Codex Room bake readiness', () => {
  it('accepts the development workbench with bake=off and no baked atlas', () => {
    expect(codexRoomBakeReady(undefined, true, '?quality=high&bake=off')).toBe(true);
  });

  it('still requires the baked atlas outside the development workbench', () => {
    expect(codexRoomBakeReady(undefined, false, '?bake=off')).toBe(false);
    expect(codexRoomBakeReady('codex-room', false, '')).toBe(true);
  });
});
