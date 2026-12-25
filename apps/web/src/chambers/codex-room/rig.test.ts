import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_NODES } from './contract.ts';
import type { CodexRoomRig } from './scene/rig-types.ts';
import rigSource from './rig.json';
import { expect, it } from 'vitest';

const rig = rigSource as unknown as CodexRoomRig;

function readGlb(bytes: Buffer) {
  if (bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.byteLength) {
    throw new Error('Decoded Codex Room model is not a valid GLB');
  }
  let offset = 12;
  let document: Record<string, unknown> | undefined;
  let binary: Buffer | undefined;
  while (offset < bytes.byteLength) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) document = JSON.parse(chunk.toString('utf8').replace(/\0+$/g, '').trim());
    if (type === 0x004e4942) binary = chunk;
    offset += 8 + length;
  }
  if (!document || !binary) throw new Error('Decoded Codex Room model is missing a GLB JSON or binary chunk');
  return { document: document as {
    accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; normalized?: boolean; type: string }[];
    bufferViews?: { byteOffset?: number; byteLength: number; byteStride?: number }[];
    materials?: { name?: string }[];
    meshes?: { primitives: { attributes: Record<string, number>; material?: number; indices?: number }[] }[];
    nodes?: { name?: string; mesh?: number }[];
  }, binary };
}

function readVec2Accessor(document: ReturnType<typeof readGlb>['document'], binary: Buffer, accessorIndex: number): [number, number][] {
  const accessor = document.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'VEC2' || accessor.componentType !== 5126) throw new Error('Print UV accessor is not decoded FLOAT VEC2');
  const view = document.bufferViews?.[accessor.bufferView ?? -1];
  if (!view) throw new Error('Print UV accessor has no buffer view');
  const stride = view.byteStride ?? 8;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  return Array.from({ length: accessor.count }, (_, index) => {
    const offset = start + index * stride;
    return [data.getFloat32(offset, true), data.getFloat32(offset + 4, true)];
  });
}

function readVec3Accessor(document: ReturnType<typeof readGlb>['document'], binary: Buffer, accessorIndex: number): [number, number, number][] {
  const accessor = document.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'VEC3' || accessor.componentType !== 5126) throw new Error('Print position accessor is not decoded FLOAT VEC3');
  const view = document.bufferViews?.[accessor.bufferView ?? -1];
  if (!view) throw new Error('Print position accessor has no buffer view');
  const stride = view.byteStride ?? 12;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  return Array.from({ length: accessor.count }, (_, index) => {
    const offset = start + index * stride;
    return [data.getFloat32(offset, true), data.getFloat32(offset + 4, true), data.getFloat32(offset + 8, true)];
  });
}

function readIndexAccessor(document: ReturnType<typeof readGlb>['document'], binary: Buffer, accessorIndex: number): number[] {
  const accessor = document.accessors?.[accessorIndex];
  if (!accessor || accessor.type !== 'SCALAR') throw new Error('Triangle index accessor is not decoded SCALAR');
  const view = document.bufferViews?.[accessor.bufferView ?? -1];
  if (!view) throw new Error('Triangle index accessor has no buffer view');
  const component = accessor.componentType === 5121 ? { bytes: 1, read: (data: DataView, offset: number) => data.getUint8(offset) }
    : accessor.componentType === 5123 ? { bytes: 2, read: (data: DataView, offset: number) => data.getUint16(offset, true) }
      : accessor.componentType === 5125 ? { bytes: 4, read: (data: DataView, offset: number) => data.getUint32(offset, true) }
        : undefined;
  if (!component) throw new Error('Triangle index accessor uses an unsupported component type');
  const readIndex = component.read;
  const indexBytes = component.bytes;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength);
  return Array.from({ length: accessor.count }, (_, index) => readIndex(data, start + index * indexBytes));
}

