import { splitGeometry } from './split.mjs';
import { assetsModuleSource } from './assets-module.mjs';
import { prepareBakeCapture } from './capture.mjs';
import { BAKE_GEOMETRY_BITS, quantizeBakeArgs } from './geometry-encoding.mjs';
import { measureEncoding } from './measure-encoding.mjs';
import { webpArgs } from './webp.mjs';
import { sourceInputs, assertSourceFresh, assertRuntimeModelFresh } from './inputs.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile, stat, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const ansiEscape = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g');
const checking = process.argv.includes('--check');
const availableSpaces = ['corridor', 'office', 'annex-codex', 'great-atrium', 'exchange', 'apartment', 'tomorrow-engine'];
const requested = process.argv.find(value => availableSpaces.includes(value));
const spaces = checking ? (requested ? [requested] : availableSpaces) : [process.argv[2]];
if (spaces.some(space => !availableSpaces.includes(space))) throw new Error(`Usage: pnpm bake ${availableSpaces.join('|')}`);

const root = fileURLToPath(new URL('../../', import.meta.url));
const cache = path.join(root, '.bake-cache');
const annexAssetDir = path.join(root, 'apps/web/src/chambers/annex-codex/assets');
const bakedAssetDir = path.join(root, 'apps/web/src/baked/assets');
const annexSourceModelPath = path.join(annexAssetDir, 'outline-room.glb.gz');
const annexRuntimeModelPath = path.join(annexAssetDir, 'outline-room-runtime.glb.gz');
const greatAtriumAssetDir = path.join(root, 'apps/web/src/chambers/great-atrium/assets');
const greatAtriumSourceModelPath = path.join(greatAtriumAssetDir, 'great-atrium.glb.gz');
const greatAtriumRuntimeModelPath = path.join(greatAtriumAssetDir, 'great-atrium-runtime.glb.gz');
const apartmentAssetDir = path.join(root, 'apps/web/src/chambers/apartment/assets');
const apartmentSourceModelPath = path.join(apartmentAssetDir, 'apartment.glb.gz');
const apartmentRuntimeModelPath = path.join(apartmentAssetDir, 'apartment-runtime.glb.gz');
const apartmentMemwatch = process.env.APARTMENT_MEMWATCH_SCRIPT;
const apartmentMemwatchLog = process.env.APARTMENT_MEMWATCH_LOG;

async function runApartmentBlender(args, output, label) {
  if (!apartmentMemwatch || !apartmentMemwatchLog) {
    throw new Error(`${label}: set APARTMENT_MEMWATCH_SCRIPT and APARTMENT_MEMWATCH_LOG for the machine watchdog`);
  }
  const previous = await stat(output).catch(() => null);
  const executable = process.env.BLENDER ?? '/opt/homebrew/bin/blender';
  const child = spawn(executable, args, { cwd: root, stdio: 'inherit' });
  if (!child.pid) throw new Error(`${label}: Blender did not start`);
  const watchdog = spawn('bash', [apartmentMemwatch, String(child.pid), apartmentMemwatchLog, '20', '5'], {
    cwd: root, stdio: 'inherit',
  });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
  const watchStatus = await new Promise((resolve, reject) => {
    watchdog.once('error', reject);
    watchdog.once('exit', code => resolve(code ?? 1));
  });
  if (status !== 0) throw new Error(`${label}: Blender exited with ${status}`);
  if (watchStatus !== 0) throw new Error(`${label}: memory watchdog exited with ${watchStatus}`);
  const next = await stat(output).catch(() => null);
  if (!next || next.size === 0 || (previous && next.size === previous.size && next.mtimeMs === previous.mtimeMs)) {
    throw new Error(`${label}: output mtime and size did not change: ${output}`);
  }
}

function documentFromGlb(bytes, label) {
  if (bytes.byteLength < 28 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.byteLength) {
    throw new Error(`${label} is not a valid binary glTF`);
  }
  const jsonLength = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
}

async function assertAnnexRuntimeModelFresh(manifest) {
  const actual = createHash('sha256').update(await readFile(annexRuntimeModelPath)).digest('hex');
  assertRuntimeModelFresh('annex-codex', manifest, actual);
}

