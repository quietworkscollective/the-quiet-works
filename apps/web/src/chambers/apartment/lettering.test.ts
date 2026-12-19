import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import rigSource from './rig.json';
import type { ApartmentRig, Vec3 } from './scene/rig-types.ts';

const rig = rigSource as unknown as ApartmentRig;
const sourcePath = new URL('./assets/apartment.glb.gz', import.meta.url);
const atlasPath = new URL('./assets/apartment-lettering.png', import.meta.url);
const fontPath = new URL('../../../../../scripts/blender/rooms/apartment/IBMPlexSans.ttf', import.meta.url);

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extras?: Record<string, unknown>;
}
interface GltfDocument {
  nodes?: GltfNode[];
  meshes?: { primitives: { attributes: Record<string, number> }[] }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; normalized?: boolean; type: string }[];
  bufferViews?: { byteOffset?: number; byteLength: number; byteStride?: number }[];
}
interface Glb { json: GltfDocument; bin: Uint8Array }
interface PrintSample { node: string; view: string; pose: Readonly<Record<string, number>> }

const PRINTS: readonly PrintSample[] = [
  { node: 'AP_PrintTablePlate', view: 'table', pose: {} },
  { node: 'AP_PrintFlapStencil', view: 'table', pose: {} },
  { node: 'AP_PrintTest', view: 'fit-transmitter', pose: {} },
  { node: 'AP_PrintRecord', view: 'transmitter-reveal', pose: { AP_RecordShutter: 32 } },
  { node: 'AP_PrintServiceTag', view: 'fit-service-tag', pose: {} },
  { node: 'AP_PrintSaucerMark', view: 'saucer-reveal', pose: { AP_SaucerTilt: -75, AP_SaucerCarrier: -60 } },
  { node: 'AP_PrintSleeveSlip', view: 'fit-phone-sleeve', pose: { AP_PhoneRest: 62, AP_PhoneSleeve: -70 } },
  { node: 'AP_PrintBillDispatch', view: 'fit-bill', pose: {} },
  { node: 'AP_PrintShoppingList', view: 'fit-shopping-list', pose: { AP_Magnet: 90, AP_ListLeaf: 110 } },
  { node: 'AP_PrintCarbon', view: 'fit-shopping-list', pose: { AP_Magnet: 90, AP_ListLeaf: 110 } },
  { node: 'AP_PrintPhone', view: 'fit-phone', pose: { AP_PhoneRest: 62 } },
  { node: 'AP_PrintTinMark', view: 'fit-repair-cover', pose: { AP_RepairCover: -100 } },
];

function parseGlb(bytes: Uint8Array): Glb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  let offset = 12;
  let json: GltfDocument | undefined;
  let bin: Uint8Array = new Uint8Array();
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as GltfDocument;
    if (type === 0x004e4942) bin = body;
    offset += length + 8;
  }
  if (!json) throw new Error('Apartment source GLB has no JSON chunk');
  return { json, bin };
}

function readAccessor(glb: Glb, index: number): number[][] {
  const accessor = glb.json.accessors?.[index];
  if (!accessor) throw new Error(`Missing accessor ${index}`);
  const components = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[accessor.type];
  const bytes = ({ 5121: 1, 5123: 2, 5125: 4, 5126: 4 } as Record<number, number>)[accessor.componentType];
  if (!components || !bytes) throw new Error(`Unsupported accessor ${index}`);
  const values: number[][] = [];
  const view = accessor.bufferView === undefined ? undefined : glb.json.bufferViews?.[accessor.bufferView];
  const stride = view?.byteStride ?? components * bytes;
  const base = (view?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const data = new DataView(glb.bin.buffer, glb.bin.byteOffset, glb.bin.byteLength);
  for (let row = 0; row < accessor.count; row += 1) {
    const tuple: number[] = [];
    for (let column = 0; column < components; column += 1) {
      const at = base + row * stride + column * bytes;
      const value = accessor.componentType === 5126 ? data.getFloat32(at, true)
        : accessor.componentType === 5125 ? data.getUint32(at, true)
          : accessor.componentType === 5123 ? data.getUint16(at, true) / (accessor.normalized ? 65535 : 1)
            : data.getUint8(at) / (accessor.normalized ? 255 : 1);
      tuple.push(value);
    }
    values.push(tuple);
  }
  return values;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(...a) || 1));
const qMul = (a: readonly number[], b: readonly number[]): [number, number, number, number] => [
  a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
  a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
  a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
  a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];
const qRotate = (q: readonly number[], v: Vec3): Vec3 => {
  const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), [-q[0]!, -q[1]!, -q[2]!, q[3]!]);
  return [p[0], p[1], p[2]];
};

function parentMap(nodes: readonly GltfNode[]): Map<number, number> {
  const parents = new Map<number, number>();
  nodes.forEach((node, parent) => node.children?.forEach(child => parents.set(child, parent)));
  return parents;
}

