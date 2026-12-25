import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  INITIAL_DOWNLOAD_BUDGET_BYTES,
  ROOM_ROUTE_BUDGET_BYTES,
  ANNEX_CODEX_COLD_TARGET_BYTES,
  GREAT_ATRIUM_COLD_TARGET_BYTES,
  APARTMENT_COLD_TARGET_BYTES,
  ANNEX_CODEX_COLD_ALLOWANCES_BYTES,
  SHARED_MEDIA_BUDGET_BYTES,
  WHOLE_BUILD_BUDGET_BYTES,
  budgetWarnings,
  budgetViolations,
  budgetTargets,
  measureAssetBudgets,
} from '../apps/web/scripts/asset-budgets.mjs';

const APARTMENT_INLINE_GZIP = 'data:application/gzip;base64,';
const APARTMENT_ROOM_SCRIPT = `const model = "${APARTMENT_INLINE_GZIP}H4sIAAAA"; const rig = { modelNodes: {}, runtimeLights: [] }; export { model, rig };`;
const APARTMENT_BAKE_SCRIPT = `const geometry0 = "${APARTMENT_INLINE_GZIP}H4sIAAAA"; export { geometry0 };`;

const CODEX_ROOM_SCRIPT = `const model = "${APARTMENT_INLINE_GZIP}H4sIAAAA"; const rig = { modelNodes: {}, movingAtlas: {} }; export { model, rig };`;
const CODEX_ROOM_MATERIALS = ['architecture', 'bench', 'fittings', 'textiles', 'working'];

