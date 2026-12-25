import { splitGeometry } from './split.mjs';
import { assetsModuleSource } from './assets-module.mjs';
import { prepareBakeCapture } from './capture.mjs';
import { BAKE_GEOMETRY_BITS, quantizeBakeArgs } from './geometry-encoding.mjs';
import { measureEncoding } from './measure-encoding.mjs';
import { webpArgs } from './webp.mjs';
import { bakeScriptFor } from './bake-script.mjs';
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
const availableSpaces = ['corridor', 'office', 'annex-codex', 'great-atrium', 'exchange', 'apartment', 'tomorrow-engine', 'codex-room'];
const requested = process.argv.find(value => availableSpaces.includes(value));
const spaces = checking ? (requested ? [requested] : availableSpaces) : [process.argv[2]];
if (spaces.some(space => !availableSpaces.includes(space))) throw new Error(`Usage: pnpm bake ${availableSpaces.join('|')}`);
const renderDirIndex = process.argv.indexOf('--render-dir');
const printJsonIndex = process.argv.indexOf('--print-json');
const codexRoomRenderDir = renderDirIndex >= 0 ? process.argv[renderDirIndex + 1] : undefined;
const codexRoomPrintJson = printJsonIndex >= 0 ? process.argv[printJsonIndex + 1] : undefined;
const codexRoomReuseAtlases = process.argv.includes('--reuse-atlases');
if (renderDirIndex >= 0 && !codexRoomRenderDir) throw new Error('--render-dir requires a directory');
if (printJsonIndex >= 0 && !codexRoomPrintJson) throw new Error('--print-json requires a file');
if (codexRoomReuseAtlases && process.argv[2] !== 'codex-room') throw new Error('--reuse-atlases is only for codex-room');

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
const codexRoomAssetDir = path.join(root, 'apps/web/src/chambers/codex-room/assets');
const codexRoomSourceModelPath = path.join(codexRoomAssetDir, 'codex-room.glb.gz');
const codexRoomRuntimeModelPath = path.join(codexRoomAssetDir, 'codex-room-runtime.glb.gz');
const heavyRunner = process.env.CODEX_HEAVY_RUNNER;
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

function decodedGlbData(bytes, label) {
  const document = documentFromGlb(bytes, label);
  let offset = 12;
  let binary;
  while (offset < bytes.byteLength) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    if (type === 0x004e4942) binary = bytes.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length;
  }
  if (!binary) throw new Error(`${label} has no binary buffer`);
  return { document, binary };
}

function readAtlasCoordinates(document, binary, accessorIndex) {
  const accessor = document.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'VEC2' || accessor.componentType !== 5126) {
    throw new Error('Decoded material atlas coordinates are not FLOAT VEC2');
  }
  const view = document.bufferViews?.[accessor.bufferView ?? -1];
  if (!view) throw new Error('Decoded material atlas coordinates have no buffer view');
  const stride = view.byteStride ?? 8;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  return Array.from({ length: accessor.count }, (_, index) => {
    const offset = start + index * stride;
    return [data.getFloat32(offset, true), data.getFloat32(offset + 4, true)];
  });
}

function readTriangleIndices(document, binary, primitive, positionCount) {
  if (primitive.indices === undefined) return Array.from({ length: positionCount }, (_, index) => index);
  const accessor = document.accessors?.[primitive.indices];
  const view = document.bufferViews?.[accessor?.bufferView ?? -1];
  if (!accessor || accessor.type !== 'SCALAR' || !view) throw new Error('Decoded triangle indices are invalid');
  const componentBytes = { 5121: 1, 5123: 2, 5125: 4 };
  const bytesPerIndex = componentBytes[accessor.componentType];
  if (!bytesPerIndex) throw new Error('Decoded triangle indices use an unsupported component type');
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = view.byteStride ?? bytesPerIndex;
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  const read = accessor.componentType === 5121 ? (offset) => data.getUint8(offset)
    : accessor.componentType === 5123 ? (offset) => data.getUint16(offset, true)
      : (offset) => data.getUint32(offset, true);
  return Array.from({ length: accessor.count }, (_, index) => read(start + index * stride));
}