async function assertGreatAtriumRuntimeModelFresh(manifest) {
  const actual = createHash('sha256').update(await readFile(greatAtriumRuntimeModelPath)).digest('hex');
  assertRuntimeModelFresh('great-atrium', manifest, actual);
}

async function assertApartmentRuntimeModelFresh(manifest) {
  const actual = createHash('sha256').update(await readFile(apartmentRuntimeModelPath)).digest('hex');
  assertRuntimeModelFresh('apartment', manifest, actual);
}

async function prepareAnnexSourceModel(cacheDir) {
  await mkdir(cacheDir, { recursive: true });
  const source = path.join(cacheDir, 'outline-room-source.glb');
  const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
  const built = spawnSync(blender, [
    '-b', '--factory-startup', '--python-exit-code', '1',
    '--python', 'scripts/blender/rooms/annex-codex/build.py', '--', source,
  ], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) throw new Error(`Outline Room Blender source failed: ${built.status}`);
  const sourceBytes = await readFile(source);
  documentFromGlb(sourceBytes, 'Outline Room source model');
  await writeFile(annexSourceModelPath, gzipSync(sourceBytes, { level: 9, mtime: 0 }));
  return sourceBytes;
}

async function prepareAnnexRuntimeModel(sourceBytes, cacheDir) {
  await mkdir(cacheDir, { recursive: true });
  const source = path.join(cacheDir, 'outline-room-model-source.glb');
  const pruned = path.join(cacheDir, 'outline-room-model-pruned.glb');
  const encoded = path.join(cacheDir, 'annex-codex-model-draco.glb');
  await writeFile(source, sourceBytes);
  const pruning = spawnSync('pnpm', ['exec', 'gltf-transform', 'prune', source, pruned, '--keep-leaves', 'true'], { cwd: root, stdio: 'inherit' });
  if (pruning.status !== 0) throw new Error('Outline Room model pruning failed');
  const optimized = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'draco', pruned, encoded,
    '--method', 'edgebreaker', '--encode-speed', '5', '--decode-speed', '5',
    '--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '14', '--quantize-color', '8',
  ], { cwd: root, stdio: 'inherit' });
  if (optimized.status !== 0) throw new Error('Outline Room model compression failed');
  const outputBytes = await readFile(encoded);
  const outputDocument = documentFromGlb(outputBytes, 'Outline Room compressed model');
  const allowedExtensions = new Set(['EXT_texture_webp', 'KHR_draco_mesh_compression', 'KHR_mesh_quantization']);
  const unsupported = (outputDocument.extensionsRequired ?? []).filter(extension => !allowedExtensions.has(extension));
  if (!outputDocument.extensionsRequired?.includes('KHR_draco_mesh_compression')
    || outputDocument.buffers?.some(buffer => buffer.uri !== undefined)
    || unsupported.length) {
    throw new Error(`Outline Room model has unsupported compressed glTF content: ${unsupported.join(', ') || 'invalid decoder extension'}`);
  }
  const targetCount = document => document.nodes?.filter(node => node.extras?.actionTarget).length ?? 0;
  if (targetCount(documentFromGlb(sourceBytes, 'Outline Room source model')) !== targetCount(outputDocument)) throw new Error('Outline Room compression changed action target groups');
  const runtimeBytes = gzipSync(outputBytes, { level: 9, mtime: 0 });
  await writeFile(annexRuntimeModelPath, runtimeBytes);
  return createHash('sha256').update(runtimeBytes).digest('hex');
}

