import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bakeScriptFor } from './bake-script.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('the Codex Room bakes its practical sources with its own script', () => {
  // Its runtime light inventory is empty, so the shared bake would emit no lightmap atlas.
  assert.equal(bakeScriptFor('codex-room', root).script, 'scripts/blender/rooms/codex-room/bake.py');
});

test('every room that ships a bake script is baked with it', () => {
  const rooms = readdirSync(path.join(root, 'scripts/blender/rooms'))
    .filter(room => existsSync(path.join(root, 'scripts/blender/rooms', room, 'bake.py')));
  assert.ok(rooms.length >= 4);
  for (const room of rooms) assert.equal(bakeScriptFor(room, root).script, `scripts/blender/rooms/${room}/bake.py`, room);
});

test('spaces without a room script keep the shared bake and environment', () => {
  const env = { KEEP: '1' };
  assert.deepEqual(bakeScriptFor('corridor', root, env), { script: 'scripts/bake/bake.py', env });
  assert.equal(bakeScriptFor('great-atrium', root, env).env.TQW_BAKE_HELPERS_DIR, path.join(root, 'scripts/bake'));
  assert.equal(bakeScriptFor('apartment', root, env).env, env);
});