const recordsManifest = JSON.parse(readFileSync(new URL('../apps/web/src/audio/music/records/manifest.json', import.meta.url), 'utf8'));

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tqw-asset-budget-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, 'dist');
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  mkdirSync(path.join(dist, '.vite'), { recursive: true });
  const write = (relative, contents) => {
    const target = path.join(dist, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, contents);
  };

  const document = '<link rel="stylesheet" href="/assets/site.css"><script type="module" src="/assets/main.js"></script>';
  write('index.html', document);
  write('outline-room/index.html', document);
  write('certification-office/index.html', document);
  write('great-atrium/index.html', document);
  write('apartment/index.html', document);
  write('codex-room/index.html', document);
  write('assets/site.css', "@font-face{font-family:fixture;src:url('/assets/site.woff2')}body{background-image:url('/assets/startup.webp')}");
  write('assets/site.woff2', 'startup font');
  write('assets/startup.webp', 'startup media');
  write('assets/main.js', 'import("./CorridorScene-test.js");');
  write('assets/CorridorScene-test.js', 'import("./corridor-test.js"); export const corridor = true;');
  write('assets/corridor-test.js', 'export const corridorRuntime = true;');
  write('assets/corridor-geometry-1-test.js', 'export const deferredGeometry = true;');
  write('assets/office-test.js', 'export const office = true;');
  write('assets/office-scene-test.js', 'export const officeScene = true;');
  write('assets/baked-space-test.js', 'export const bakedSpace = true;');
  write('assets/annex-codex-test.js', 'export const annexCodex = true;');
  write('assets/exchange-test.js', 'export const exchange = true;');
  write('assets/exchange-scene-test.js', 'export const exchangeScene = true;');
  write('assets/exchange-bake-test.js', 'export const exchangeBake = true;');
  write('assets/exchange-model-test.js', 'export const exchangeModel = true;');
  write('assets/office-bake-test.js', 'export const officeBake = true;');
  write('assets/outline-room-runtime-test.js', 'export const outlineRoomRuntime = true;');
  write('assets/annex-codex-bake-test.js', 'export const annexCodexBake = true;');
  write('assets/great-atrium-room-test.js', 'export const greatAtrium = true;');
  write('assets/great-atrium-chamber-test.js', 'export const greatAtriumChamber = true;');
  write('assets/great-atrium-scene-test.js', 'export const greatAtriumScene = true;');
  write('assets/great-atrium-draco-decoder-test.js', 'export const dracoDecoder = true;');
  write('assets/great-atrium-bake-test.js', 'export const greatAtriumBake = true;');
  write('assets/great-atrium-geometry-0-test.js', 'export const geometry = [];');
  write('assets/great-atrium-manifest-test.js', 'export const bakeManifest = {};');
  // Mirrors the real Vite output: the runtime model and rig are inlined into the room script, and the
  // geometry slices into the bake script, so neither has its own manifest entry.
  write('assets/apartment-room-test.js', `${APARTMENT_ROOM_SCRIPT}`);
  write('assets/apartment-decoder-test.js', 'export const decoder = true;');
  write('assets/apartment-bake-test.js', `${APARTMENT_BAKE_SCRIPT}`);
  write('assets/atlas-apartment-room-base-test.webp', 'Apartment material atlas');
  write('assets/apartment-lettering-test.png', 'Apartment lettering');
  write('assets/office-model-test.js', 'export const officeModel = true;');
  write('assets/codex-room-entry-test.js', CODEX_ROOM_SCRIPT);
  write('assets/codex-room-bake-test.js', APARTMENT_BAKE_SCRIPT);
  for (const name of [...CODEX_ROOM_MATERIALS, 0, 1]) write(`assets/codex-room-${name}-test.webp`, `Codex Room ${name}`);
  write('assets/office-map.webp', 'office bake map');
  write('assets/annex-codex-map.webp', 'Annex bake map');
  write('assets/great-atrium-0-atlas.webp', 'Great Atrium bake atlas');
  write('assets/apartment-atlas-0.webp', 'Apartment baked atlas and lightmap');
  write('assets/exchange-map.webp', 'Exchange bake map');
  write('assets/office-model.glb', 'interaction-time office prop');
  write('assets/cart-tool-green.js', 'office-selected shared catalogue model');
  write('assets/unrelated-original.js', 'unselected global catalogue model');
  write('assets/concrete-albedo.js', 'office-selected surface module');
  write('assets/concrete-albedo.webp', 'office-selected surface bytes');
  write('assets/exchange-model.glb', 'interaction-time Exchange model');
  write('assets/great-atrium-runtime.glb.gz', 'Great Atrium runtime model');
  write('assets/great-atrium-rig.json', '{"schemaVersion":1}');

  const manifest = {
    'src/corridor/CorridorScene.tsx': { file: 'assets/CorridorScene-test.js', isDynamicEntry: true, imports: [], dynamicImports: [] },
    'src/chambers/certification-office/index.ts': { file: 'assets/office-test.js', isDynamicEntry: true, imports: [], dynamicImports: ['src/chambers/certification-office/scene/OfficeScene.tsx'] },
    'src/chambers/certification-office/scene/OfficeScene.tsx': { file: 'assets/office-scene-test.js', imports: ['src/baked/BakedSpace.tsx'], dynamicImports: [
      'src/chambers/certification-office/scene/lazyProps.ts',
      'src/assets/models/cart-tool-green.glb?url&inline',
      'src/assets/original/trophy-cup-tall.glb?url&inline',
      'src/assets/surfaces/concrete-albedo.webp?url',
    ] },
    'src/chambers/annex-codex/index.ts': { file: 'assets/annex-codex-test.js', isDynamicEntry: true, imports: ['src/baked/BakedSpace.tsx'], dynamicImports: ['src/chambers/annex-codex/Chamber.tsx'] },
    'src/chambers/exchange/index.ts': { file: 'assets/exchange-test.js', isDynamicEntry: true, imports: [], dynamicImports: ['src/chambers/exchange/scene/ExchangeScene.tsx'] },
    'src/chambers/exchange/scene/ExchangeScene.tsx': { file: 'assets/exchange-scene-test.js', imports: ['src/baked/BakedSpace.tsx'], dynamicImports: ['src/chambers/exchange/scene/lazyModel.ts'] },
    'src/chambers/great-atrium/index.ts': { file: 'assets/great-atrium-room-test.js', isDynamicEntry: true, imports: ['index.html'], assets: ['assets/great-atrium-runtime.glb.gz', 'assets/great-atrium-rig.json'], dynamicImports: ['src/chambers/great-atrium/Chamber.tsx'] },
    'src/chambers/great-atrium/Chamber.tsx': { file: 'assets/great-atrium-chamber-test.js', imports: ['src/baked/BakedSpace.tsx'], dynamicImports: ['src/chambers/great-atrium/scene/scene.tsx'] },
    'src/chambers/great-atrium/scene/scene.tsx': { file: 'assets/great-atrium-scene-test.js', imports: [], dynamicImports: ['src/chambers/great-atrium/scene/dracoDecoder.ts'] },
    'src/chambers/great-atrium/scene/dracoDecoder.ts': { file: 'assets/great-atrium-draco-decoder-test.js' },
    'src/chambers/apartment/index.ts': { file: 'assets/apartment-room-test.js', isDynamicEntry: true, imports: ['index.html', 'src/baked/BakedSpace.tsx', 'src/chambers/apartment/scene/decoder.ts'], assets: ['assets/atlas-apartment-room-base-test.webp', 'assets/apartment-lettering-test.png'] },
    'src/chambers/apartment/scene/decoder.ts': { file: 'assets/apartment-decoder-test.js' },
    'src/chambers/codex-room/index.ts': { file: 'assets/codex-room-entry-test.js', isDynamicEntry: true, imports: ['src/baked/BakedSpace.tsx'], assets: CODEX_ROOM_MATERIALS.map(name => `assets/codex-room-${name}-test.webp`) },
    'src/baked/assets/codex-room.ts': { file: 'assets/codex-room-bake-test.js', css: [], assets: ['assets/codex-room-0-test.webp', 'assets/codex-room-1-test.webp'], imports: [], dynamicImports: [] },
    'src/baked/BakedSpace.tsx': { file: 'assets/baked-space-test.js', imports: [], dynamicImports: ['src/baked/assets/codex-room.ts', 'src/baked/assets/office.ts', 'src/baked/assets/exchange.ts', 'src/baked/assets/great-atrium.ts', 'src/baked/assets/apartment.ts'] },
    'src/baked/assets/office.ts': { file: 'assets/office-bake-test.js', css: [], assets: ['assets/office-map.webp'], imports: [], dynamicImports: [] },
    'src/chambers/annex-codex/Chamber.tsx': { file: 'assets/outline-room-runtime-test.js', imports: [], dynamicImports: ['src/baked/assets/annex-codex.ts'] },
    'src/baked/assets/annex-codex.ts': { file: 'assets/annex-codex-bake-test.js', css: [], assets: ['assets/annex-codex-map.webp'], imports: [], dynamicImports: [] },
    'src/baked/assets/exchange.ts': { file: 'assets/exchange-bake-test.js', css: [], assets: ['assets/exchange-map.webp'], imports: [], dynamicImports: [] },
    'src/baked/assets/great-atrium.ts': { file: 'assets/great-atrium-bake-test.js', css: [], assets: ['assets/great-atrium-0-atlas.webp'], imports: ['src/baked/assets/great-atrium-geometry-0.json', 'src/baked/assets/great-atrium.manifest.json'], dynamicImports: [] },
    'src/baked/assets/great-atrium-geometry-0.json': { file: 'assets/great-atrium-geometry-0-test.js' },
    'src/baked/assets/great-atrium.manifest.json': { file: 'assets/great-atrium-manifest-test.js' },
    'src/baked/assets/apartment.ts': { file: 'assets/apartment-bake-test.js', css: [], assets: ['assets/apartment-atlas-0.webp'], imports: [], dynamicImports: [] },
    'src/chambers/certification-office/scene/lazyProps.ts': { file: 'assets/office-model-test.js', imports: [], dynamicImports: ['src/chambers/certification-office/scene/catalogue/office-model.glb?url&inline'] },
    'src/chambers/certification-office/scene/catalogue/office-model.glb?url&inline': { file: 'assets/office-model.glb' },
    'src/assets/models/cart-tool-green.glb?url&inline': { file: 'assets/cart-tool-green.js' },
    'src/assets/original/trophy-cup-tall.glb?url&inline': { file: 'assets/unrelated-original.js' },
    'src/assets/surfaces/concrete-albedo.webp?url': { file: 'assets/concrete-albedo.js', assets: ['assets/concrete-albedo.webp'] },
    'src/chambers/exchange/scene/lazyModel.ts': { file: 'assets/exchange-model-test.js', imports: [], dynamicImports: ['src/chambers/exchange/assets/exchange-model.glb?url&inline'] },
    'src/chambers/exchange/assets/exchange-model.glb?url&inline': { file: 'assets/exchange-model.glb' },
  };
  for (const record of recordsManifest.records) {
    for (const output of record.outputs) {
      const filename = `assets/${output.path}`;
      write(filename, '');
      manifest[`src/audio/music/records/${output.path}?url`] = { file: filename };
    }
  }
  write('.vite/manifest.json', JSON.stringify(manifest));
  return { dist, write };
}