async function prepareGreatAtriumModels(cacheDir) {
  await mkdir(cacheDir, { recursive: true });
  await mkdir(greatAtriumAssetDir, { recursive: true });
  const source = path.join(cacheDir, 'great-atrium-source.glb');
  const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
  const built = spawnSync(blender, [
    '-b', '--factory-startup', '--python-exit-code', '1',
    '--python', 'scripts/blender/rooms/great-atrium/build.py', '--', source,
  ], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) throw new Error(`Great Atrium Blender source failed: ${built.status}`);
  const sourceBytes = await readFile(source);
  const sourceDocument = documentFromGlb(sourceBytes, 'Great Atrium source model');
  if (sourceDocument.images?.length || sourceDocument.buffers?.some(buffer => buffer.uri !== undefined)) {
    throw new Error('Great Atrium source model must be self-contained and texture-free');
  }
  await writeFile(greatAtriumSourceModelPath, gzipSync(sourceBytes, { level: 9, mtime: 0 }));

  const rig = JSON.parse(await readFile(path.join(root, 'apps/web/src/chambers/great-atrium/rig.json'), 'utf8'));
  const requiredNodes = new Set([
    ...rig.modelNodes.required,
    ...rig.modelNodes.auxiliary,
    ...Object.keys(rig.anchors),
    ...Object.keys(rig.derivedAnchors),
  ]);
  const assertRequiredNodes = (document, label) => {
    const names = new Set((document.nodes ?? []).map(node => node.name).filter(Boolean));
    const missing = [...requiredNodes].filter(name => !names.has(name));
    if (missing.length) throw new Error(`${label} lost Great Atrium model nodes: ${missing.join(', ')}`);
  };
  assertRequiredNodes(sourceDocument, 'Great Atrium source model');

  const pruned = path.join(cacheDir, 'great-atrium-pruned.glb');
  const encoded = path.join(cacheDir, 'great-atrium-runtime.glb');
  const pruning = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'prune', source, pruned, '--keep-leaves', 'true',
  ], { cwd: root, stdio: 'inherit' });
  if (pruning.status !== 0) throw new Error('Great Atrium model pruning failed');
  const optimized = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'draco', pruned, encoded,
    '--method', 'edgebreaker', '--encode-speed', '5', '--decode-speed', '5',
    '--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '14', '--quantize-color', '8',
  ], { cwd: root, stdio: 'inherit' });
  if (optimized.status !== 0) throw new Error('Great Atrium model compression failed');
  const runtimeBytes = await readFile(encoded);
  const runtimeDocument = documentFromGlb(runtimeBytes, 'Great Atrium compressed model');
  const allowedExtensions = new Set(['EXT_texture_webp', 'KHR_draco_mesh_compression', 'KHR_mesh_quantization']);
  const unsupported = (runtimeDocument.extensionsRequired ?? []).filter(extension => !allowedExtensions.has(extension));
  if (!runtimeDocument.extensionsRequired?.includes('KHR_draco_mesh_compression')
    || runtimeDocument.buffers?.some(buffer => buffer.uri !== undefined)
    || unsupported.length) {
    throw new Error(`Great Atrium model has unsupported compressed glTF content: ${unsupported.join(', ') || 'invalid decoder extension'}`);
  }
  assertRequiredNodes(runtimeDocument, 'Great Atrium runtime model');
  const runtimeBytesGzip = gzipSync(runtimeBytes, { level: 9, mtime: 0 });
  await writeFile(greatAtriumRuntimeModelPath, runtimeBytesGzip);
  return createHash('sha256').update(runtimeBytesGzip).digest('hex');
}