it('keeps all print UVs through Draco export and decodes the printed index face', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');
  const chamber = path.join(root, 'apps/web/src/chambers/codex-room');
  const temp = await mkdtemp(path.join(tmpdir(), 'codex-room-print-uv-'));
  try {
    const compressed = gunzipSync(await readFile(path.join(chamber, 'assets/codex-room-runtime.glb.gz')));
    const input = path.join(temp, 'runtime.glb');
    const decodedPath = path.join(temp, 'decoded.glb');
    await writeFile(input, compressed);
    execFileSync('pnpm', ['exec', 'gltf-transform', 'copy', input, decodedPath], { cwd: root, stdio: 'pipe' });
    const { document, binary } = readGlb(await readFile(decodedPath));
    const printMaterial = document.materials?.findIndex(material => material.name === 'Codex | authenticated print carrier') ?? -1;
    expect(printMaterial).toBeGreaterThanOrEqual(0);

    const printPrimitives = (source: ReturnType<typeof readGlb>['document'], material: number) => (source.nodes ?? []).flatMap(node => {
      if (!node.name?.endsWith('__geometry') || node.mesh === undefined) return [];
      return (source.meshes?.[node.mesh]?.primitives ?? [])
        .filter(primitive => primitive.material === material)
        .map((primitive, primitiveIndex) => ({ node: node.name, primitiveIndex, primitive }));
    });
    const decodedPrints = printPrimitives(document, printMaterial);
    expect(decodedPrints).toHaveLength(13);
    for (const { primitive } of decodedPrints) expect(primitive.attributes.TEXCOORD_0).toBeDefined();

    const sourceBytes = gunzipSync(await readFile(path.join(chamber, 'assets/codex-room.glb.gz')));
    const { document: sourceDocument, binary: sourceBinary } = readGlb(sourceBytes);
    const sourcePrintMaterial = sourceDocument.materials?.findIndex(material => material.name === 'Codex | authenticated print carrier') ?? -1;
    expect(sourcePrintMaterial).toBeGreaterThanOrEqual(0);
    const authoredPrints = printPrimitives(sourceDocument, sourcePrintMaterial);
    expect(authoredPrints).toHaveLength(13);
    const duplicatePrint = authoredPrints.find(({ node }) => node === 'duplicateCard__geometry')?.primitive;
    const correctionPrint = authoredPrints.find(({ node }) => node === 'duplicateCorrection__geometry')?.primitive;
    expect(duplicatePrint).toBeDefined();
    expect(correctionPrint).toBeDefined();
    const duplicatePrintPositions = readVec3Accessor(sourceDocument, sourceBinary, duplicatePrint!.attributes.POSITION!);
    expect(Math.min(...duplicatePrintPositions.map(([, , z]) => z))).toBeCloseTo(-0.280, 3);
    expect(Math.max(...duplicatePrintPositions.map(([, , z]) => z))).toBeCloseTo(-0.006, 3);
    const duplicateNode = sourceDocument.nodes?.find(({ name }) => name === 'duplicateCard__geometry');
    const duplicateMesh = sourceDocument.meshes?.[duplicateNode?.mesh ?? -1];
    const stockPositions = (duplicateMesh?.primitives ?? [])
      .filter(primitive => primitive.material !== sourcePrintMaterial)
      .flatMap(primitive => readVec3Accessor(sourceDocument, sourceBinary, primitive.attributes.POSITION!));
    const cardSurface = stockPositions.filter(([x, y, z]) => Math.abs(x) <= 0.115 && Math.abs(y) < 0.001 && z >= -0.281 && z <= -0.005);
    expect(Math.max(...cardSurface.map(([, y]) => y))).toBeCloseTo(0.00049, 5);
    expect(Math.min(...cardSurface.map(([, y]) => y))).toBeCloseTo(-0.00049, 5);
    const correctionPrintPositions = readVec3Accessor(sourceDocument, sourceBinary, correctionPrint!.attributes.POSITION!);
    const correctionPrintUvs = readVec2Accessor(sourceDocument, sourceBinary, correctionPrint!.attributes.TEXCOORD_0!);
    const correctionCarrierIndices = correctionPrintUvs.flatMap(([u, v], index) => {
      const x = u * 4096;
      const y = v * 2048;
      return x >= 1880 - 0.1 && x <= 2800 + 0.1 && y >= 1360 - 0.1 && y <= 1408 + 0.1 ? [index] : [];
    });
    expect(correctionCarrierIndices).toHaveLength(4);
    const correctionCarrierUvs = correctionCarrierIndices.map(index => correctionPrintUvs[index]!)
      .map(([u, v]) => [Math.round(u * 4096), Math.round(v * 2048)] as const)
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    expect(correctionCarrierUvs).toEqual([
      [1880, 1360], [2800, 1360], [1880, 1408], [2800, 1408],
    ]);
    const correctionCarrierPositions = correctionCarrierIndices.map(index => correctionPrintPositions[index]!);
    correctionCarrierPositions.forEach(([, y]) => expect(y).toBeCloseTo(0.0005, 5));
    expect(Math.min(...correctionCarrierPositions.map(([, , z]) => z))).toBeCloseTo(-0.006, 3);
    expect(Math.max(...correctionCarrierPositions.map(([, , z]) => z))).toBeCloseTo(0.006, 3);
    const lampStemNode = sourceDocument.nodes?.find(node => node.name === 'CR_LampStem__geometry');
    expect(lampStemNode?.mesh).toBeDefined();
    const lampStemPositions = sourceDocument.meshes?.[lampStemNode!.mesh!]?.primitives.flatMap(primitive =>
      readVec3Accessor(sourceDocument, sourceBinary, primitive.attributes.POSITION!)) ?? [];
    for (const x of [-0.630, -0.410]) {
      const endpointError = Math.min(...lampStemPositions.map(([pointX, height, depth]) =>
        Math.hypot(pointX - x, height - 1.320, depth + 0.100)));
      expect(endpointError, `lamp crossbar endpoint at x=${x}`).toBeLessThan(0.0065);
    }
    const decodedByPrimitive = new Map(decodedPrints.map(item => [`${item.node}:${item.primitiveIndex}`, item.primitive]));
    for (const { node, primitiveIndex, primitive } of authoredPrints) {
      const decoded = decodedByPrimitive.get(`${node}:${primitiveIndex}`);
      expect(decoded?.attributes.TEXCOORD_0).toBeDefined();
      const authoredUv = readVec2Accessor(sourceDocument, sourceBinary, primitive.attributes.TEXCOORD_0!);
      const decodedUv = readVec2Accessor(document, binary, decoded!.attributes.TEXCOORD_0!);
      if (node === 'duplicateCard__geometry') {
        for (const [x, y] of [
          [2816, 8], [3736, 8], [2816, 248],
          [2816, 296], [3736, 296], [2816, 1104],
        ] as const) {
          const nearestPixelError = Math.min(...decodedUv.map(([sampleU, sampleV]) =>
            Math.hypot((sampleU - x / 4096) * 4096, (sampleV - y / 2048) * 2048)));
          expect(nearestPixelError, `${node} print chart corner [${x}, ${y}]`).toBeLessThan(0.1);
        }
        continue;
      }
      if (node === 'duplicateCorrection__geometry') {
        for (const [x, y] of [[1880, 1360], [2800, 1360], [1880, 1408], [2800, 1408]] as const) {
          const nearestPixelError = Math.min(...decodedUv.map(([sampleU, sampleV]) =>
            Math.hypot((sampleU - x / 4096) * 4096, (sampleV - y / 2048) * 2048)));
          expect(nearestPixelError, `${node} print chart corner [${x}, ${y}]`).toBeLessThan(0.1);
        }
        continue;
      }
      const upper = Math.max(...authoredUv.map(([, v]) => v));
      const lower = Math.min(...authoredUv.map(([, v]) => v));
      const left = Math.min(...authoredUv.map(([u]) => u));
      const right = Math.max(...authoredUv.map(([u]) => u));
      const landmarks = [[left, upper], [right, upper], [left, lower]] as const;
      for (const [u, v] of landmarks) {
        const nearestPixelError = Math.min(...decodedUv.map(([sampleU, sampleV]) => Math.hypot((sampleU - u) * 4096, (sampleV - v) * 2048)));
        expect(nearestPixelError, `${node} print chart corner`).toBeLessThan(0.1);
      }
    }

    const printedGuardTab = decodedPrints.find(({ node }) => node === 'guardTab__geometry')?.primitive;
    expect(printedGuardTab).toBeDefined();
    const guardTabPositions = readVec3Accessor(document, binary, printedGuardTab!.attributes.POSITION!);
    const guardTabUvs = readVec2Accessor(document, binary, printedGuardTab!.attributes.TEXCOORD_0!);
    const signedUvAreas = (primitive: { attributes: Record<string, number>; indices?: number }) => {
      const points = readVec2Accessor(document, binary, primitive.attributes.TEXCOORD_0!);
      const indices = primitive.indices === undefined
        ? points.map((_, index) => index)
        : readIndexAccessor(document, binary, primitive.indices);
      return Array.from({ length: indices.length / 3 }, (_, triangle) => {
        const [a, b, c] = indices.slice(triangle * 3, triangle * 3 + 3).map(index => points[index]!);
        return (b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]);
      });
    };
    const correctlyPrintedLeaf = decodedPrints.find(({ node }) => node === 'leaf1976__geometry')?.primitive;
    expect(correctlyPrintedLeaf).toBeDefined();
    const leafUvSigns = signedUvAreas(correctlyPrintedLeaf!).map(Math.sign);
    const guardUvSigns = signedUvAreas(printedGuardTab!).map(Math.sign);
    expect(guardUvSigns).toHaveLength(4);
    expect(new Set(guardUvSigns)).toEqual(new Set(leafUvSigns));
    const guardChart = (x: number, y: number, z: number) => {
      const closestIndex = guardTabPositions.reduce((best, position, index) => {
        const distance = Math.hypot(position[0] - x, position[1] - y, position[2] - z);
        return distance < best.distance ? { index, distance } : best;
      }, { index: -1, distance: Number.POSITIVE_INFINITY });
      expect(closestIndex.distance, `guardTab vertex [${x}, ${y}, ${z}]`).toBeLessThan(0.0001);
      const uv = guardTabUvs[closestIndex.index];
      if (!uv) throw new Error('Guard tag landmark has no decoded UV');
      return uv;
    };
    const atlasUv = (x: number, y: number) => [x / 4096, y / 2048] as const;
    const expectLandmark = (actual: readonly number[], x: number, y: number, label: string) => {
      const expected = atlasUv(x, y);
      expect(actual[0], `${label} U`).toBeCloseTo(expected[0], 5);
      expect(actual[1], `${label} V`).toBeCloseTo(expected[1], 5);
    };
    expectLandmark(guardChart(-0.010, -0.0009, 0.050), 2168, 1504, 'inner left start');
    expectLandmark(guardChart(-0.010, -0.0009, -0.050), 2568, 1504, 'inner left end');
    expectLandmark(guardChart(0.010, -0.0009, 0.050), 2168, 1424, 'inner right start');
    expectLandmark(guardChart(-0.010, 0.0009, 0.050), 2568, 1504, 'outer left start');
    expectLandmark(guardChart(-0.010, 0.0009, -0.050), 2168, 1504, 'outer left end');
    expectLandmark(guardChart(0.010, 0.0009, 0.050), 2568, 1424, 'outer right start');

    const printedIndex = decodedPrints.find(({ node }) => node === 'indexBoard__geometry')?.primitive;
    expect(printedIndex).toBeDefined();
    const uv = readVec2Accessor(document, binary, printedIndex!.attributes.TEXCOORD_0!);
    const bounds = {
      minU: Math.min(...uv.map(([u]) => u)),
      maxU: Math.max(...uv.map(([u]) => u)),
      minV: Math.min(...uv.map(([, v]) => v)),
      maxV: Math.max(...uv.map(([, v]) => v)),
    };
    expect(bounds.minU).toBeCloseTo(8 / 4096, 4);
    expect(bounds.maxU).toBeCloseTo(928 / 4096, 4);
    expect(bounds.minV).toBeCloseTo(8 / 2048, 4);
    expect(bounds.maxV).toBeCloseTo(1568 / 2048, 4);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

it('keeps both guard-tag faces in the same readable UV orientation as leaf three', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');
  const chamber = path.join(root, 'apps/web/src/chambers/codex-room');
  const sourcePath = process.env.CODEX_ROOM_SOURCE_GLB ?? path.join(chamber, 'assets/codex-room.glb.gz');
  const { document, binary } = readGlb(gunzipSync(await readFile(sourcePath)));
  const printMaterial = document.materials?.findIndex(material => material.name === 'Codex | authenticated print carrier') ?? -1;
  expect(printMaterial).toBeGreaterThanOrEqual(0);
  const primitiveFor = (nodeName: string) => {
    const node = document.nodes?.find(item => item.name === nodeName);
    return document.meshes?.[node?.mesh ?? -1]?.primitives.find(item => item.material === printMaterial);
  };
  const printedGuardTab = primitiveFor('guardTab__geometry');
  const correctlyPrintedLeaf = primitiveFor('leaf1976__geometry');
  expect(printedGuardTab).toBeDefined();
  expect(correctlyPrintedLeaf).toBeDefined();
  const signedUvAreas = (primitive: { attributes: Record<string, number>; indices?: number }) => {
    const points = readVec2Accessor(document, binary, primitive.attributes.TEXCOORD_0!);
    const indices = primitive.indices === undefined ? points.map((_, index) => index)
      : readIndexAccessor(document, binary, primitive.indices);
    return Array.from({ length: indices.length / 3 }, (_, triangle) => {
      const [a, b, c] = indices.slice(triangle * 3, triangle * 3 + 3).map(index => points[index]!);
      return Math.sign((b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]));
    });
  };
  const leafSigns = signedUvAreas(correctlyPrintedLeaf!);
  const guardSigns = signedUvAreas(printedGuardTab!);
  expect(guardSigns).toHaveLength(4);
  expect(new Set(guardSigns)).toEqual(new Set(leafSigns));
});