function assertDecodedMaterialUvAreas(document, binary) {
  const criticalParts = new Set(['CR_BinderCradle', 'CR_RepairLinen', 'CR_RepairThread', 'doorLeaf']);
  const seen = new Set();
  let totalTriangles = 0;
  for (const node of document.nodes ?? []) {
    const part = node.extras?.modelPart ?? node.name?.replace(/__geometry$/, '');
    if (!criticalParts.has(part) || node.mesh === undefined) continue;
    const mesh = document.meshes?.[node.mesh];
    if (!mesh) throw new Error(`Decoded critical material mesh is missing: ${part}`);
    let partTriangles = 0;
    let degenerate = 0;
    for (const primitive of mesh.primitives ?? []) {
      const atlasAccessor = primitive.attributes?._ATLAS;
      if (atlasAccessor === undefined) continue;
      if ((primitive.mode ?? 4) !== 4) throw new Error(`Decoded ${part} material mesh is not triangulated`);
      const coordinates = readAtlasCoordinates(document, binary, atlasAccessor);
      const positionAccessor = document.accessors?.[primitive.attributes.POSITION ?? -1];
      if (!positionAccessor) throw new Error(`Decoded ${part} material mesh has no positions`);
      const indices = readTriangleIndices(document, binary, primitive, positionAccessor.count);
      if (indices.length % 3) throw new Error(`Decoded ${part} material index count is not triangular`);
      for (let index = 0; index < indices.length; index += 3) {
        const a = coordinates[indices[index]];
        const b = coordinates[indices[index + 1]];
        const c = coordinates[indices[index + 2]];
        if (!a || !b || !c) throw new Error(`Decoded ${part} material index references a missing UV`);
        const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5;
        degenerate += Number(area <= 1e-12);
        partTriangles += 1;
      }
    }
    if (!partTriangles) throw new Error(`Decoded critical material UVs are missing on ${part}`);
    console.log(`Codex Room decoded material UV ${part}: ${degenerate}/${partTriangles} degenerate triangles`);
    if (degenerate) throw new Error(`Decoded material UV mapping has ${degenerate} degenerate triangles on ${part}`);
    seen.add(part);
    totalTriangles += partTriangles;
  }
  const missing = [...criticalParts].filter(part => !seen.has(part));
  if (missing.length) throw new Error(`Decoded material UV checks omitted: ${missing.join(', ')}`);
  return totalTriangles;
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

async function assertCodexRoomRuntimeModelFresh(manifest) {
  const actual = createHash('sha256').update(await readFile(codexRoomRuntimeModelPath)).digest('hex');
  assertRuntimeModelFresh('codex-room', manifest, actual);
}

function assertCodexNodes(document, rig, label) {
  const nodes = document.nodes ?? [];
  const byName = new Map(nodes.map((node, index) => [node.name, { node, index }]));
  const missing = rig.modelNodes.required.filter(name => !byName.has(name));
  const missingAnchors = Object.keys(rig.anchors).filter(name => !byName.has(name));
  if (missing.length || missingAnchors.length) throw new Error(`${label} omitted rig nodes: ${[...missing, ...missingAnchors].join(', ')}`);
  const parents = new Map();
  for (const [parentIndex, parent] of nodes.entries()) for (const childIndex of parent.children ?? []) parents.set(nodes[childIndex]?.name, parent.name);
  for (const [child, parent] of Object.entries(rig.modelNodes.parentContracts)) {
    if (parents.get(child) !== parent) throw new Error(`${label} changed parent contract for ${child}`);
  }
  for (const [name, { node }] of byName) {
    if (node.scale?.some(value => value <= 0)) throw new Error(`${label} has non-positive scale on ${name}`);
    if (node.extras?.anchor && !rig.anchors[name]) throw new Error(`${label} has an unregistered anchor ${name}`);
  }
  return nodes;
}

async function runCodexBlender(args, output, label) {
  if (!heavyRunner) throw new Error('Set CODEX_HEAVY_RUNNER to the machine-wide heavy-command lock wrapper');
  const previous = await stat(output).catch(() => null);
  const blender = process.env.BLENDER ?? '/opt/homebrew/bin/blender';
  const built = spawnSync('bash', [heavyRunner, 'codex-blender', blender, ...args], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) throw new Error(`${label}: controlled Blender command exited ${built.status}`);
  const next = await stat(output).catch(() => null);
  if (!next || next.size === 0 || (previous && previous.size === next.size && previous.mtimeMs === next.mtimeMs)) {
    throw new Error(`${label}: output mtime and size did not change: ${output}`);
  }
}

async function prepareCodexRoomModels(cacheDir) {
  await mkdir(cacheDir, { recursive: true });
  await mkdir(codexRoomAssetDir, { recursive: true });
  const source = path.join(cacheDir, 'codex-room-source.glb');
  const reviewArgs = [];
  if (codexRoomRenderDir) reviewArgs.push('--render-dir', codexRoomRenderDir);
  if (codexRoomPrintJson) reviewArgs.push('--print-json', codexRoomPrintJson);
  if (codexRoomReuseAtlases) reviewArgs.push('--reuse-atlases');
  await runCodexBlender([
    '-b', '--factory-startup', '--python-exit-code', '1',
    '--python', 'scripts/blender/rooms/codex-room/build.py', '--', source, ...reviewArgs,
  ], source, 'Codex Room source fabrication');
  const sourceBytes = await readFile(source);
  const sourceDocument = documentFromGlb(sourceBytes, 'Codex Room source model');
  if (sourceDocument.buffers?.some(buffer => buffer.uri !== undefined)
    || sourceDocument.images?.some(image => image.bufferView === undefined && !image.uri?.startsWith('data:'))) {
    throw new Error('Codex Room source model must be self-contained');
  }
  const rig = JSON.parse(await readFile(path.join(root, 'apps/web/src/chambers/codex-room/rig.json'), 'utf8'));
  assertCodexNodes(sourceDocument, rig, 'Codex Room source model');
  const sourceGzip = gzipSync(sourceBytes, { level: 9, mtime: 0 });
  const sourceBudget = rig.budgets.sourceCompressedMaxBytes ?? rig.budgets.sourceModelBytesMax;
  if (sourceGzip.byteLength > sourceBudget) throw new Error(`Codex Room source model exceeds gzip budget: ${sourceGzip.byteLength} > ${sourceBudget}`);
  await writeFile(codexRoomSourceModelPath, sourceGzip);

  const sourcePath = path.join(cacheDir, 'codex-room-runtime-source.glb');
  const prunedPath = path.join(cacheDir, 'codex-room-runtime-pruned.glb');
  const runtimePath = path.join(cacheDir, 'codex-room-runtime-draco.glb');
  await writeFile(sourcePath, sourceBytes);
  const pruning = spawnSync('pnpm', ['exec', 'gltf-transform', 'prune', sourcePath, prunedPath,
    '--keep-leaves', 'true', '--keep-attributes', 'true'], { cwd: root, stdio: 'inherit' });
  if (pruning.status !== 0) throw new Error('Codex Room runtime pruning failed');
  const optimized = spawnSync('pnpm', [
    'exec', 'gltf-transform', 'draco', prunedPath, runtimePath,
    '--method', 'edgebreaker', '--encode-speed', '5', '--decode-speed', '5',
    '--quantize-position', '14', '--quantize-normal', '10', '--quantize-texcoord', '14', '--quantize-color', '8',
  ], { cwd: root, stdio: 'inherit' });
  if (optimized.status !== 0) throw new Error('Codex Room Draco compression failed');
  const runtimeBytes = await readFile(runtimePath);
  const runtimeDocument = documentFromGlb(runtimeBytes, 'Codex Room Draco runtime model');
  const allowed = new Set(['EXT_texture_webp', 'KHR_draco_mesh_compression', 'KHR_mesh_quantization']);
  const unsupported = (runtimeDocument.extensionsRequired ?? []).filter(extension => !allowed.has(extension));
  if (!runtimeDocument.extensionsRequired?.includes('KHR_draco_mesh_compression')
    || runtimeDocument.buffers?.some(buffer => buffer.uri !== undefined) || unsupported.length) {
    throw new Error(`Codex Room Draco model is invalid: ${unsupported.join(', ') || 'missing Draco or external data'}`);
  }
  assertCodexNodes(runtimeDocument, rig, 'Codex Room Draco runtime model');
  const decodedPath = path.join(cacheDir, 'codex-room-runtime-decoded.glb');
  const decoded = spawnSync('pnpm', ['exec', 'gltf-transform', 'copy', runtimePath, decodedPath], { cwd: root, stdio: 'inherit' });
  if (decoded.status !== 0) throw new Error('Codex Room decoded runtime material UV validation failed to decode Draco');
  const decodedData = decodedGlbData(await readFile(decodedPath), 'Codex Room decoded runtime model');
  const validatedTriangles = assertDecodedMaterialUvAreas(decodedData.document, decodedData.binary);
  console.log(`Codex Room decoded material UV validation: ${validatedTriangles} triangles`);
  const runtimeGzip = gzipSync(runtimeBytes, { level: 9, mtime: 0 });
  const runtimeBudget = rig.budgets.runtimeCompressedMaxBytes ?? rig.budgets.runtimeModelBytesMax;
  if (runtimeGzip.byteLength > runtimeBudget) throw new Error(`Codex Room runtime model exceeds gzip budget: ${runtimeGzip.byteLength} > ${runtimeBudget}`);
  await writeFile(codexRoomRuntimeModelPath, runtimeGzip);
  console.log(`Codex Room source ${sourceGzip.byteLength} bytes gzip; runtime ${runtimeGzip.byteLength} bytes gzip`);
  return createHash('sha256').update(runtimeGzip).digest('hex');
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
let codexRoomRuntimeModelHash;
if (!checking && spaces[0] === 'codex-room') {
  codexRoomRuntimeModelHash = await prepareCodexRoomModels(path.join(cache, 'codex-room-model'));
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
    if (space === 'codex-room') await assertCodexRoomRuntimeModelFresh(manifest);
    console.log(`${space}: source fingerprint matches ${input.hash} (${input.files.length} files)`);
  }
}

// Portable freshness checks need only authored bytes; do not start a browser or Blender in CI.
if (checking) process.exit(0);
if (spaces[0] === 'codex-room' && process.argv.includes('--models-only')) process.exit(0);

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
    const { script: bakeScript, env: bakeEnv } = bakeScriptFor(space, root);
    if (space === 'codex-room') {
      await runCodexBlender(['-b', '--factory-startup', '--python-exit-code', '1', '--python', bakeScript, '--', dir],
        path.join(dir, 'baked.glb'), 'Codex Room direct and indirect lighting bake');
    } else if (space === 'apartment') {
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
    if (space === 'codex-room') manifest.runtimeModelHash = codexRoomRuntimeModelHash;
    // The Codex Room has no runtime lights; without an atlas it can only fall back to text.
    if (space === 'codex-room' && !manifest.atlases?.length) throw new Error('Codex Room bake produced no lightmap atlas');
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