function assertRedThenGreen(t, { file, oversized, expectedPrefix }) {
  const build = fixture(t);
  build.write(file, oversized);
  const red = budgetViolations(measureAssetBudgets(build.dist));
  assert.ok(red.some(message => message.startsWith(expectedPrefix)), `${expectedPrefix} should fail while oversized`);

  build.write(file, '');
  const green = budgetViolations(measureAssetBudgets(build.dist));
  assert.deepEqual(green, [], `${expectedPrefix} should pass again after restoring the file`);
}

test('measures the first-visit graph and the built room graphs independently', t => {
  const build = fixture(t);
  const result = measureAssetBudgets(build.dist);
  assert.deepEqual(result.errors, []);
  assert.equal(result.roomRoutes.map(route => route.label).join(', '), 'Annex / Codex, Apartment, Office, Codex Room, Annex / Exchange, Great Atrium');
  assert.ok(result.roomRoutes.find(route => route.label === 'Office').files.has('assets/office-map.webp'));
  assert.ok(result.roomRoutes.find(route => route.label === 'Office').files.has('assets/office-model.glb'));
  assert.ok(result.roomRoutes.find(route => route.label === 'Office').files.has('assets/cart-tool-green.js'));
  assert.ok(result.roomRoutes.find(route => route.label === 'Office').files.has('assets/concrete-albedo.webp'));
  assert.ok(!result.roomRoutes.find(route => route.label === 'Office').files.has('assets/unrelated-original.js'));
  assert.ok(result.roomRoutes.find(route => route.label === 'Annex / Codex').files.has('assets/annex-codex-map.webp'));
  assert.ok(result.annexCodexColdVisit.files.has('assets/outline-room-runtime-test.js'));
  assert.ok(result.annexCodexColdVisit.files.has('assets/annex-codex-bake-test.js'));
  assert.equal(result.annexCodexColdVisit.allowances.lightmapBytes, gzipSync(readFileSync(path.join(build.dist, 'assets/annex-codex-map.webp'))).byteLength);
  assert.equal(
    Object.values(result.annexCodexColdVisit.allowances).reduce((sum, value) => sum + value, 0),
    result.annexCodexColdVisit.gzipBytes,
  );
  assert.ok(result.roomRoutes.find(route => route.label === 'Annex / Exchange').files.has('assets/exchange-map.webp'));
  assert.ok(result.roomRoutes.find(route => route.label === 'Annex / Exchange').files.has('assets/exchange-model.glb'));
  const atriumCold = result.greatAtriumColdVisit;
  assert.ok(atriumCold.files.has('great-atrium/index.html'));
  assert.ok(atriumCold.files.has('assets/main.js'));
  assert.ok(atriumCold.files.has('assets/site.css'));
  assert.ok(atriumCold.files.has('assets/site.woff2'));
  assert.ok(atriumCold.files.has('assets/startup.webp'));
  assert.ok(atriumCold.files.has('assets/great-atrium-room-test.js'));
  assert.ok(atriumCold.files.has('assets/great-atrium-runtime.glb.gz'));
  assert.ok(atriumCold.files.has('assets/great-atrium-scene-test.js'));
  assert.ok(atriumCold.files.has('assets/great-atrium-draco-decoder-test.js'));
  assert.ok(atriumCold.files.has('assets/great-atrium-bake-test.js'));
  assert.ok(atriumCold.files.has('assets/great-atrium-geometry-0-test.js'));
  assert.ok(atriumCold.files.has('assets/great-atrium-0-atlas.webp'));
  assert.equal(new Set(atriumCold.files).size, atriumCold.files.size);
  assert.equal(atriumCold.gzipBytes, [...atriumCold.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(build.dist, file))).byteLength, 0));
  const apartmentCold = result.apartmentColdVisit;
  assert.ok(apartmentCold.files.has('apartment/index.html'));
  assert.ok(apartmentCold.files.has('assets/main.js'));
  assert.ok(apartmentCold.files.has('assets/site.css'));
  assert.ok(apartmentCold.files.has('assets/site.woff2'));
  assert.ok(apartmentCold.files.has('assets/startup.webp'));
  assert.ok(apartmentCold.files.has('assets/apartment-room-test.js'));
  assert.ok(apartmentCold.files.has('assets/apartment-decoder-test.js'));
  assert.ok(apartmentCold.files.has('assets/apartment-bake-test.js'));
  assert.ok(apartmentCold.files.has('assets/atlas-apartment-room-base-test.webp'));
  assert.ok(apartmentCold.files.has('assets/apartment-lettering-test.png'));
  assert.ok(apartmentCold.files.has('assets/apartment-atlas-0.webp'));
  assert.equal(new Set(apartmentCold.files).size, apartmentCold.files.size);
  assert.equal(apartmentCold.gzipBytes, [...apartmentCold.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(build.dist, file))).byteLength, 0));
  assert.ok(result.roomRoutes.find(route => route.label === 'Apartment').files.has('assets/apartment-bake-test.js'));
  assert.ok(!result.initialFiles.has('assets/office-map.webp'));
  assert.deepEqual(budgetViolations(result), []);
  assert.deepEqual(budgetWarnings(result), []);
});

