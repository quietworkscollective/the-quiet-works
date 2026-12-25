import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hashInputs, assertSourceFresh, assertRuntimeModelFresh } from './inputs.mjs';

test('source fingerprints survive host roots and file ordering, but reject changed authored bytes', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bake-inputs-'));
  const files = ['world/wall.ts', 'world/canvas.ts', 'assets/model.glb', 'assets/image.webp', 'fonts/sign.woff2'];
  try {
    for (const host of ['mac', 'linux']) {
      for (const file of files) {
        await mkdir(path.dirname(path.join(root, host, file)), { recursive: true });
        await writeFile(path.join(root, host, file), Buffer.from([0, 255, 10, 13, 42]));
      }
    }
    const before = await hashInputs(path.join(root, 'mac'), files);
    assert.equal(await hashInputs(path.join(root, 'linux'), [...files].reverse()), before);
    const manifest = { sourceHash: before, atlases: [{ encoding: 'srgb-scale' }] };
    assert.doesNotThrow(() => assertSourceFresh('corridor', manifest, before));
    const runtimeModelHash = 'b'.repeat(64);
    assert.doesNotThrow(() => assertRuntimeModelFresh('great-atrium', { runtimeModelHash }, runtimeModelHash));
    assert.throws(() => assertRuntimeModelFresh('great-atrium', { runtimeModelHash }, 'c'.repeat(64)), /Stale great-atrium runtime model/);
    assert.throws(() => assertRuntimeModelFresh('great-atrium', {}, runtimeModelHash), /requires runtimeModelHash/);
    for (const file of files) {
      await writeFile(path.join(root, 'linux', file), Buffer.from([0, 255, 10, 13, 43]));
      const changed = await hashInputs(path.join(root, 'linux'), files);
      assert.notEqual(changed, before, file);
      assert.throws(() => assertSourceFresh('corridor', manifest, changed), /Stale corridor bake/);
      await writeFile(path.join(root, 'linux', file), Buffer.from([0, 255, 10, 13, 42]));
    }
    assert.notEqual(await hashInputs(path.join(root, 'mac'), files.slice(1)), before);
    assert.equal(await hashInputs(path.join(root, 'linux'), files), before);
    assert.throws(() => assertSourceFresh('corridor', { atlases: [] }, before), /committed=missing/);
    assert.throws(() => assertSourceFresh('corridor', { sourceHash: before, atlases: [{}] }, before), /Stale/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('room source lists exclude generated files and detect added modules', async () => {
  const { sourceInputs } = await import('./inputs.mjs');
  const root = await mkdtemp(path.join(tmpdir(), 'bake-source-list-'));
  const files = [
    'pnpm-lock.yaml', 'apps/web/src/main.tsx', 'apps/web/src/App.tsx',
    'apps/web/bake.html',
    'apps/web/src/environment.ts', 'apps/web/src/routes.ts', 'apps/web/src/pageScroll.ts',
    'apps/web/src/sceneFrame.ts', 'apps/web/src/timing.ts', 'apps/web/src/chambers/registry.ts',
    'apps/web/src/chambers/certification-office/door.ts', 'packages/ui/src/contextualCues.ts',
    'apps/web/src/baked/contract.ts', 'apps/web/src/baked/BakedSpace.tsx', 'apps/web/src/baked/lights.ts',
    'apps/web/src/assets/model.glb', 'apps/web/src/audio/music/space.ts',
    'apps/web/src/bake/export.ts', 'apps/web/src/firstPerson/three.ts',
    'apps/web/src/look/index.ts', 'packages/engine/src/index.ts',
    'scripts/bake/bake.py', 'apps/web/src/corridor/world/wall.ts',
    'scripts/blender/doors/outline-room/build.py', 'apps/web/src/assets/outline-door.glb.gz',
    'apps/web/src/chambers/annex-codex/contract.ts',
    'apps/web/src/chambers/annex-codex/scene.tsx',
    'apps/web/src/chambers/annex-codex/index.ts',
    'apps/web/src/chambers/annex-codex/door.ts',
    'apps/web/src/chambers/annex-codex/entry.tsx',
    'apps/web/src/chambers/annex-codex/Chamber.tsx',
    'scripts/blender/rooms/annex-codex/build.py',
    'scripts/blender/rooms/annex-codex/bake.py',
    'scripts/blender/rooms/annex-codex/README.md',
    'apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz',
    'apps/web/src/chambers/annex-codex/assets/outline-room-runtime.glb.gz',
    'apps/web/src/chambers/annex-codex/assets/DRACO-APACHE-2.0.txt',
    'apps/web/src/chambers/great-atrium/door.ts',
    'apps/web/src/chambers/great-atrium/rig.json',
    'apps/web/src/chambers/great-atrium/rig.test.ts',
    'apps/web/src/chambers/great-atrium/contract.ts',
    'apps/web/src/chambers/great-atrium/model.ts',
    'apps/web/src/chambers/great-atrium/assets/great-atrium.glb.gz',
    'apps/web/src/chambers/great-atrium/assets/great-atrium-runtime.glb.gz',
    'scripts/blender/rooms/great-atrium/build.py',
    'scripts/blender/rooms/great-atrium/bake.py',
    'scripts/blender/rooms/great-atrium/README.md',
    'apps/web/src/baked/assets/annex-codex-geometry-0.json',
    'apps/web/src/baked/assets/annex-codex-0.webp',
    'apps/web/src/baked/assets/annex-codex.manifest.json',
    'apps/web/src/baked/assets/annex-codex.ts',
    'apps/web/src/chambers/exchange/door.ts',
    'apps/web/src/chambers/exchange/scene/ExchangeScene.tsx',
    'scripts/blender/rooms/exchange/build.py',
    'scripts/blender/props/propkit/bake.py',
    'scripts/blender/props/optimise.ts',
    'apps/web/src/chambers/exchange/assets/exchange.glb',
    'apps/web/src/chambers/exchange/assets/exchange.glb.gz',
    'apps/web/src/chambers/apartment/scene/ApartmentScene.tsx',
    'apps/web/src/chambers/apartment/door.ts',
    'apps/web/src/chambers/apartment/rig.json',
    'apps/web/src/chambers/apartment/scene/rig-types.ts',
    'scripts/blender/rooms/apartment/build.py',
    'scripts/blender/props/propkit/__init__.py',
    'scripts/blender/props/propkit/bake.py',
    'scripts/blender/props/propkit/mats.py',
    'scripts/blender/rooms/apartment/bake.py',
    'scripts/blender/rooms/apartment/lettering.py',
    'scripts/blender/rooms/apartment/IBMPlexSans.ttf',
    'scripts/blender/rooms/apartment/OFL.txt',
    'apps/web/src/chambers/apartment/assets/apartment.glb.gz',
    'apps/web/src/chambers/apartment/assets/apartment-runtime.glb.gz',
    'apps/web/src/chambers/apartment/assets/apartment-lettering.png',
    'apps/web/src/chambers/apartment/assets/atlas-apartment-room-base.webp',
    'apps/web/src/chambers/apartment/assets/atlas-apartment-room-orm.webp',
    'apps/web/src/chambers/apartment/assets/atlas-apartment-fittings-base.webp',
    'apps/web/src/chambers/apartment/assets/atlas-apartment-fittings-orm.webp',
    'apps/web/src/chambers/tomorrow-engine/scene/TomorrowScene.tsx',
    'apps/web/src/chambers/tomorrow-engine/door.ts',
    'apps/web/src/chambers/tomorrow-engine/assets/tomorrow-engine.glb',
    'apps/web/src/chambers/tomorrow-engine/assets/tomorrow-engine.glb.gz',
    'scripts/blender/rooms/tomorrow-engine/build.py',
    'scripts/blender/rooms/tomorrow-engine/run.ts',
    'apps/web/node_modules/@fontsource/test/latin.css',
    'apps/web/node_modules/@fontsource/test/files/sign.woff2',
    'apps/web/src/chambers/codex-room/door.ts',
    'apps/web/src/chambers/codex-room/contract.ts',
    'apps/web/src/chambers/codex-room/rig.json',
    'apps/web/src/chambers/codex-room/assets/codex-room.glb.gz',
    'apps/web/src/chambers/codex-room/assets/codex-room-runtime.glb.gz',
    'apps/web/src/chambers/codex-room/assets/codex-room-architecture.webp',
    'apps/web/src/chambers/codex-room/assets/codex-room-bench.webp',
    'apps/web/src/chambers/codex-room/assets/codex-room-working.webp',
    'apps/web/src/chambers/codex-room/assets/codex-room-textiles.webp',
    'apps/web/src/chambers/codex-room/assets/codex-room-fittings.webp',
    'apps/web/src/chambers/codex-room/scene/rig-types.ts',
    'scripts/blender/rooms/codex-room/build.py',
    'scripts/blender/rooms/codex-room/bake.py',
    'scripts/blender/rooms/codex-room/lettering.py',
    'scripts/blender/rooms/codex-room/README.md',
  ];
  const put = async (file, value = 'authored') => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), value);
  };
  try {
    for (const file of files) await put(file);
    await put('apps/web/bake.html');
    await put('apps/web/src/main.tsx', "import '@fontsource/test/latin.css';");
    await put('apps/web/node_modules/@fontsource/test/latin.css', "src: url('./files/sign.woff2');");
    const before = await sourceInputs(root, 'corridor');
    const office = await sourceInputs(root, 'office');
    const annexCodex = await sourceInputs(root, 'annex-codex');
    const greatAtrium = await sourceInputs(root, 'great-atrium');
    const exchange = await sourceInputs(root, 'exchange');
    const apartment = await sourceInputs(root, 'apartment');
    const tomorrow = await sourceInputs(root, 'tomorrow-engine');
    const codex = await sourceInputs(root, 'codex-room');
    for (const [space, input] of [['corridor', before], ['office', office], ['annex-codex', annexCodex], ['great-atrium', greatAtrium], ['exchange', exchange], ['apartment', apartment], ['tomorrow-engine', tomorrow], ['codex-room', codex]]) {
      assert.ok(input.files.includes('apps/web/bake.html'), `${space} includes the bake entry in its freshness inputs`);
    }
    for (const file of [
      'apps/web/src/chambers/annex-codex/contract.ts',
      'apps/web/src/chambers/annex-codex/scene.tsx',
      'apps/web/src/chambers/annex-codex/index.ts',
      'apps/web/src/chambers/annex-codex/entry.tsx',
      'apps/web/src/chambers/annex-codex/Chamber.tsx',
      'scripts/blender/rooms/annex-codex/build.py',
      'scripts/blender/rooms/annex-codex/bake.py',
      'apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz',
    ]) assert.ok(annexCodex.files.includes(file), file);
    for (const file of [
      'apps/web/src/baked/BakedSpace.tsx',
      'apps/web/src/chambers/great-atrium/rig.json',
      'apps/web/src/chambers/great-atrium/contract.ts',
      'apps/web/src/chambers/great-atrium/model.ts',
      'scripts/blender/rooms/great-atrium/build.py',
      'scripts/blender/rooms/great-atrium/bake.py',
      'apps/web/src/chambers/great-atrium/assets/great-atrium.glb.gz',
    ]) assert.ok(greatAtrium.files.includes(file), file);
    for (const file of [
      'apps/web/src/chambers/great-atrium/rig.test.ts',
      'apps/web/src/chambers/great-atrium/assets/great-atrium-runtime.glb.gz',
    ]) assert.ok(!greatAtrium.files.includes(file), `${file} is generated or test-only input`);
    for (const file of [
      'apps/web/src/baked/assets/annex-codex-geometry-0.json',
      'apps/web/src/baked/assets/annex-codex-0.webp',
      'apps/web/src/baked/assets/annex-codex.manifest.json',
      'apps/web/src/baked/assets/annex-codex.ts',
      'apps/web/src/chambers/annex-codex/assets/outline-room-runtime.glb.gz',
      'apps/web/src/chambers/annex-codex/assets/DRACO-APACHE-2.0.txt',
    ]) assert.ok(!annexCodex.files.includes(file), `${file} is generated output, not a bake input`);
    await put('apps/web/src/baked/assets/annex-codex-geometry-0.json', 'changed generated geometry');
    await put('apps/web/src/chambers/annex-codex/assets/outline-room-runtime.glb.gz', 'changed generated runtime model');
    await put('apps/web/src/chambers/annex-codex/assets/DRACO-APACHE-2.0.txt', 'changed decoder license');
    assert.equal((await sourceInputs(root, 'annex-codex')).hash, annexCodex.hash, 'generated bake outputs do not make the bake stale');
    await put('apps/web/src/chambers/great-atrium/assets/great-atrium-runtime.glb.gz', 'changed generated runtime model');
    assert.equal((await sourceInputs(root, 'great-atrium')).hash, greatAtrium.hash, 'the runtime model hash is verified separately');
    await put('apps/web/src/chambers/apartment/assets/apartment-runtime.glb.gz', 'changed generated runtime model');
    assert.equal((await sourceInputs(root, 'apartment')).hash, apartment.hash, 'the runtime model hash is verified separately');
    assert.ok(before.files.includes('scripts/blender/doors/outline-room/build.py'));
    assert.ok(before.files.includes('apps/web/src/assets/outline-door.glb.gz'));
    for (const [space, input] of [['corridor', before], ['office', office], ['exchange', exchange]]) {
      assert.ok(!input.files.includes('apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz'), `${space} excludes the Outline Room source model`);
    }
    for (const [space, input] of [['office', office], ['annex-codex', annexCodex], ['exchange', exchange]]) {
      assert.ok(!input.files.includes('scripts/blender/doors/outline-room/build.py'), `${space} excludes the Annex door source`);
      assert.ok(!input.files.includes('apps/web/src/assets/outline-door.glb.gz'), `${space} excludes the Annex door model`);
    }
    const nonAnnexHashes = [before.hash, office.hash, exchange.hash];
    await put('apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz', 'new source model bytes');
    assert.notEqual((await sourceInputs(root, 'annex-codex')).hash, annexCodex.hash);
    assert.deepEqual(
      [(await sourceInputs(root, 'corridor')).hash, (await sourceInputs(root, 'office')).hash, (await sourceInputs(root, 'exchange')).hash],
      nonAnnexHashes,
      'a rebuilt Outline Room model changes only its own route fingerprint',
    );
    await put('apps/web/src/chambers/annex-codex/assets/outline-room.glb.gz');
    assert.deepEqual(await sourceInputs(root, 'annex-codex'), annexCodex);
    const nonAtriumHashes = [before.hash, office.hash, annexCodex.hash, exchange.hash];
    await put('apps/web/src/chambers/great-atrium/assets/great-atrium.glb.gz', 'new source model bytes');
    assert.notEqual((await sourceInputs(root, 'great-atrium')).hash, greatAtrium.hash);
    assert.deepEqual(
      [(await sourceInputs(root, 'corridor')).hash, (await sourceInputs(root, 'office')).hash,
        (await sourceInputs(root, 'annex-codex')).hash, (await sourceInputs(root, 'exchange')).hash],
      nonAtriumHashes,
      'a rebuilt Great Atrium model changes only its own room fingerprint',
    );
    await put('apps/web/src/chambers/great-atrium/assets/great-atrium.glb.gz');
    assert.deepEqual(await sourceInputs(root, 'great-atrium'), greatAtrium);
    const corridorBeforeDoorEdit = before.hash;
    await put('scripts/blender/doors/outline-room/build.py', 'changed door authoring source');
    assert.notEqual((await sourceInputs(root, 'corridor')).hash, corridorBeforeDoorEdit);
    for (const [space, original] of [['office', office], ['annex-codex', annexCodex], ['exchange', exchange]])
      assert.equal((await sourceInputs(root, space)).hash, original.hash, `${space} should not include the Outline Room door source`);
    await put('scripts/blender/doors/outline-room/build.py');
    assert.deepEqual(await sourceInputs(root, 'corridor'), before);
    for (const file of [
      'apps/web/src/chambers/exchange/scene/ExchangeScene.tsx',
      'scripts/blender/rooms/exchange/build.py',
      'scripts/blender/props/propkit/bake.py',
      'scripts/blender/props/optimise.ts',
      'apps/web/src/chambers/exchange/assets/exchange.glb',
      'apps/web/src/chambers/exchange/assets/exchange.glb.gz',
    ]) assert.ok(exchange.files.includes(file), file);
    for (const file of [
      'apps/web/src/chambers/apartment/scene/ApartmentScene.tsx',
      'apps/web/src/chambers/apartment/rig.json',
      'apps/web/src/chambers/apartment/scene/rig-types.ts',
      'scripts/blender/rooms/apartment/build.py',
      'scripts/blender/props/propkit/__init__.py',
      'scripts/blender/props/propkit/bake.py',
      'scripts/blender/props/propkit/mats.py',
      'scripts/blender/rooms/apartment/bake.py',
      'scripts/blender/rooms/apartment/lettering.py',
      'apps/web/src/chambers/apartment/assets/apartment.glb.gz',
      'apps/web/src/chambers/apartment/assets/apartment-lettering.png',
    ]) assert.ok(apartment.files.includes(file), file);
    assert.ok(!apartment.files.includes('apps/web/src/chambers/apartment/assets/apartment-runtime.glb.gz'));
    assert.ok(!apartment.files.includes('apps/web/src/chambers/apartment/assets/apartment.glb'));
    for (const file of [
      'apps/web/src/chambers/tomorrow-engine/scene/TomorrowScene.tsx',
      'scripts/blender/rooms/tomorrow-engine/build.py',
      'scripts/blender/rooms/tomorrow-engine/run.ts',
      'apps/web/src/chambers/tomorrow-engine/assets/tomorrow-engine.glb',
      'apps/web/src/chambers/tomorrow-engine/assets/tomorrow-engine.glb.gz',
    ]) assert.ok(tomorrow.files.includes(file), file);
    for (const file of [
      'apps/web/src/chambers/codex-room/contract.ts',
      'apps/web/src/chambers/codex-room/rig.json',
      'apps/web/src/chambers/codex-room/assets/codex-room.glb.gz',
      'apps/web/src/chambers/codex-room/assets/codex-room-architecture.webp',
      'apps/web/src/chambers/codex-room/assets/codex-room-bench.webp',
      'apps/web/src/chambers/codex-room/assets/codex-room-working.webp',
      'apps/web/src/chambers/codex-room/assets/codex-room-textiles.webp',
      'apps/web/src/chambers/codex-room/assets/codex-room-fittings.webp',
      'scripts/blender/rooms/codex-room/build.py',
      'scripts/blender/rooms/codex-room/bake.py',
      'scripts/blender/rooms/codex-room/lettering.py',
    ]) assert.ok(codex.files.includes(file), file);
    assert.ok(!codex.files.includes('apps/web/src/chambers/codex-room/assets/codex-room-runtime.glb.gz'));
    await put('apps/web/src/chambers/codex-room/assets/codex-room-runtime.glb.gz', 'changed generated runtime model');
    assert.equal((await sourceInputs(root, 'codex-room')).hash, codex.hash, 'the runtime model hash is verified separately');
    await put('apps/web/src/chambers/codex-room/assets/codex-room.glb.gz', 'changed source model bytes');
    assert.notEqual((await sourceInputs(root, 'codex-room')).hash, codex.hash);
    await put('apps/web/src/chambers/codex-room/assets/codex-room.glb.gz');
    assert.deepEqual(await sourceInputs(root, 'codex-room'), codex);
    await put('scripts/blender/rooms/codex-room/build.py', 'changed Codex generator');
    assert.notEqual((await sourceInputs(root, 'codex-room')).hash, codex.hash);
    await put('scripts/blender/rooms/codex-room/build.py');
    assert.deepEqual(await sourceInputs(root, 'codex-room'), codex);
    await put('scripts/blender/rooms/exchange/build.py', 'changed authored source');
    const exchangeChanged = await sourceInputs(root, 'exchange');
    assert.notEqual(exchangeChanged.hash, exchange.hash);
    for (const [space, original] of [['corridor', before], ['office', office], ['annex-codex', annexCodex]])
      assert.equal((await sourceInputs(root, space)).hash, original.hash, `${space} should not include the Exchange Blender source`);
    await put('scripts/blender/rooms/exchange/build.py');
    assert.deepEqual(await sourceInputs(root, 'exchange'), exchange);
    await put('scripts/blender/props/propkit/bake.py', 'changed shared atlas packer');
    assert.notEqual((await sourceInputs(root, 'exchange')).hash, exchange.hash);
    for (const [space, original] of [['corridor', before], ['office', office], ['annex-codex', annexCodex]])
      assert.equal((await sourceInputs(root, space)).hash, original.hash, `${space} should not include Exchange Blender helpers`);
    await put('scripts/blender/props/propkit/bake.py');
    assert.deepEqual(await sourceInputs(root, 'exchange'), exchange);
    for (const file of ['scripts/bake/__pycache__/cached.pyc', 'scripts/bake/__pycache__/generated.py', 'scripts/bake/compiled.pyc', 'apps/web/src/corridor/.DS_Store', 'apps/web/src/corridor/world/wall.test.ts']) await put(file);
    assert.deepEqual(await sourceInputs(root, 'corridor'), before);
    await put('apps/web/src/corridor/world/new-wall.ts');
    const added = await sourceInputs(root, 'corridor');
    assert.notEqual(added.hash, before.hash);
    assert.ok(added.files.includes('apps/web/src/corridor/world/new-wall.ts'));
    assert.ok(added.files.includes('apps/web/node_modules/@fontsource/test/files/sign.woff2'));
    await rm(path.join(root, 'apps/web/src/corridor/world/new-wall.ts'));
    assert.deepEqual(await sourceInputs(root, 'corridor'), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