it('keeps the binder-cradle material atlas triangles nondegenerate after Draco decode', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');
  const chamber = path.join(root, 'apps/web/src/chambers/codex-room');
  const temp = await mkdtemp(path.join(tmpdir(), 'codex-room-cradle-uv-'));
  try {
    const compressed = gunzipSync(await readFile(path.join(chamber, 'assets/codex-room-runtime.glb.gz')));
    const input = path.join(temp, 'runtime.glb');
    const decodedPath = path.join(temp, 'decoded.glb');
    await writeFile(input, compressed);
    execFileSync('pnpm', ['exec', 'gltf-transform', 'copy', input, decodedPath], { cwd: root, stdio: 'pipe' });
    const { document, binary } = readGlb(await readFile(decodedPath));
    const cradleNode = document.nodes?.find(node => node.name === 'CR_BinderCradle__geometry');
    expect(cradleNode?.mesh).toBeDefined();
    const primitives = document.meshes?.[cradleNode!.mesh!]?.primitives ?? [];
    const degenerate = primitives.reduce((count, primitive) => {
      const points = readVec2Accessor(document, binary, primitive.attributes._ATLAS!);
      const indices = primitive.indices === undefined
        ? points.map((_, index) => index)
        : readIndexAccessor(document, binary, primitive.indices);
      return count + Array.from({ length: indices.length / 3 }, (_, triangle) => {
        const [a, b, c] = indices.slice(triangle * 3, triangle * 3 + 3).map(index => points[index]!);
        const area = Math.abs((b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0])) * 0.5;
        return area <= 1e-12 ? 1 : 0;
      }).reduce<number>((sum, value) => sum + value, 0);
    }, 0);
    expect(degenerate).toBe(0);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

it('allocates front and reverse moving-light charts for the second turning leaf', () => {
  const size = rig.lighting.movingAtlas.size as readonly number[];
  const cellSize = rig.lighting.movingAtlas.cellSize as readonly number[];
  const physicalCapacity = Math.floor(size[0]! / cellSize[0]!) * Math.floor(size[1]! / cellSize[1]!);
  expect(rig.lighting.movingAtlas.frontAndReverseSeparate).toBe(true);
  expect(rig.lighting.movingAtlas.capacity).toBe(54);
  expect(physicalCapacity).toBeGreaterThanOrEqual(52);
  expect(rig.lighting.poseSamples.leaf1972).toEqual([0, 45, 90, 135, 165]);
  expect(rig.lighting.contactMasks).toContainEqual({
    node: 'leaf1972', support: 'CR_BinderCradle', clearAngle: 145,
  });
});

it('matches the merged node contract and owns every authored anchor', () => {
  expect(rig.modelNodes.required).toEqual(MODEL_NODES);
  expect(Object.keys(rig.modelNodes.parentContracts)).toHaveLength(MODEL_NODES.length - 1);
  for (const [child, parent] of Object.entries(rig.modelNodes.parentContracts)) {
    expect(rig.modelNodes.required).toContain(child);
    expect(rig.modelNodes.required).toContain(parent);
  }
  expect(Object.keys(rig.anchors)).toHaveLength(52);
  for (const anchor of Object.values(rig.anchors)) expect(rig.modelNodes.required).toContain(anchor.parent);
});

it('keeps every joint inside its authored range and provides both station camera sizes', () => {
  expect(Object.keys(rig.joints)).toHaveLength(12);
  expect(rig.joints.indexBoard?.geometryFrameOffsetDegrees).toBe(-90);
  const duplicateAuthority = rig.anchors.A_DuplicateAuthority;
  const originalAuthority = rig.anchors.A_Leaf3Authority;
  expect(duplicateAuthority?.detail?.widthMm).toBe(210);
  expect(duplicateAuthority?.detail?.heightMm).toBe(24);
  expect(Math.abs((rig.joints.duplicateCard!.pivot[2] + duplicateAuthority!.position[2])
    - (rig.joints.leaf1976!.pivot[2] + originalAuthority!.position[2]))).toBeCloseTo(0.082, 3);
  for (const [name, joint] of Object.entries(rig.joints)) {
    expect(joint.node).toBe(name);
    expect(rig.modelNodes.parentContracts[name]).toBe(joint.parent);
    if (name !== 'indexBoard') {
      expect(joint.rest).toBeGreaterThanOrEqual(joint.minimum);
      expect(joint.rest).toBeLessThanOrEqual(joint.maximum);
    }
    expect(Math.abs(joint.travel)).toBe(joint.maximum - joint.minimum);
  }
  for (const station of ['index', 'binder', 'frame']) {
    expect(rig.cameras[station]?.desktop.position).toHaveLength(3);
    expect(rig.cameras[station]?.phone.position).toHaveLength(3);
  }
  for (const rectangle of Object.values(rig.lettering.authorityFields)) expect(rectangle.slice(2)).toEqual([210, 24]);
  expect(rig.lettering.authorityFields.index).toEqual([10, 100, 210, 24]);
  expect(rig.cameras['index-evidence']?.phone.orthographicWidthMm).toBeCloseTo(272.35, 2);
  expect(rig.cameras.comparison?.phone.orthographicWidthMm).toBeCloseTo(272.35, 2);
  const camera = rig.cameras['index-evidence']!.phone;
  const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, index) => sum + value * b[index]!, 0);
  const normalize = (value: readonly number[]) => {
    const length = Math.hypot(...value);
    return value.map(component => component / length);
  };
  const forward = normalize(camera.target.map((value, index) => value - camera.position[index]!));
  const cameraUp = normalize(camera.up ?? [0, 1, 0]);
  const right = normalize([
    forward[1]! * cameraUp[2]! - forward[2]! * cameraUp[1]!,
    forward[2]! * cameraUp[0]! - forward[0]! * cameraUp[2]!,
    forward[0]! * cameraUp[1]! - forward[1]! * cameraUp[0]!,
  ]);
  const pageAngle = (rig.joints.indexBoard!.rest + 18 + rig.joints.indexBoard!.geometryFrameOffsetDegrees!) * Math.PI / 180;
  const paperWidth = [1, 0, 0];
  const paperUp = [0, Math.cos(pageAngle), Math.sin(pageAngle)];
  const projectedWidth = 390 * 210 / camera.orthographicWidthMm! * Math.abs(dot(right, paperWidth));
  const projectedHeight = 390 * 24 / camera.orthographicWidthMm! * Math.abs(dot(cameraUp, paperUp));
  expect(projectedWidth).toBeGreaterThanOrEqual(120);
  expect(projectedHeight).toBeGreaterThanOrEqual(20);
  expect(projectedWidth).toBeCloseTo(300.72, 1);
  expect(projectedHeight).toBeCloseTo(34.37, 1);
});