async function prepareApartmentModels(cacheDir) {
  await mkdir(cacheDir, { recursive: true });
  await mkdir(apartmentAssetDir, { recursive: true });
  const source = path.join(cacheDir, 'apartment-source.glb');
  await runApartmentBlender([
    '-b', '--factory-startup', '--python-exit-code', '1',
    '--python', 'scripts/blender/rooms/apartment/build.py', '--', source,
  ], source, 'Apartment source fabrication');
  const sourceBytes = await readFile(source);
  const sourceDocument = documentFromGlb(sourceBytes, 'Apartment source model');
  if (sourceDocument.images?.length || sourceDocument.buffers?.some(buffer => buffer.uri !== undefined)) {
    throw new Error('Apartment source model must be self-contained and texture-free');
  }
  const rig = JSON.parse(await readFile(path.join(root, 'apps/web/src/chambers/apartment/rig.json'), 'utf8'));
  const requiredNodes = new Set([
    ...rig.modelNodes.required,
    ...rig.modelNodes.auxiliary,
    ...Object.keys(rig.anchors),
  ]);
  const assertRequiredNodes = (document, label) => {
    const names = new Set((document.nodes ?? []).map(node => node.name).filter(Boolean));
    const missing = [...requiredNodes].filter(name => !names.has(name));
    if (missing.length) throw new Error(`${label} lost Apartment model nodes: ${missing.join(', ')}`);
  };
  assertRequiredNodes(sourceDocument, 'Apartment source model');
  const sourceGzip = gzipSync(sourceBytes, { level: 9, mtime: 0 });
  if (sourceGzip.byteLength > rig.budgets.sourceModelBytesMax) {
    throw new Error(`Apartment source model exceeds its gzip budget: ${sourceGzip.byteLength}`);
  }
  await writeFile(apartmentSourceModelPath, sourceGzip);

  const pruned = path.join(cacheDir, 'apartment-pruned.glb');
  const encoded = path.join(cacheDir, 'apartment-runtime.glb');
  const pruning = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'prune', source, pruned, '--keep-leaves', 'true',
  ], { cwd: root, stdio: 'inherit' });
  if (pruning.status !== 0) throw new Error('Apartment model pruning failed');
  const optimized = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'draco', pruned, encoded,
    '--method', 'edgebreaker', '--encode-speed', '5', '--decode-speed', '5',
    '--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '14', '--quantize-color', '8',
  ], { cwd: root, stdio: 'inherit' });
  if (optimized.status !== 0) throw new Error('Apartment model Draco compression failed');
  const runtimeBytes = await readFile(encoded);
  const runtimeDocument = documentFromGlb(runtimeBytes, 'Apartment compressed model');
  const allowedExtensions = new Set(['KHR_draco_mesh_compression', 'KHR_mesh_quantization']);
  const unsupported = (runtimeDocument.extensionsRequired ?? []).filter(extension => !allowedExtensions.has(extension));
  if (!runtimeDocument.extensionsRequired?.includes('KHR_draco_mesh_compression')
    || runtimeDocument.buffers?.some(buffer => buffer.uri !== undefined)
    || runtimeDocument.images?.length
    || unsupported.length) {
    throw new Error(`Apartment runtime model has unsupported compressed content: ${unsupported.join(', ') || 'invalid decoder extension'}`);
  }
  assertRequiredNodes(runtimeDocument, 'Apartment runtime model');
  const actionTargets = document => document.nodes?.filter(node => node.extras?.actionTarget).length ?? 0;
  if (actionTargets(sourceDocument) !== actionTargets(runtimeDocument)) {
    throw new Error('Apartment compression changed action-target node groups');
  }
  const runtimeGzip = gzipSync(runtimeBytes, { level: 9, mtime: 0 });
  if (runtimeGzip.byteLength > rig.budgets.runtimeModelBytesMax
    || runtimeGzip.byteLength > rig.budgets.coldRouteTargetBytes) {
    throw new Error(`Apartment runtime model exceeds budget: ${runtimeGzip.byteLength} bytes`);
  }
  await writeFile(apartmentRuntimeModelPath, runtimeGzip);
  console.log(`Apartment source ${sourceGzip.byteLength} bytes gzip; runtime ${runtimeGzip.byteLength} bytes gzip; raw runtime ${runtimeBytes.byteLength} bytes`);
  return createHash('sha256').update(runtimeGzip).digest('hex');
}