test('includes the Codex sealed record module in its cold route graph', t => {
  const build = fixture(t);
  build.write('assets/codex-room-sealed-test.js', 'export const sealed = true;');
  const manifest = JSON.parse(readFileSync(path.join(build.dist, '.vite/manifest.json'), 'utf8'));
  manifest['src/chambers/codex-room/index.ts'] = {
    ...manifest['src/chambers/codex-room/index.ts'],
    dynamicImports: ['../../packages/engine/src/sealed/codex-room.sealed.json'],
  };
  manifest['../../packages/engine/src/sealed/codex-room.sealed.json'] = {
    file: 'assets/codex-room-sealed-test.js',
    isDynamicEntry: true,
  };
  build.write('.vite/manifest.json', JSON.stringify(manifest));

  const measured = measureAssetBudgets(build.dist);
  assert.ok(measured.codexRoomColdVisit.files.has('assets/codex-room-sealed-test.js'));
});

test('a Codex Room cold route fails when its model, rig, geometry or any atlas is missing', t => {
  assert.deepEqual(measureAssetBudgets(fixture(t).dist).errors, []);
  const withScript = (file, source) => {
    const build = fixture(t);
    build.write(file, source);
    return measureAssetBudgets(build.dist).errors;
  };
  const withoutAsset = (entry, asset) => {
    const build = fixture(t);
    const manifest = JSON.parse(readFileSync(path.join(build.dist, '.vite/manifest.json'), 'utf8'));
    manifest[entry].assets = manifest[entry].assets.filter(file => file !== asset);
    build.write('.vite/manifest.json', JSON.stringify(manifest));
    return measureAssetBudgets(build.dist).errors;
  };
  assert.deepEqual(withScript('assets/codex-room-entry-test.js', CODEX_ROOM_SCRIPT.replace(APARTMENT_INLINE_GZIP, '')), ['Codex Room cold route is missing its inline runtime model dependency']);
  assert.deepEqual(withScript('assets/codex-room-entry-test.js', CODEX_ROOM_SCRIPT.replace('movingAtlas', 'atlas')), ['Codex Room cold route is missing its rig dependency']);
  assert.deepEqual(withScript('assets/codex-room-bake-test.js', 'export const bake = true;'), ['Codex Room cold route is missing its required geometry slices']);
  for (const name of CODEX_ROOM_MATERIALS) {
    assert.deepEqual(withoutAsset('src/chambers/codex-room/index.ts', `assets/codex-room-${name}-test.webp`), [`Codex Room cold route is missing its ${name} material atlas`]);
  }
  assert.deepEqual(withoutAsset('src/baked/assets/codex-room.ts', 'assets/codex-room-0-test.webp'), ['Codex Room cold route is missing its required baked illumination atlas']);
  assert.deepEqual(withoutAsset('src/baked/assets/codex-room.ts', 'assets/codex-room-1-test.webp'), ['Codex Room cold route is missing its required pose illumination atlas']);
});