it('keeps the index board at its corrected reading angle with regenerated face anchors and cameras', () => {
  expect(rig.joints.indexBoard?.pivot).toEqual([-0.63, 0.847, -0.178]);
  expect(rig.joints.indexBoard?.axis).toEqual([1, 0, 0]);
  expect([rig.joints.indexBoard?.rest, rig.joints.indexBoard?.maximum, rig.joints.indexBoard?.geometryFrameOffsetDegrees]).toEqual([42, 18, -90]);
  expect(rig.anchors.A_IndexBoard?.position).toEqual([0, 0.00152, -0.195]);
  expect(rig.anchors.A_IndexStop?.position).toEqual([-0.63, 1.0036, -0.2667]);
  expect(rig.anchors.A_IndexTable?.position).toEqual([0, 0.00152, -0.321]);
  expect(rig.anchors.A_IndexAuthority?.position).toEqual([0, 0.00152, -0.253]);
  expect(rig.anchors.A_IndexAuthority?.corners).toEqual([
    [-0.105, 0.00152, -0.265], [0.105, 0.00152, -0.265],
    [0.105, 0.00152, -0.241], [-0.105, 0.00152, -0.241],
  ]);
  const evidence = rig.cameras['index-evidence']!.phone;
  expect(evidence.position).toEqual([-0.63, 1.1325, -0.2735]);
  expect(evidence.target).toEqual([-0.63, 1.1025, -0.3255]);
  expect(evidence.up).toEqual([0, 0.866025, -0.5]);
  expect(evidence.nearClipMm).toBe(1);
  expect(evidence.principalPoint).toEqual([195, 320]);
  const memo = rig.cameras['index-memo']!.phone;
  expect(memo.position).toEqual([-0.63, 0.962, -0.175]);
  expect(memo.target).toEqual([-0.63, 0.932, -0.227]);
  expect(memo.orthographicWidthMm).toBeCloseTo(272.35, 2);
});