function worldPoint(glb: Glb, index: number, point: Vec3, pose: Readonly<Record<string, number>>): Vec3 {
  const nodes = glb.json.nodes ?? [];
  const parents = parentMap(nodes);
  const chain: number[] = [];
  for (let current: number | undefined = index; current !== undefined; current = parents.get(current)) chain.push(current);
  let at = point;
  for (const nodeIndex of chain) {
    const node = nodes[nodeIndex]!;
    const joint = node.name ? rig.pivots[node.name] : undefined;
    let q: readonly number[] = node.rotation ?? [0, 0, 0, 1];
    let t: Vec3 = [node.translation?.[0] ?? 0, node.translation?.[1] ?? 0, node.translation?.[2] ?? 0];
    const target = node.name ? pose[node.name] : undefined;
    if (joint && target !== undefined) {
      const axis: Vec3 = joint.axis === 'X' ? [1, 0, 0] : joint.axis === 'Y' ? [0, 1, 0] : [0, 0, 1];
      if (joint.kind === 'rotate') {
        const half = target * Math.PI / 360;
        const motion: readonly number[] = [axis[0] * Math.sin(half), axis[1] * Math.sin(half), axis[2] * Math.sin(half), Math.cos(half)];
        const frame = joint.frameRotation ?? [0, 0, 0, 1];
        q = qMul(frame, motion);
      } else {
        const travel = (target - joint.rest) / 1000;
        t = add(t, scale(axis, travel));
      }
    }
    at = add(qRotate(q, at), t);
  }
  return at;
}

function textReadability(glb: Glb, sample: PrintSample): { right: number; up: number; facing: number } {
  const nodes = glb.json.nodes ?? [];
  const nodeIndex = nodes.findIndex(node => node.name === sample.node);
  const node = nodes[nodeIndex];
  const primitive = node?.mesh === undefined ? undefined : glb.json.meshes?.[node.mesh]?.primitives[0];
  const positionAccessor = primitive?.attributes['POSITION'];
  const atlasAccessor = primitive?.attributes['_ATLAS'];
  if (positionAccessor === undefined || atlasAccessor === undefined) throw new Error(`${sample.node} has no printed atlas geometry`);
  const points = readAccessor(glb, positionAccessor).map(tuple => worldPoint(glb, nodeIndex, [tuple[0]!, tuple[1]!, tuple[2]!], sample.pose));
  const atlas = readAccessor(glb, atlasAccessor);
  if (points.length !== atlas.length || points.length < 4) throw new Error(`${sample.node} print attributes differ`);
  const frame = sample.view in rig.cameras
    ? rig.cameras[sample.view as keyof typeof rig.cameras].desktop
    : sample.view in rig.reveals
      ? rig.reveals[sample.view as keyof typeof rig.reveals].desktop
      : rig.fitFrames[sample.view]!.desktop;
  const forward = unit(sub(frame.target, frame.position));
  const screenRight = unit(cross(forward, [0, 1, 0]));
  const screenUp = unit(cross(screenRight, forward));
  const mean = (values: readonly Vec3[]): Vec3 => scale(values.reduce<Vec3>((sum, point) => add(sum, point), [0, 0, 0]), 1 / values.length);
  const faces: { right: number; up: number; facing: number }[] = [];
  for (let offset = 0; offset + 4 <= points.length; offset += 4) {
    const facePoints = points.slice(offset, offset + 4);
    const faceAtlas = atlas.slice(offset, offset + 4);
    const middleU = (Math.min(...faceAtlas.map(uv => uv[0]!)) + Math.max(...faceAtlas.map(uv => uv[0]!))) / 2;
    const middleV = (Math.min(...faceAtlas.map(uv => uv[1]!)) + Math.max(...faceAtlas.map(uv => uv[1]!))) / 2;
    const highU = facePoints.filter((_point, index) => faceAtlas[index]![0]! > middleU);
    const lowU = facePoints.filter((_point, index) => faceAtlas[index]![0]! < middleU);
    const highV = facePoints.filter((_point, index) => faceAtlas[index]![1]! > middleV);
    const lowV = facePoints.filter((_point, index) => faceAtlas[index]![1]! < middleV);
    const along = unit(sub(mean(highU), mean(lowU)));
    const up = unit(sub(mean(highV), mean(lowV)));
    const centre = mean(facePoints);
    const toVisitor = unit(sub(frame.position, centre));
    faces.push({ right: dot(along, screenRight), up: dot(up, screenUp), facing: dot(unit(cross(along, up)), toVisitor) });
  }
  return faces.sort((a, b) => b.facing - a.facing)[0]!;
}

