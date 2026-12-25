import path from 'node:path';

// Rooms with their own lighting bake; every other space uses the shared light-inventory bake.
const ROOM_BAKES = new Map([
  ['annex-codex', { helpers: true }],
  ['great-atrium', { helpers: true }],
  ['apartment', { helpers: false }],
  ['codex-room', { helpers: false }],
]);

export function bakeScriptFor(space, root, env = process.env) {
  const room = ROOM_BAKES.get(space);
  if (!room) return { script: 'scripts/bake/bake.py', env };
  return {
    script: `scripts/blender/rooms/${space}/bake.py`,
    env: room.helpers ? { ...env, TQW_BAKE_HELPERS_DIR: path.join(root, 'scripts/bake') } : env,
  };
}