test('an Apartment cold route fails when its document, entry, inlined model, rig, bake, geometry or atlases are missing', t => {
  const documentMissing = fixture(t);
  rmSync(path.join(documentMissing.dist, 'apartment/index.html'));
  assert.ok(measureAssetBudgets(documentMissing.dist).errors.some(message => message.includes('Apartment cold route document is missing')));

  const withScript = (file, source) => {
    const build = fixture(t);
    writeFileSync(path.join(build.dist, file), source);
    return measureAssetBudgets(build.dist).errors;
  };
  assert.ok(withScript('assets/apartment-room-test.js', APARTMENT_ROOM_SCRIPT.replace(APARTMENT_INLINE_GZIP, '')).some(message => message.includes('Apartment cold route is missing its inline runtime model dependency')));
  assert.ok(withScript('assets/apartment-room-test.js', APARTMENT_ROOM_SCRIPT.replace('modelNodes', 'nodes')).some(message => message.includes('Apartment cold route is missing its rig dependency')));
  assert.ok(withScript('assets/apartment-bake-test.js', 'export const apartmentBake = true;').some(message => message.includes('Apartment cold route is missing its required geometry slices')));

  const entryMissing = fixture(t);
  const entryManifestPath = path.join(entryMissing.dist, '.vite/manifest.json');
  let manifest = JSON.parse(readFileSync(entryManifestPath, 'utf8'));
  delete manifest['src/chambers/apartment/index.ts'];
  writeFileSync(entryManifestPath, JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(entryMissing.dist).errors.some(message => message.includes('src/chambers/apartment/index.ts')));

  const bakeMissing = fixture(t);
  const bakeManifestPath = path.join(bakeMissing.dist, '.vite/manifest.json');
  manifest = JSON.parse(readFileSync(bakeManifestPath, 'utf8'));
  delete manifest['src/baked/assets/apartment.ts'];
  writeFileSync(bakeManifestPath, JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(bakeMissing.dist).errors.some(message => message.includes('src/baked/assets/apartment.ts')));

  const materialsMissing = fixture(t);
  const materialsManifestPath = path.join(materialsMissing.dist, '.vite/manifest.json');
  manifest = JSON.parse(readFileSync(materialsManifestPath, 'utf8'));
  manifest['src/chambers/apartment/index.ts'].assets = ['assets/apartment-lettering-test.png'];
  writeFileSync(materialsManifestPath, JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(materialsMissing.dist).errors.some(message => message.includes('Apartment cold route is missing its material atlases')));

  const atlasMissing = fixture(t);
  const atlasManifestPath = path.join(atlasMissing.dist, '.vite/manifest.json');
  manifest = JSON.parse(readFileSync(atlasManifestPath, 'utf8'));
  manifest['src/baked/assets/apartment.ts'].assets = [];
  writeFileSync(atlasManifestPath, JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(atlasMissing.dist).errors.some(message => message.includes('Apartment cold route is missing its required baked atlas')));
});