it('places the cover, three leaves, and numbered tab anchors at Astra’s binding coordinates', () => {
  const cover = rig.joints.registerCover!;
  expect(cover.pivot).toEqual([0.008, 0.8025, -0.395]);
  expect(cover.axis).toEqual([0, 0, -1]);
  expect([cover.rest, cover.minimum, cover.maximum, cover.travel]).toEqual([0, -170, 0, -170]);
  expect(rig.anchors.A_Cover?.position).toEqual([0.14, 0.0035, 0]);

  const leaves = [rig.joints.leaf1974!, rig.joints.leaf1972!, rig.joints.leaf1976!];
  expect(leaves.map(joint => joint.pivot)).toEqual([
    [0.02, 0.802, -0.35], [0.02, 0.802, -0.35], [0.02, 0.799, -0.35],
  ]);
  expect([rig.anchors.A_Leaf1?.position, rig.anchors.A_Leaf2?.position, rig.anchors.A_Leaf3?.position]).toEqual([
    [0.125, 0.0004, 0], [0.125, -0.0013, 0], [0.125, 0, 0],
  ]);
  const tabCenters = [
    [rig.joints.leaf1974!.pivot, rig.anchors.A_Tab1!.position],
    [rig.joints.leaf1972!.pivot, rig.anchors.A_Tab2!.position],
    [rig.joints.leaf1976!.pivot, rig.anchors.A_Tab3!.position],
  ] as const;
  const tabCentersMm = tabCenters.map(([pivot, position]) => [
    pivot[0] + position[0], -pivot[2] - position[2], pivot[1] + position[1],
  ].map(value => Number((value * 1000).toFixed(1))));
  expect(tabCentersMm).toEqual([[270, 458, 802.4], [270, 350, 800.7], [270, 242, 799]]);
  expect([rig.anchors.A_Tab1?.position, rig.anchors.A_Tab2?.position, rig.anchors.A_Tab3?.position]).toEqual([
    [0.25, 0.0004, -0.108], [0.25, -0.0013, 0], [0.25, 0, 0.108],
  ]);
  expect(rig.cameras['leaf-1-evidence']?.phone.position).toEqual([0.145, 1, -0.395]);
  expect(rig.cameras['leaf-1-evidence']?.phone.target).toEqual([0.145, 0.8024, -0.395]);
  expect(rig.cameras['leaf-1-evidence']?.phone.principalPoint).toEqual([195, 320]);
  expect(rig.cameras['leaf-1-evidence']?.phone.orthographicWidthMm).toBeCloseTo(272.35, 2);
  expect(rig.cameras['leaf-2-evidence']?.phone.target).toEqual([0.145, 0.8007, -0.395]);
  expect(rig.cameras['leaf-3-evidence']?.phone.target).toEqual([0.145, 0.799, -0.395]);
});

it('centres the schedule anchor and the schedule and cover inspection cameras', () => {
  expect(rig.anchors.A_Schedule?.position).toEqual([0, -0.0021, -0.145]);
  const schedule = rig.cameras.schedule!;
  expect(schedule.phone.position).toEqual([0, 0.9434, -0.54]);
  expect(schedule.phone.target).toEqual([-0.11, 0.82523, -0.54]);
  expect(schedule.phone.up).toEqual([0, 0, -1]);
  expect(schedule.phone.principalPoint).toEqual([195, 280]);
  expect(schedule.phone.orthographicWidthMm).toBeCloseTo(272.35, 2);
  expect(schedule.desktop.position).toEqual(schedule.phone.position);
  expect(schedule.desktop.principalPoint).toEqual([520, 422]);
  expect(schedule.desktop.orthographicWidthMm).toBeCloseTo(565.22, 2);

  const cover = rig.cameras['cover-inspection']!;
  expect(cover.phone.principalPoint).toEqual([195, 335]);
  expect(cover.desktop.principalPoint).toEqual([520, 385]);
  expect([cover.phone.fieldOfViewDegrees, cover.desktop.fieldOfViewDegrees]).toEqual([56, 40]);
});