let annexRuntimeModelHash;
if (!checking && spaces[0] === 'annex-codex') {
  const modelCache = path.join(cache, 'annex-codex-model');
  const sourceBytes = await prepareAnnexSourceModel(modelCache);
  annexRuntimeModelHash = await prepareAnnexRuntimeModel(sourceBytes, modelCache);
}
let greatAtriumRuntimeModelHash;
if (!checking && spaces[0] === 'great-atrium') {
  const modelCache = path.join(cache, 'great-atrium-model');
  greatAtriumRuntimeModelHash = await prepareGreatAtriumModels(modelCache);
}
let apartmentRuntimeModelHash;
if (!checking && spaces[0] === 'apartment') {
  apartmentRuntimeModelHash = await prepareApartmentModels(path.join(cache, 'apartment-model'));
}
if (!checking && spaces[0] === 'tomorrow-engine') {
  const built = spawnSync('node', ['scripts/blender/rooms/tomorrow-engine/run.ts'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) throw new Error(`Tomorrow Engine Blender source failed: ${built.status}`);
}

// The Annex door uses the same reproducible Blender-to-quantized-glTF path as its chamber.
// It has no image textures, so WebP conversion has no payload to process.
if (!checking && spaces[0] === 'corridor') {
  const dir = path.join(cache, 'corridor-door');
  await mkdir(dir, { recursive: true });
  const source = path.join(dir, 'outline-door-source.glb');
  const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
  const built = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', 'scripts/blender/doors/outline-room/build.py', '--', source], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) throw new Error(`Outline Room door Blender source failed: ${built.status}`);
  const quantizedSource = path.join(dir, 'outline-door-quantized.glb');
  const doorQuantize = ['--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '14', '--quantize-color', '8'];
  const quantized = spawnSync('pnpm', ['exec', 'gltf-transform', 'quantize', source, quantizedSource, ...doorQuantize], { cwd: root, stdio: 'inherit' });
  if (quantized.status !== 0) throw new Error('Outline Room door source quantization failed');
  const bytes = await readFile(quantizedSource);
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.byteLength) {
    throw new Error('Outline Room door export is not a valid binary glTF');
  }
  const jsonLength = bytes.readUInt32LE(12);
  const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const unsupported = (document.extensionsRequired ?? []).filter(extension => extension !== 'KHR_mesh_quantization');
  if (document.images?.length || document.buffers?.some(buffer => buffer.uri !== undefined) || unsupported.length) {
    throw new Error(`Outline Room door must be texture-free and self-contained; unsupported extensions: ${unsupported.join(', ') || 'none'}`);
  }
  const compressed = gzipSync(bytes, { level: 9 });
  const model = path.join(root, 'apps/web/src/assets/outline-door.glb.gz');
  await writeFile(model, compressed);
  console.log(`Outline Room door: ${(compressed.byteLength / 1024).toFixed(1)} KiB gzip (${bytes.byteLength} byte quantized GLB)`);
}

// Authored source bytes are checked independently of the deterministic scene capture.
await mkdir(cache, { recursive: true });
const inputs = new Map();
for (const space of spaces) {
  const input = await sourceInputs(root, space);
  inputs.set(space, input.hash);
  await writeFile(path.join(cache, `${space}-inputs.json`), `${JSON.stringify(input, null, 2)}\n`);
  if (checking) {
    const manifestPath = path.join(bakedAssetDir, `${space}.manifest.json`);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assertSourceFresh(space, manifest, input.hash);
    if (space === 'annex-codex') await assertAnnexRuntimeModelFresh(manifest);
    if (space === 'great-atrium') await assertGreatAtriumRuntimeModelFresh(manifest);
    if (space === 'apartment') await assertApartmentRuntimeModelFresh(manifest);
    console.log(`${space}: source fingerprint matches ${input.hash} (${input.files.length} files)`);
  }
}

// Portable freshness checks need only authored bytes; do not start a browser or Blender in CI.
if (checking) process.exit(0);

const { chromium } = require('@playwright/test');
const port = Number(process.env.BAKE_PORT ?? 5186);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BAKE_PORT must be a valid TCP port');
const server = spawn('pnpm', ['--filter', '@tqw/web', 'dev', '--config', '../../scripts/bake/vite.config.ts', '--port', String(port), '--strictPort'], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', data => { serverLog += data; });
server.stderr.on('data', data => { serverLog += data; });
let browser;
try {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Dev server did not start: ${serverLog}`)), 15_000);
    server.on('exit', code => { clearTimeout(timeout); reject(new Error(`Dev server exited: ${code} ${serverLog}`)); });
    server.stdout.on('data', () => {
      if (serverLog.replace(ansiEscape, '').includes('Local:')) { clearTimeout(timeout); resolve(); }
    });
  });

  const angle = process.env.BAKE_BROWSER_ANGLE ?? (process.platform === 'darwin' ? 'metal' : 'swiftshader');
  if (!['metal', 'swiftshader'].includes(angle)) throw new Error('BAKE_BROWSER_ANGLE must be metal or swiftshader');
  // Canvas export is only for Blender; rendered pixels never enter bake freshness checks.
  browser = await chromium.launch({ chromiumSandbox: true, args: [`--use-angle=${angle}`, '--ignore-gpu-blocklist', '--disable-accelerated-2d-canvas', ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : [])] });

  for (const space of spaces) {
    const started = performance.now();
    const sourceHash = inputs.get(space);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Etc/UTC' });
    await page.clock.setFixedTime(new Date('2026-10-14T12:00:00.000Z'));
    page.on('pageerror', error => console.error(error.message));
    for (let attempt = 0; ; attempt++) {
      try {
        await page.goto(`http://127.0.0.1:${port}/bake.html?space=${space}`);
        break;
      } catch (error) {
        if (attempt > 100 || server.exitCode !== null) throw new Error(`${error}\n${serverLog}`);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    if (space === 'corridor') {
      // The corridor's static world is bound after the visitor reaches its interactive view.
      // Reproduce that normal entrance before waiting for its capture hook or the baked door frame.
      await page.waitForFunction(() => document.querySelector('.tqw-site')?.getAttribute('data-spine') === 'entrance', null, { timeout: 60_000 });
      await page.evaluate(() => window.scrollTo(0, window.innerHeight * 2.6));
      await page.waitForFunction(() => document.querySelector('.tqw-site')?.getAttribute('data-spine') === 'corridor', null, { timeout: 60_000 });
      await page.getByRole('link', { name: 'Enter The Quiet Works' }).click();
      await page.waitForFunction(() => document.querySelector('.tqw-site')?.getAttribute('data-engaged') === 'true', null, { timeout: 60_000 });
    }
    await page.waitForFunction(() => !!window.__bake, null, { timeout: 180_000 });

    if (space === 'corridor' && !checking) {
      for (const kind of ['point', 'spot']) {
        const measured = await page.evaluate(lightKind => window.__bake.calibrate(lightKind), kind);
        await writeFile(path.join(cache, `calibration-three-${kind}.json`), JSON.stringify(measured, null, 2));
        const calibrationFile = path.join(cache, `calibration-blender-${kind}.json`);
        const calibration = spawnSync(process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender', ['-b', '--factory-startup', '--python-exit-code', '1', '--python', 'scripts/bake/calibrate.py', '--', calibrationFile, kind, String(measured.blenderPower)], { cwd: root, stdio: 'inherit' });
        if (calibration.status !== 0) throw new Error('Blender calibration failed');
        const other = JSON.parse(await readFile(calibrationFile, 'utf8'));
        const difference = Math.abs(measured.irradiance - other.irradiance) / other.irradiance;
        if (difference > measured.tolerance) throw new Error(`Light calibration exceeds tolerance: ${difference}`);
        console.log(`Calibration ${kind}: three ${measured.irradiance}, Blender ${other.irradiance}, difference ${(difference * 100).toFixed(3)}%`);
      }
    }

    await prepareBakeCapture(page, space);
    const result = await page.evaluate(hash => window.__bake.export(hash), sourceHash);
    result.manifest.sourceHash = sourceHash;
    const manifestPath = path.join(bakedAssetDir, `${space}.manifest.json`);
    if (checking) {
      await writeFile(path.join(cache, `${space}-checked.json`), `${JSON.stringify(result.manifest, null, 2)}\n`);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      const staticMismatch = manifest.hash !== result.manifest.hash
        || manifest.materialHash !== result.manifest.materialHash
        || manifest.baselineHash !== result.manifest.baselineHash
        || manifest.atlases.some(atlas => atlas.encoding !== 'srgb-scale');
      if (staticMismatch) throw new Error(`Stale ${space} static bake; run pnpm bake ${space}`);
      console.log(`${space}: static fingerprint matches ${manifest.hash}`);
      await page.close();
      continue;
    }

    const dir = path.join(cache, space);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'source.glb'), Buffer.from(result.glb, 'base64'));
    await writeFile(path.join(dir, 'source.json'), `${JSON.stringify(result.manifest, null, 2)}\n`);
    await page.close();

    const blender = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
    let bakeScript = 'scripts/bake/bake.py';
    let bakeEnv = process.env;
    if (space === 'annex-codex') {
      bakeScript = 'scripts/blender/rooms/annex-codex/bake.py';
      bakeEnv = { ...process.env, TQW_BAKE_HELPERS_DIR: path.join(root, 'scripts/bake') };
    } else if (space === 'great-atrium') {
      bakeScript = 'scripts/blender/rooms/great-atrium/bake.py';
      bakeEnv = { ...process.env, TQW_BAKE_HELPERS_DIR: path.join(root, 'scripts/bake') };
    } else if (space === 'apartment') {
      bakeScript = 'scripts/blender/rooms/apartment/bake.py';
    }
    if (space === 'apartment') {
      await runApartmentBlender(['-b', '--factory-startup', '--python-exit-code', '1', '--python', bakeScript, '--', dir],
        path.join(dir, 'baked.glb'), 'Apartment static lighting bake');
    } else {
      const bake = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', bakeScript, '--', dir], { cwd: root, env: bakeEnv, stdio: 'inherit' });
      if (bake.status !== 0) throw new Error(`Blender failed: ${bake.status}`);
    }
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    if (space === 'annex-codex') manifest.runtimeModelHash = annexRuntimeModelHash;
    if (space === 'great-atrium') manifest.runtimeModelHash = greatAtriumRuntimeModelHash;
    if (space === 'apartment') manifest.runtimeModelHash = apartmentRuntimeModelHash;
    let bytes = 0;
    const codec = [];
    for (const atlas of manifest.atlases) {
      const encoded = spawnSync('cwebp', webpArgs(path.join(dir, atlas.file.replace('.webp', '.png')), path.join(dir, atlas.file)), { cwd: root, stdio: 'inherit' });
      if (encoded.status !== 0) throw new Error('cwebp encoding failed');
      const error = await measureEncoding(browser, path.join(dir, atlas.file.replace('.webp', '.png')), path.join(dir, atlas.file), atlas.scale);
      if (error.maxSteps > 2) throw new Error('WebP changed more than two encoded steps');
      codec.push({ file: atlas.file, ...error });
      atlas.bytes = (await stat(path.join(dir, atlas.file))).size;
      bytes += atlas.bytes;
    }
    await writeFile(path.join(dir, 'codec.json'), `${JSON.stringify(codec, null, 2)}\n`);
    const lightmapBudget = space === 'corridor' || space === 'annex-codex' ? 400_000 : space === 'great-atrium' ? 240_000 : space === 'exchange' ? 1_000_000 : 800_000;
    if (bytes > lightmapBudget) throw new Error(`${space} lightmaps exceed budget: ${bytes} > ${lightmapBudget}`);

    const out = bakedAssetDir;
    const roomBits = space === 'corridor'
      ? { ...BAKE_GEOMETRY_BITS, texcoord: 12 }
      : space === 'annex-codex'
      ? { position: 12, normal: 8, texcoord: 12, color: 8 }
      : space === 'great-atrium'
      ? { position: 12, normal: 8, texcoord: 12, color: 8 }
      : space === 'office'
        ? { position: 16, normal: 12, texcoord: 16, color: 8 }
        : BAKE_GEOMETRY_BITS;
    const quantized = spawnSync('pnpm', ['exec', 'gltf-transform', ...quantizeBakeArgs(path.join(dir, 'baked.glb'), path.join(dir, 'quantized.glb'), roomBits)], { cwd: root, stdio: 'inherit' });
    if (quantized.status !== 0) throw new Error('Geometry encoding failed');
    const geometryFiles = await splitGeometry(path.join(dir, 'quantized.glb'), out, space);
    for (const atlas of manifest.atlases) await cp(path.join(dir, atlas.file), path.join(out, atlas.file));
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const emittedModule = assetsModuleSource({
      space,
      geometryFiles,
      atlasFiles: manifest.atlases.map(atlas => atlas.file),
      inlineAtlases: space === 'tomorrow-engine',
    });
    await writeFile(path.join(out, `${space}.ts`), emittedModule);
    console.log(`${space}: ${bytes} lightmap bytes; ${((performance.now() - started) / 1000).toFixed(1)}s; hash ${manifest.hash}`);
  }
} finally {
  await browser?.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* Already exited. */ }
}