test('Apartment cold-route ceiling is inclusive at 3 MB and target warnings begin above 2.8 MB', () => {
  const atLimit = { apartmentColdVisit: { gzipBytes: ROOM_ROUTE_BUDGET_BYTES } };
  assert.deepEqual(budgetViolations(atLimit), []);
  assert.deepEqual(budgetTargets({ apartmentColdVisit: { gzipBytes: APARTMENT_COLD_TARGET_BYTES } }), []);

  const overLimit = { apartmentColdVisit: { gzipBytes: ROOM_ROUTE_BUDGET_BYTES + 1 } };
  assert.ok(budgetViolations(overLimit).some(message => message.includes('Apartment cold route')));
  assert.deepEqual(
    budgetTargets({ apartmentColdVisit: { gzipBytes: APARTMENT_COLD_TARGET_BYTES + 1 } }),
    [`Apartment cold route is ${APARTMENT_COLD_TARGET_BYTES + 1} B gzip; target ${APARTMENT_COLD_TARGET_BYTES} B`],
  );
});

test('fails then passes the first-visit compressed graph', t => {
  assertRedThenGreen(t, {
    file: 'assets/CorridorScene-test.js',
    oversized: randomBytes(INITIAL_DOWNLOAD_BUDGET_BYTES + 100_000),
    expectedPrefix: 'first-visit download',
  });
});

test('keeps receiver geometry deferred until the corridor dressing has loaded', t => {
  const build = fixture(t);
  const deferred = randomBytes(300_000);
  build.write('assets/corridor-test.js', 'import("./corridor-geometry-1-test.js");');
  build.write('assets/corridor-geometry-1-test.js', deferred);

  const result = measureAssetBudgets(build.dist);
  assert.ok(!result.initialFiles.has('assets/corridor-geometry-1-test.js'));
  assert.ok(result.totalBytes >= deferred.byteLength);
  assert.deepEqual(budgetViolations(result), []);
});

test('counts nested Office model chunks and reports overage as a warning', t => {
  const build = fixture(t);
  build.write('assets/office-model.glb', randomBytes(ROOM_ROUTE_BUDGET_BYTES + 100_000));
  const result = measureAssetBudgets(build.dist);
  const office = result.roomRoutes.find(route => route.label === 'Office');
  assert.ok(office.files.has('assets/office-model.glb'));
  assert.equal(office.gzipBytes, [...office.files].reduce((sum, file) => sum + gzipSync(readFileSync(path.join(build.dist, file))).byteLength, 0));
  assert.ok(office.gzipBytes > ROOM_ROUTE_BUDGET_BYTES);
  assert.ok(budgetWarnings(result).some(message => message.startsWith('Office expanded lazy route')));
  assert.ok(budgetViolations(result).some(message => message.startsWith('Office direct-link first visit')), 'a cold Office visit must gate even when incremental room bytes only warn');

  build.write('assets/office-model.glb', 'interaction-time office prop');
  const restored = measureAssetBudgets(build.dist);
  assert.deepEqual(budgetWarnings(restored), []);
});

test('Tomorrow Engine expanded route fails red and passes green at the 3 MB cap', () => {
  const route = { key: 'src/chambers/tomorrow-engine/index.ts', label: 'Tomorrow Engine', files: new Set(), gzipBytes: ROOM_ROUTE_BUDGET_BYTES + 1 };
  assert.ok(budgetViolations({ roomRoutes: [route] }).some(message => message.startsWith('Tomorrow Engine expanded lazy route')));
  route.gzipBytes = ROOM_ROUTE_BUDGET_BYTES;
  assert.deepEqual(budgetViolations({ roomRoutes: [route] }), []);
});

test('Exchange expanded route fails red and passes green at the 3 MB cap', () => {
  const route = { key: 'src/chambers/exchange/index.ts', label: 'Annex / Exchange', files: new Set(), gzipBytes: ROOM_ROUTE_BUDGET_BYTES + 1 };
  assert.ok(budgetViolations({ roomRoutes: [route] }).some(message => message.startsWith('Exchange expanded lazy route')));
  route.gzipBytes = ROOM_ROUTE_BUDGET_BYTES;
  assert.deepEqual(budgetViolations({ roomRoutes: [route] }), []);
});