it('keeps the raised guard, inner-face note, tag, bearing target, and trial camera aligned', () => {
  const guard = rig.joints.clothGuard!;
  expect(guard.pivot).toEqual([-0.096, 0.81, -0.165]);
  expect(guard.axis).toEqual([-1, 0, 0]);
  expect([guard.rest, guard.minimum, guard.maximum, guard.travel]).toEqual([0, 0, 110, 110]);
  const angle = -guard.maximum * Math.PI / 180;
  const localZ = 0.1;
  const endpoint = [
    guard.pivot[0] * 1000,
    -(guard.pivot[2] + localZ * Math.cos(angle)) * 1000,
    (guard.pivot[1] - localZ * Math.sin(angle)) * 1000,
  ].map(value => Number(value.toFixed(1)));
  expect(endpoint).toEqual([-96, 199.2, 904]);

  expect(rig.anchors.A_GuardNote?.normal).toEqual([0, -1, 0]);
  expect(rig.anchors.A_GuardTab?.normal).toEqual([0, -1, 0]);
  expect(rig.anchors.A_Repair?.position).toEqual([0.002, 0.805, -0.185]);
  expect(rig.anchors.A_RepairStitches?.position).toEqual([-0.002, 0.806, -0.185]);
  expect(rig.forms['guard-note']?.physicalMm).toEqual([190, 100]);
  expect(rig.forms['guard-tab']?.physicalMm).toEqual([100, 20]);
  expect(rig.lighting.poseSamples.clothGuard).toEqual([0, 55, 110]);
  expect(rig.lighting.movingAtlas.interpolate).toBe('linear-light');
  expect(rig.lighting.movingAtlas.clothGuardReflectionSurfaces).toEqual(['front', 'bench']);
  expect(rig.lighting.movingAtlas.clothGuardReflectionEnergy).toEqual([0.056, 0.028]);
  expect(rig.lighting.movingAtlas.clothGuardTargetNoteStockYPrime).toEqual([105, 145]);
  expect(rig.lighting.movingAtlas.clothGuardTargetNoteInkYPrime).toEqual([12, 35]);
  expect(rig.lighting.movingAtlas.clothGuardTargetReplacementLinenYPrime).toEqual([65, 110]);
  expect(rig.lighting.movingAtlas.clothGuardTargetOldBindingYPrime).toEqual([20, 35]);
  expect(rig.lighting.movingAtlas.clothGuardMinimumContrast).toBe(4.5);
  expect(rig.lighting.contactMasks).toContainEqual({
    node: 'clothGuard', support: 'CR_RepairLinen', clearAngle: 96,
  });

  const camera = rig.cameras.repair!.phone;
  expect(camera.position).toEqual([-0.086, 1.12, 0.21]);
  expect(camera.target).toEqual([-0.086, 0.838, -0.156]);
  expect(camera.orthographicWidthMm).toBe(232);
  expect(camera.nearClipMm).toBe(1);
  expect(camera.principalPoint).toEqual([195, 330]);
});

it('keeps the practical suspension, cord, light pool, and arrival trial at Astra’s coordinates', () => {
  expect(rig.joints.lampShade?.pivot).toEqual([-0.575, 1.32, -0.1]);
  expect(rig.joints.lampCord?.pivot).toEqual([-0.452, 1.305, -0.1]);
  expect(rig.modelNodes.parentContracts.lampWeight).toBe('lampCord');
  expect(rig.modelNodes.parentContracts.registerCoverTab).toBe('registerCover');
  const coverTab = rig.anchors.A_CoverTab!;
  const coverPivot = rig.joints.registerCover!.pivot;
  expect(coverTab.parent).toBe('registerCoverTab');
  const coverTabWorld = [
    coverPivot[0] + 0.057,
    coverPivot[1] + 0.0045,
    coverPivot[2] - 0.205,
  ];
  expect(coverTabWorld[0]).toBeCloseTo(0.065, 8);
  expect(coverTabWorld[1]).toBeCloseTo(0.807, 8);
  expect(coverTabWorld[2]).toBeCloseTo(-0.6, 8);
  const practical = rig.lighting.sources.find(source => source.id === 'lectern-lamp');
  expect(practical?.position).toEqual([-0.575, 1.23, -0.1]);
  expect(practical?.target).toEqual([-0.63, 1.03, -0.325]);
  expect(rig.anchors.A_ShadeRim?.position).toEqual([0, -0.11, 0]);
  expect(rig.anchors.A_CordWeight?.position).toEqual([0, 0, 0]);
  const arrival = rig.cameras.arrival!;
  expect(arrival.desktop.position).toEqual([-0.878, 1.11, 1.184]);
  expect(arrival.desktop.target).toEqual([-0.25, 0.9, -0.33]);
  expect(arrival.desktop.principalPoint).toEqual([565, 468]);
  expect(arrival.phone.position).toEqual([-0.786, 1.01, 0.722]);
  expect(arrival.phone.target).toEqual([-0.435, 0.92, -0.33]);
  expect(arrival.phone.principalPoint).toEqual([198, 420]);
});

it('keeps Binder and Frame handling cameras at Astra’s measured eyes and targets', () => {
  expect(rig.cameras.binder?.desktop.position).toEqual([0.008, 1.99, -0.045]);
  expect(rig.cameras.binder?.desktop.target).toEqual([0.008, 0.81, -0.365]);
  expect(rig.cameras.binder?.desktop.principalPoint).toEqual([520, 441]);
  expect(rig.cameras.binder?.phone.position).toEqual([0.008, 1.897, -0.01]);
  expect(rig.cameras.binder?.phone.target).toEqual([0.008, 0.81, -0.365]);
  expect(rig.cameras.binder?.phone.principalPoint).toEqual([195, 350]);
  expect(rig.cameras.frame?.desktop.position).toEqual([0.062, 1.74, -0.078]);
  expect(rig.cameras.frame?.desktop.target).toEqual([0.145, 0.825, -0.33]);
  expect(rig.cameras.frame?.desktop.principalPoint).toEqual([440, 324]);
  expect(rig.cameras.frame?.phone.position).toEqual([0.062, 1.74, -0.078]);
  expect(rig.cameras.frame?.phone.target).toEqual([0.145, 0.825, -0.33]);
  expect(rig.cameras.frame?.phone.principalPoint).toEqual([158, 296]);
});