describe('Apartment physical lettering', () => {
  it('ships a lossless 2048 by 1024 RGBA atlas and the licensed local typeface', () => {
    expect(existsSync(atlasPath)).toBe(true);
    expect(existsSync(fontPath)).toBe(true);
    const png = readFileSync(atlasPath);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.readUInt32BE(16)).toBe(2048);
    expect(png.readUInt32BE(20)).toBe(1024);
    expect(png[25]).toBe(6);
  });

  it('keeps the approved text, carrier, local print basis, and non-overlapping atlas cells', () => {
    expect(rig.lettering.map(face => face.node)).toEqual([
      'AP_PrintTablePlate', 'AP_PrintFlapStencil', 'AP_PrintTest', 'AP_PrintRecord',
      'AP_PrintServiceTag', 'AP_PrintSaucerMark', 'AP_PrintSleeveSlip',
      'AP_PrintBillDispatch', 'AP_PrintShoppingList', 'AP_PrintCarbon', 'AP_PrintPhone',
    ]);
    const texts = Object.fromEntries(rig.lettering.map(face => [face.node, face.text]));
    expect(texts).toMatchObject({
      AP_PrintTablePlate: 'EVIDENCE NOTES: / APARTMENT - TABLE TRANSMITTER',
      AP_PrintFlapStencil: 'LINE: CERTIFICATION / VIA: THE EXCHANGE',
      AP_PrintTest: 'TEST',
      AP_PrintRecord: 'RECORD',
      AP_PrintServiceTag: 'RELATED ENQUIRY EQUIPMENT: TOMORROW ENGINE',
      AP_PrintSaucerMark: 'BLUE BORDER / PATTERN DISCONTINUED',
      AP_PrintSleeveSlip: 'Call logged.',
      AP_PrintBillDispatch: 'Sent.',
      AP_PrintShoppingList: 'Milk. / Bread. / A handle for the blue cup.',
      AP_PrintCarbon: 'Milk. / Bread.',
      AP_PrintPhone: 'You okay? / Fine.',
    });
    const original = rig.lettering.find(face => face.node === 'AP_PrintShoppingList');
    const carbon = rig.lettering.find(face => face.node === 'AP_PrintCarbon');
    expect(original?.doubleSided).toBe(false);
    expect(original?.baselinePositionsMm).toEqual([30, 60, 90]);
    expect(carbon?.baselinePositionsMm).toEqual([30, 60, 90]);
    expect(carbon?.lines[2]).toBe(' ');
    expect(original?.ink).toBe('#000000');
    expect(carbon?.ink).toBe('#000000');
    const cells = rig.lettering.map(face => ({ node: face.node, cell: face.cell }));
    cells.push({ node: 'AP_PrintTinMark', cell: [1680, 430, 300, 300] as const });
    for (const { node, cell: [x, y, width, height] } of cells) {
      expect(x, node).toBeGreaterThanOrEqual(0);
      expect(y, node).toBeGreaterThanOrEqual(0);
      expect(x + width, node).toBeLessThanOrEqual(2048);
      expect(y + height, node).toBeLessThanOrEqual(1024);
    }
    for (let first = 0; first < cells.length; first += 1) {
      for (let second = first + 1; second < cells.length; second += 1) {
        const a = cells[first]!; const b = cells[second]!;
        const [ax, ay, aw, ah] = a.cell; const [bx, by, bw, bh] = b.cell;
        const overlap = ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
        expect(overlap, `${a.node} and ${b.node}`).toBe(false);
      }
    }
    for (const face of rig.lettering) {
      expect(rig.modelNodes.parentContracts[face.node]).toBe(face.parent);
      const crossBasis = cross(face.right, face.up);
      expect(dot(crossBasis, face.normal)).toBeGreaterThan(0.999);
      expect(Math.hypot(...face.right)).toBeCloseTo(1, 4);
      expect(Math.hypot(...face.up)).toBeCloseTo(1, 4);
      expect(Math.hypot(...face.normal)).toBeCloseTo(1, 4);
    }
    expect(rig.modelNodes.parentContracts['AP_PrintTinMark']).toBe('AP_TinPacking');
  });

  it.skipIf(!existsSync(sourcePath))('prints every face left to right, upright, and toward its visitor frame', () => {
    const glb = parseGlb(new Uint8Array(gunzipSync(readFileSync(sourcePath))));
    const expectedNodes = [...rig.lettering.map(face => face.node), 'AP_PrintTinMark'];
    const names = new Set((glb.json.nodes ?? []).map(node => node.name));
    for (const sample of PRINTS) expect(names, sample.node).toContain(sample.node);
    expect(names).toContain('AP_PrintTinMark');
    for (const sample of PRINTS) {
      const result = textReadability(glb, sample);
      expect(result.right, sample.node).toBeGreaterThan(0.72);
      expect(result.up, sample.node).toBeGreaterThan(0.35);
      expect(result.facing, sample.node).toBeGreaterThan(0.10);
    }
    for (const name of expectedNodes) {
      const node = glb.json.nodes?.find(item => item.name === name);
      expect(node?.mesh, name).toBeDefined();
      expect(node?.scale ?? [1, 1, 1], name).toEqual([1, 1, 1]);
    }
  });
});