test('does not expand a room through the already-loaded app document', t => {
  const build = fixture(t);
  build.write('assets/visitor-route.js', 'import("./visitor-model.glb");');
  build.write('assets/visitor-model.glb', randomBytes(ROOM_ROUTE_BUDGET_BYTES + 100_000));
  const manifestPath = path.join(build.dist, '.vite/manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest['src/chambers/certification-office/index.ts'].imports = ['index.html'];
  manifest['index.html'] = {
    file: 'index.html',
    imports: [],
    dynamicImports: ['src/visitor/route.ts'],
  };
  manifest['src/visitor/route.ts'] = {
    file: 'assets/visitor-route.js',
    imports: [],
    dynamicImports: ['src/visitor/model.glb?url'],
  };
  manifest['src/visitor/model.glb?url'] = { file: 'assets/visitor-model.glb' };
  writeFileSync(manifestPath, JSON.stringify(manifest));

  const result = measureAssetBudgets(build.dist);
  const office = result.roomRoutes.find(route => route.label === 'Office');
  assert.deepEqual(result.errors, []);
  assert.ok(!office.files.has('assets/visitor-route.js'));
  assert.ok(!office.files.has('assets/visitor-model.glb'));
  assert.ok(!budgetWarnings(result).some(message => message.startsWith('Office expanded lazy route')));
});

test('fails the Outline cold route overage at the hard cap', t => {
  const build = fixture(t);
  build.write('assets/annex-codex-test.js', randomBytes(ROOM_ROUTE_BUDGET_BYTES + 100_000));
  const result = measureAssetBudgets(build.dist);
  assert.ok(budgetWarnings(result).some(message => message.startsWith('Annex / Codex expanded lazy route')));
  assert.ok(budgetTargets(result).some(message => message.startsWith('Outline cold route')));
  assert.ok(budgetViolations(result).some(message => message.startsWith('Outline cold route')));
  assert.equal(ANNEX_CODEX_COLD_TARGET_BYTES, 2_820_000);
});

test('reports Outline allowance overages even while the route total meets target', () => {
  const warnings = budgetTargets({ annexCodexColdVisit: {
    gzipBytes: ANNEX_CODEX_COLD_TARGET_BYTES,
    allowances: {
      roomChunkBytes: ANNEX_CODEX_COLD_ALLOWANCES_BYTES.roomChunkBytes,
      bakeGeometryBytes: ANNEX_CODEX_COLD_ALLOWANCES_BYTES.bakeGeometryBytes + 1,
      lightmapBytes: ANNEX_CODEX_COLD_ALLOWANCES_BYTES.lightmapBytes,
      shellAndDependenciesBytes: ANNEX_CODEX_COLD_ALLOWANCES_BYTES.shellAndDependenciesBytes,
    },
  } });
  assert.deepEqual(warnings, ['Outline bake geometry is 600001 B; allowance 600000 B']);
});

test('the Great Atrium cold route warns above target and has a strict 4.5 MB cap', () => {
  const cold = (gzipBytes) => ({ greatAtriumColdVisit: { files: new Set(), gzipBytes } });
  assert.deepEqual(budgetTargets(cold(GREAT_ATRIUM_COLD_TARGET_BYTES)), []);
  assert.deepEqual(budgetTargets(cold(GREAT_ATRIUM_COLD_TARGET_BYTES + 1)), [`Great Atrium cold route is ${GREAT_ATRIUM_COLD_TARGET_BYTES + 1} B gzip; target ${GREAT_ATRIUM_COLD_TARGET_BYTES} B`]);
  assert.deepEqual(budgetViolations(cold(4_499_999)), []);
  assert.ok(budgetTargets(cold(4_499_999)).length > 0);
  assert.deepEqual(budgetViolations(cold(4_500_000)), ['Great Atrium cold route is 4500000 gzip; must be below 4500000']);
});

test('the Apartment cold route warns above its 2.8 MB target and fails only above 3 MB', () => {
  const cold = (gzipBytes) => ({ apartmentColdVisit: { files: new Set(), gzipBytes } });
  assert.deepEqual(budgetTargets(cold(APARTMENT_COLD_TARGET_BYTES)), []);
  assert.deepEqual(budgetTargets(cold(APARTMENT_COLD_TARGET_BYTES + 1)), [`Apartment cold route is ${APARTMENT_COLD_TARGET_BYTES + 1} B gzip; target ${APARTMENT_COLD_TARGET_BYTES} B`]);
  assert.deepEqual(budgetViolations(cold(ROOM_ROUTE_BUDGET_BYTES)), []);
  assert.deepEqual(budgetViolations(cold(ROOM_ROUTE_BUDGET_BYTES + 1)), [`Apartment cold route is ${ROOM_ROUTE_BUDGET_BYTES + 1} gzip; limit ${ROOM_ROUTE_BUDGET_BYTES}`]);
});

test('a cold Great Atrium route fails when its document, room entry, bake or atlas is missing', (t) => {
  const documentMissing = fixture(t);
  rmSync(path.join(documentMissing.dist, 'great-atrium/index.html'));
  assert.ok(measureAssetBudgets(documentMissing.dist).errors.some(message => message.includes('Great Atrium cold route document is missing')));

  const roomMissing = fixture(t);
  let manifest = JSON.parse(readFileSync(path.join(roomMissing.dist, '.vite/manifest.json'), 'utf8'));
  delete manifest['src/chambers/great-atrium/index.ts'];
  writeFileSync(path.join(roomMissing.dist, '.vite/manifest.json'), JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(roomMissing.dist).errors.some(message => message.includes('src/chambers/great-atrium/index.ts')));

  const bakeMissing = fixture(t);
  manifest = JSON.parse(readFileSync(path.join(bakeMissing.dist, '.vite/manifest.json'), 'utf8'));
  delete manifest['src/baked/assets/great-atrium.ts'];
  writeFileSync(path.join(bakeMissing.dist, '.vite/manifest.json'), JSON.stringify(manifest));
  assert.ok(measureAssetBudgets(bakeMissing.dist).errors.some(message => message.includes('src/baked/assets/great-atrium.ts')));

  const atlasMissing = fixture(t);
  rmSync(path.join(atlasMissing.dist, 'assets/great-atrium-0-atlas.webp'));
  assert.ok(measureAssetBudgets(atlasMissing.dist).errors.some(message => message.includes('great-atrium-0-atlas.webp')));
});

test('an expanded Exchange route overage fails the audit through the measured build graph', t => {
  const build = fixture(t);
  build.write('assets/exchange-model.glb', randomBytes(ROOM_ROUTE_BUDGET_BYTES + 100_000));
  const result = measureAssetBudgets(build.dist);
  assert.ok(budgetWarnings(result).some(message => message.startsWith('Annex / Exchange expanded lazy route')));
  assert.ok(budgetViolations(result).some(message => message.startsWith('Exchange expanded lazy route')));
});

test('fails then passes the separate shared gramophone media cap', t => {
  const firstRecord = recordsManifest.records[0].outputs[0].path;
  assertRedThenGreen(t, {
    file: `assets/${firstRecord}`,
    oversized: randomBytes(SHARED_MEDIA_BUDGET_BYTES + 100_000),
    expectedPrefix: 'shared gramophone records',
  });
});

test('fails then passes the whole-build backstop', t => {
  assertRedThenGreen(t, {
    file: 'unreferenced.bin',
    oversized: Buffer.alloc(WHOLE_BUILD_BUDGET_BYTES + 1, 42),
    expectedPrefix: 'whole build',
  });
});

test('gates a cold Office visit including shared startup bytes without counting the corridor', t => {
  const build = fixture(t);
  build.write('assets/main.js', 'export const startup = "' + randomBytes(1_600_000).toString('base64') + '"; import("./CorridorScene-test.js");');
  build.write('assets/office-scene-test.js', 'export const office = "' + randomBytes(1_600_000).toString('base64') + '";');
  const red = measureAssetBudgets(build.dist);
  assert.ok(red.initialGzipBytes < INITIAL_DOWNLOAD_BUDGET_BYTES);
  assert.ok(red.roomRoutes.find(route => route.label === 'Office').gzipBytes < ROOM_ROUTE_BUDGET_BYTES);
  assert.ok(budgetViolations(red).some(message => message.startsWith('Office direct-link first visit')));
  assert.ok(!red.officeFirstVisit.files.has('assets/CorridorScene-test.js'));
  build.write('assets/office-scene-test.js', 'export const office = true;');
  assert.deepEqual(budgetViolations(measureAssetBudgets(build.dist)), []);
});

test('keeps deferred Office models in the expanded graph but outside the first frame', t => {
  const build = fixture(t);
  build.write('assets/cart-tool-green.js', randomBytes(ROOM_ROUTE_BUDGET_BYTES + 100_000));
  const result = measureAssetBudgets(build.dist);
  assert.ok(result.roomRoutes.find(route => route.label === 'Office').files.has('assets/cart-tool-green.js'));
  assert.ok(!result.officeFirstVisit.files.has('assets/cart-tool-green.js'));
  assert.ok(budgetWarnings(result).some(message => message.startsWith('Office expanded lazy route')));
  assert.deepEqual(budgetViolations(result), []);
});