it('keeps station gaze eyes fixed at Astra’s three phone trials', () => {
  expect(rig.cameras.index?.phone.position).toEqual([-0.4, 2.33, -0.27]);
  expect(rig.cameras.index?.phone.target).toEqual([-0.407, 1.83, -0.592]);
  expect(rig.cameras.index?.phone.principalPoint).toEqual([194, 9]);
  expect(rig.cameras['turn-index']?.phone.position).toEqual(rig.cameras.index?.phone.position);
  expect(rig.cameras['turn-index']?.phone.target).toEqual(rig.cameras.index?.phone.target);
  expect(rig.cameras['turn-index']?.phone.principalPoint).toEqual([194, 9]);
  expect(rig.cameras['turn-index']?.desktop.position).toEqual([-0.447, 2.273, -0.23]);
  expect(rig.cameras['turn-index']?.desktop.target).toEqual([-0.399, 1.273, -0.594]);
  expect(rig.cameras['turn-index']?.desktop.principalPoint).toEqual([551, 77]);

  expect(rig.cameras['turn-binder']?.phone.position).toEqual([0.048, 1.912, -0.042]);
  expect(rig.cameras['turn-binder']?.phone.target).toEqual([0.054, 0.912, -0.594]);
  expect(rig.cameras['turn-binder']?.phone.principalPoint).toEqual([200, 256]);
  expect(rig.cameras['turn-binder']?.desktop.position).toEqual([0.045, 2.23, 0.083]);
  expect(rig.cameras['turn-binder']?.desktop.target).toEqual([0.045, 1.23, -0.383]);
  expect(rig.cameras['turn-binder']?.desktop.principalPoint).toEqual([510, 389]);

  expect(rig.cameras['turn-frame']?.phone.position).toEqual([0.184, 1.896, -0.003]);
  expect(rig.cameras['turn-frame']?.phone.target).toEqual([0.212, 0.896, -0.574]);
  expect(rig.cameras['turn-frame']?.phone.principalPoint).toEqual([211, 272]);
  expect(rig.cameras['turn-frame']?.desktop.position).toEqual([0.206, 2.279, 0.071]);
  expect(rig.cameras['turn-frame']?.desktop.target).toEqual([0.218, 1.279, -0.371]);
  expect(rig.cameras['turn-frame']?.desktop.principalPoint).toEqual([571, 351]);

  for (const station of ['index', 'binder', 'frame']) {
    expect(rig.cameras[`turn-${station}`]?.phone.fieldOfViewDegrees).toBe(56);
    expect(rig.cameras[`turn-${station}`]?.desktop.fieldOfViewDegrees).toBe(40);
  }
});

it('keeps three local grazing sources at each authored station-turn limit', async () => {
  const sources = rig.lighting.sources.filter(source => source.id.startsWith('turn-edge-'));
  expect(sources).toHaveLength(18);
  for (const station of ['index', 'binder', 'frame']) {
    for (const direction of ['left', 'right']) {
      const limit = sources.filter(source => source.id.startsWith(`turn-edge-${station}-${direction}-`));
      expect(limit).toHaveLength(3);
      expect(limit.every(source => source.type === 'area')).toBe(true);
      expect(limit.every(source => source.sizeMeters?.[0] === 0.025 && source.sizeMeters?.[1] === 0.004)).toBe(true);
      expect(limit.every(source => source.distance === 0.2 && source.power === 0.01)).toBe(true);
    }
  }
  expect(sources.map(source => source.id)).toEqual(expect.arrayContaining([
    'turn-edge-index-left-door-jamb', 'turn-edge-index-left-bench-end', 'turn-edge-index-left-lamp-rim',
    'turn-edge-index-right-folded-tab', 'turn-edge-index-right-shelf-lip', 'turn-edge-index-right-strip-cap',
    'turn-edge-binder-left-lectern-cheek', 'turn-edge-binder-left-lamp-stem', 'turn-edge-binder-left-door-jamb',
    'turn-edge-binder-right-frame-pin', 'turn-edge-binder-right-frame-rim', 'turn-edge-binder-right-window-sill',
    'turn-edge-frame-left-binding-shoulder', 'turn-edge-frame-left-open-cover', 'turn-edge-frame-left-lectern-cheek',
    'turn-edge-frame-right-window-jamb', 'turn-edge-frame-right-bench-end', 'turn-edge-frame-right-frame-rim',
  ]));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');
  const builder = await readFile(path.join(root, 'scripts/blender/rooms/codex-room/build.py'), 'utf8');
  expect(builder).toContain('obj["lightingRole"] = record.get("role", "")');
  expect(builder).toContain('turn_limit_view = name.startswith("turn-") and ("-left-" in name or "-right-" in name)');
  expect(builder).toContain('light.hide_render = not turn_limit_view');
});

it('fits perspective principal-point shifts to the vertical sensor span', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../');
  const builder = await readFile(path.join(root, 'scripts/blender/rooms/codex-room/build.py'), 'utf8');
  expect(builder).toContain('span = width if data.type == "ORTHO" else height');
  expect(builder).toContain('data.shift_x = (width * 0.5 - float(px)) / span');
  expect(builder).toContain('data.shift_y = (float(py) - height * 0.5) / span');
  expect(builder).toContain('material.use_transparent_shadow = True');
});

it('keeps the left-return door and right-return window in their measured openings', () => {
  expect(rig.joints.doorLeaf?.pivot).toEqual([-1.2775, 1.0785, 0.865]);
  expect(rig.joints.doorLeaf?.rest).toBe(90);
  expect(rig.joints.doorLeaf?.travel).toBe(-65);
  expect(rig.joints.doorLatch?.unit).toBe('mm');
  expect(rig.joints.doorLatch?.pivot).toEqual([0.824, -0.0785, 0.016]);
  expect(rig.joints.doorLatch?.travel).toBe(-8);
  expect(rig.joints.doorLever?.pivot).toEqual([0.695, -0.0785, 0.0225]);
  expect(rig.modelNodes.parentContracts.doorPlaque).toBe('doorLeaf');
  expect(rig.anchors.A_DoorKeeper?.position).toEqual([-1.26, 1, 0.02]);
  expect(rig.anchors.A_WindowJamb?.position).toEqual([1.33, 1.17, -0.39]);
  expect(rig.anchors.A_WindowSill?.position).toEqual([1.21, 0.895, -0.39]);
});

it('keeps both comparison fields at the authored phone size and crops detail toward the printed margin', () => {
  const comparison = rig.cameras.comparison!.phone;
  expect(comparison.position).toEqual([0.145, 1, -0.411]);
  expect(comparison.target).toEqual([0.145, 0.8, -0.411]);
  expect(comparison.nearClipMm).toBe(1);
  expect(comparison.orthographicWidthMm).toBeCloseTo(272.35, 2);
  expect(comparison.principalPoint).toEqual([195, 314.6]);
  const fieldWidth = 390 * 210 / comparison.orthographicWidthMm!;
  const fieldHeight = 390 * 24 / comparison.orthographicWidthMm!;
  expect(fieldWidth).toBeCloseTo(300.72, 1);
  expect(fieldHeight).toBeCloseTo(34.37, 1);

  const correction = rig.cameras.correction!.phone;
  expect(correction.position[0]).toBe(0.111);
  expect(correction.target).toEqual([0.111, 0.8, -0.383]);
  expect(correction.position[2]).toBe(-0.383);
  expect(correction.nearClipMm).toBe(1);
  expect(correction.orthographicWidthMm).toBe(162);
  expect(correction.principalPoint).toEqual([179, 105]);
  const pixelsPerMm = 358 / correction.orthographicWidthMm!;
  expect(pixelsPerMm * 4.2).toBeCloseTo(9.28, 1);
  expect(rig.cameras['correction-context']?.phone.position).toEqual([0.145, 1, -0.461]);
  expect(rig.cameras['correction-context']?.phone.target).toEqual([0.145, 0.8, -0.461]);
  expect(rig.cameras['correction-context']?.phone.orthographicWidthMm).toBe(250);
  expect(rig.cameras['correction-context']?.phone.principalPoint).toEqual([195, 135]);
});

it('locates both comparison stops and the raised stay at their seated bearing points', () => {
  expect(rig.anchors.A_StopLeft?.position).toEqual([0.045, 0.8015, -0.165]);
  expect(rig.anchors.A_StopRight?.position).toEqual([0.245, 0.8015, -0.165]);
  expect(rig.anchors.A_DuplicateStay?.position).toEqual([0.257, 0.9051, -0.0899]);
  expect(rig.joints.duplicateCard?.pivot).toEqual([0.145, 0.8019, -0.128]);
  expect(rig.modelNodes.parentContracts.duplicateCorrection).toBe('duplicateCard');
});

it('records working targets separately from overall transfer and geometry caps', () => {
  expect(rig.budgets.workingDrawCalls).toBe(52);
  expect(rig.budgets.maxDrawCalls).toBe(150);
  expect(rig.budgets.workingTriangles).toBe(51_500);
  expect(rig.budgets.maxTriangles).toBe(250_000);
  expect(rig.budgets.workingDrawCalls!).toBeLessThan(rig.budgets.maxDrawCalls!);
  expect(rig.budgets.workingTriangles!).toBeLessThan(rig.budgets.maxTriangles!);
  expect(rig.lighting.environmentIntensity).toBeLessThanOrEqual(0.012);
  expect(rig.lighting.environmentIntensity).toBeGreaterThanOrEqual(0);
});

it('keeps the recessed shelf emitter on the room side of the rear wall', () => {
  const strip = rig.lighting.sources.find(source => source.id === 'binder-shelf-strip');
  expect(strip?.position).toEqual([0.12, 1.13, -0.581]);
});

it('ships source and Draco model nodes with positive scales when generated assets exist', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['codex-room.glb.gz', 'codex-room-runtime.glb.gz']) {
    const compressed = await readFile(new URL(`./assets/${file}`, import.meta.url));
    const bytes = gunzipSync(compressed);
    expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
    const jsonLength = bytes.readUInt32LE(12);
    const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
      nodes?: { name?: string; scale?: number[]; children?: number[]; extras?: { anchor?: boolean } }[];
      extensionsRequired?: string[];
    };
    const nodes = document.nodes ?? [];
    const names = new Set(nodes.map(node => node.name));
    for (const name of MODEL_NODES) expect(names.has(name)).toBe(true);
    const parents = new Map<string | undefined, string>();
    nodes.forEach(parent => (parent.children ?? []).forEach(child => parents.set(nodes[child]?.name, parent.name ?? '')));
    for (const [child, parent] of Object.entries(rig.modelNodes.parentContracts)) expect(parents.get(child)).toBe(parent);
    for (const name of Object.keys(rig.anchors)) expect(names.has(name)).toBe(true);
    for (const node of nodes) expect(node.scale?.some(value => value <= 0) ?? false).toBe(false);
    const indexGeometry = nodes.find(node => node.name === 'indexBoard__geometry') as { rotation?: number[] } | undefined;
    expect(indexGeometry?.rotation).toBeDefined();
    expect(Math.abs(Math.abs(indexGeometry!.rotation![0]!) - 0.707)).toBeLessThan(0.01);
    expect(Math.abs(Math.abs(indexGeometry!.rotation![3]!) - 0.707)).toBeLessThan(0.01);
    if (file.includes('runtime')) expect(document.extensionsRequired).toContain('KHR_draco_mesh_compression');
  }
});

