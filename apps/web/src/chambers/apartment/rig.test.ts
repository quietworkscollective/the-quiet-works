import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import rigSource from './rig.json';
import type { ApartmentRig } from './scene/rig-types.ts';

const rig = rigSource as unknown as ApartmentRig;
const requiredPivots: Readonly<Record<string, readonly [string, string, number, number]>> = {
  AP_Key: ['Z', 'rotate', 0, 90], AP_Latch: ['Z', 'translate', 0, -8],
  AP_Flap: ['X', 'rotate', 0, -105], AP_StayL: ['X', 'rotate', 0, 105], AP_StayR: ['X', 'rotate', 0, 105],
  AP_ServicePapers: ['X', 'rotate', 0, 70], AP_RepairCover: ['Y', 'rotate', 0, -100],
  AP_Button: ['Z', 'compress', 0, -4], AP_Finger: ['X', 'translate', 0, 12], AP_Rod: ['X', 'translate', 0, 12],
  AP_Pawl: ['Z', 'rotate', 0, 9], AP_Wheel: ['Z', 'rotate', 0, 15], AP_RecordShutter: ['Y', 'translate', 0, 32],
  AP_PhoneRest: ['X', 'rotate', 0, 62], AP_PhoneSleeve: ['Y', 'rotate', 0, -70], AP_PhoneButton: ['X', 'compress', 0, -1],
  AP_BillLeaf: ['X', 'rotate', 0, 140], AP_BillClip: ['X', 'rotate', 0, 15], AP_CupCradle: ['Z', 'rotate', 0, 40],
  AP_Cup: ['Z', 'rotate', 0, -40], AP_CupParallelLink: ['Z', 'rotate', 0, 40],
  AP_SaucerNote: ['X', 'rotate', 0, 70], AP_SaucerTilt: ['X', 'rotate', 0, -75], AP_SaucerCarrier: ['Y', 'rotate', 0, -60],
  AP_Magnet: ['Z', 'rotate', 0, 90], AP_ListLeaf: ['Y', 'rotate', 0, 110], AP_Cushion: ['Z', 'rotate', 0, 65],
  AP_SeamFlap: ['Z', 'rotate', 0, 25], AP_TablePlate: ['X', 'rotate', 0, 20], AP_ServiceTag: ['X', 'rotate', 0, -35],
  AP_DoorLatch: ['X', 'translate', 0, -8], AP_DoorLeaf: ['Y', 'rotate', 0, 65], AP_Pendant: ['Z', 'rotate', -2, 2],
};

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extras?: Record<string, unknown>;
}
interface Primitive { attributes: Record<string, number>; indices?: number; mode?: number; material?: number }
interface GltfDocument {
  nodes?: GltfNode[];
  meshes?: { primitives: Primitive[] }[];
  materials?: { name?: string }[];
  accessors?: { count: number; type: string; min?: number[]; max?: number[] }[];
  buffers?: { uri?: string }[];
  images?: unknown[];
  extensionsRequired?: string[];
}
interface Glb { json: GltfDocument; bin: Uint8Array }

function rotateByQuaternion(quaternion: readonly number[], vector: readonly [number, number, number]): [number, number, number] {
  const [x, y, z, w] = quaternion as readonly [number, number, number, number];
  const [vx, vy, vz] = vector;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + y * tz - z * ty,
    vy + w * ty + z * tx - x * tz,
    vz + w * tz + x * ty - y * tx,
  ];
}

function multiplyQuaternions(left: readonly number[], right: readonly number[]): [number, number, number, number] {
  const [x1, y1, z1, w1] = left as readonly [number, number, number, number];
  const [x2, y2, z2, w2] = right as readonly [number, number, number, number];
  return [
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
    w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
  ];
}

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
  if (!json) throw new Error('Apartment GLB has no JSON chunk');
  return { json, bin };
}

function unpack(path: URL): Glb {
  return parseGlb(new Uint8Array(gunzipSync(readFileSync(path))));
}

function triangles(document: GltfDocument): number {
  let count = 0;
  for (const node of document.nodes ?? []) {
    if (node.mesh === undefined) continue;
    for (const primitive of document.meshes?.[node.mesh]?.primitives ?? []) {
      if (primitive.mode !== undefined && primitive.mode !== 4) continue;
      const accessor = primitive.indices ?? primitive.attributes['POSITION'];
      if (accessor === undefined) continue;
      const values = document.accessors?.[accessor]?.count ?? 0;
      count += Math.floor(values / 3);
    }
  }
  return count;
}

function drawCalls(document: GltfDocument): number {
  return (document.nodes ?? []).reduce((sum, node) => sum + (node.mesh === undefined ? 0 : document.meshes?.[node.mesh]?.primitives.length ?? 0), 0);
}

const sourceFile = new URL('./assets/apartment.glb.gz', import.meta.url);
const runtimeFile = new URL('./assets/apartment-runtime.glb.gz', import.meta.url);

describe('Apartment fabrication rig', () => {
  it('declares one exact named graph for the model, pivots, anchors, and auxiliary frames', () => {
    const modelNames = [...rig.modelNodes.required, ...rig.modelNodes.auxiliary];
    expect(rig.modelNodes.root).toBe('AP_Root');
    expect(rig.modelNodes.required).toHaveLength(65);
    expect(rig.modelNodes.auxiliary).toHaveLength(17);
    expect(new Set(modelNames).size).toBe(modelNames.length);
    expect(Object.keys(rig.anchors)).toHaveLength(100);
    expect(Object.keys(rig.pivots)).toHaveLength(33);
    expect(Object.keys(rig.modelNodes.parentContracts).sort()).toEqual(modelNames.filter(name => name !== 'AP_Root').sort());
    for (const [name, parent] of Object.entries(rig.modelNodes.parentContracts)) {
      expect(modelNames, name).toContain(name);
      expect(modelNames, parent).toContain(parent);
    }
  });

  it('keeps every moving fitting on its authored local joint and travel', () => {
    expect(Object.keys(rig.pivots).sort()).toEqual(Object.keys(requiredPivots).sort());
    for (const [name, [axis, kind, rest, end]] of Object.entries(requiredPivots)) {
      const joint = rig.pivots[name]!;
      expect(joint.parent, name).toBe(rig.modelNodes.parentContracts[name]);
      expect([joint.axis, joint.kind, joint.rest, joint.end], name).toEqual([axis, kind, rest, end]);
      const anchor = rig.anchors[`A_${name.slice(3)}Pivot`]!;
      expect(anchor, name).toBeDefined();
      expect(anchor.parent, name).toBe(joint.parent);
      expect(anchor.position, name).toEqual(joint.pivot);
      expect(joint.pivot.every(Number.isFinite), name).toBe(true);
    }
    for (const name of ['AP_KeyCam', 'AP_ReturnSpring']) expect(rig.modelNodes.required).toContain(name);
    expect(rig.anchors['A_SpringFixed']).toBeDefined();
    expect(rig.anchors['A_SpringDriven']).toBeDefined();
  });

  it('records exact house and fitting dimensions and the authored light plot', () => {
    expect(rig.dimensionsMm['stage']).toEqual([4200, 4000, 2650]);
    expect(rig.dimensionsMm['tabletop']).toEqual([1400, 800, 30]);
    expect(rig.dimensionsMm['transmitter']).toEqual([300, 200, 85]);
    expect(rig.dimensionsMm['service-flap']).toEqual([300, 200, 1.2]);
    expect(rig.dimensionsMm['recess-internal']).toEqual([145, 24, 3]);
    expect(rig.dimensionsMm['wheel']).toEqual([70, 70, 5]);
    expect(rig.dimensionsMm['phone']).toEqual([76, 152, 9]);
    expect(rig.dimensionsMm['transmitter-stay-link']).toEqual([34, 12, 1.5]);
    expect(rig.dimensionsMm['stay-pin']).toEqual([14, 5, 5]);
    expect(rig.dimensionsMm['cushion-pocket']).toEqual([70, 45, 2]);
    expect(rig.dimensionsMm['cushion-turned-allowance']).toEqual([8, 8, 0.8]);
    expect(rig.dimensionsMm['saucer-fixed-plate']).toEqual([130, 100, 2]);
    expect(rig.dimensionsMm['saucer-tilt-pin']).toEqual([120, 4, 4]);
    expect(rig.dimensionsMm['cup']).toEqual([90, 82, 3.5]);
    expect(rig.dimensionsMm['saucer']).toEqual([155, 18, 3.5]);
    expect(rig.dimensionsMm['cushion']).toEqual([420, 420, 90]);
    expect(rig.modelNodes.nodeTransforms['AP_CupCradleFrame']).toMatchObject({
      translation: [0.14, 0.77, -0.3],
      rotation: [0, 0, 0, 1],
    });
    expect(rig.pivots['AP_Cup']?.pivot).toEqual([0.26, -0.004, 0]);
    expect(rig.pivots['AP_CupParallelLink']?.pivot).toEqual([0.04, 0.03, -0.03]);
    expect(rig.pivots['AP_SaucerTilt']?.pivot).toEqual([0.4, 0.766, -0.381]);
    expect(rig.pivots['AP_SaucerCarrier']?.pivot).toEqual([0, 0, 0.081]);
    expect(rig.lettering.find(face => face.node === 'AP_PrintSaucerMark')?.centre).toEqual([0, -0.00015, 0]);
    expect(rig.reveals['saucer-reveal']?.desktop).toMatchObject({
      position: [0.4, 0.95, 0.2],
      target: [0.36, 0.905, -0.33],
      fieldOfViewDegrees: 31,
    });
    expect(rig.reveals['saucer-reveal']?.desktop).toMatchObject({
      position: [0.4, 0.95, 0.2],
      target: [0.36, 0.905, -0.33],
      fieldOfViewDegrees: 31,
    });
    expect(rig.runtimeLights.map(light => light.name)).toEqual(['AP_PendantLight', 'AP_CabinetLight', 'AP_TableBounceLight']);
    expect(rig.bakeLights.map(light => light.name)).toEqual(['AP_WindowBake']);
    expect(rig.runtimeLights[0]?.castShadow).toBe(true);
    expect(rig.runtimeLights[1]?.castShadow).toBe(false);
    expect(rig.runtimeLights[2]?.castShadow).toBe(false);
    expect(rig.runtimeLights[2]).toMatchObject({
      position: [0.28, 1, -0.4], power: 8, distance: 0.7,
    });
    expect(rig.bakeLights[0]?.castShadow).toBe(false);
  });

  it('lifts the cushion about world Z from the specified rear bearing edge', () => {
    const sofaFrame = rig.modelNodes.nodeTransforms['AP_Sofa']?.rotation;
    expect(sofaFrame).toBeDefined();
    const rightAxis = rotateByQuaternion(sofaFrame!, [1, 0, 0]);
    expect(rightAxis[0]).toBeCloseTo(-1, 5);
    expect(rightAxis[1]).toBeCloseTo(0, 5);
    expect(rightAxis[2]).toBeCloseTo(0, 5);

    const angle = rig.pivots['AP_Cushion']!.end * Math.PI / 360;
    const cushionTurn = [0, 0, Math.sin(angle), Math.cos(angle)];
    const worldTurn = multiplyQuaternions(sofaFrame!, cushionTurn);
    const liftedFrontEdge = rotateByQuaternion(worldTurn, [0.42, 0, 0]);
    expect(liftedFrontEdge[0]).toBeCloseTo(-0.1775, 3);
    expect(liftedFrontEdge[1]).toBeGreaterThan(0.35);
    const compressedRearTop = rotateByQuaternion(worldTurn, [0, 0.078, 0]);
    expect(compressedRearTop[0]).toBeCloseTo(0.0706, 3);
    expect(compressedRearTop[1]).toBeCloseTo(0.0330, 3);
    expect(1.726 + compressedRearTop[0]).toBeCloseTo(1.795, 2);
    expect(rig.pivots['AP_Cushion']!.pivot).toEqual([-0.226, 0.43, -0.37]);
    expect(rig.anchors['A_CushionPivot']?.position).toEqual(rig.pivots['AP_Cushion']!.pivot);
    const sofaPivot = rotateByQuaternion(sofaFrame!, rig.pivots['AP_Cushion']!.pivot);
    expect(sofaPivot[0] + 1.5).toBeCloseTo(1.726, 5);
    expect(sofaPivot[1]).toBeCloseTo(0.43, 5);
    expect(sofaPivot[2] - 0.255).toBeCloseTo(0.115, 5);
    const patchNode = rig.modelNodes.nodeTransforms['AP_Patch'];
    expect(patchNode).toBeDefined();
    const liftedPatch = rotateByQuaternion(worldTurn, patchNode!.translation);
    expect(liftedPatch[0] + 1.726).toBeCloseTo(1.593, 2);
    expect(liftedPatch[1] + 0.43).toBeCloseTo(0.716, 2);
    const undersideNormal = rotateByQuaternion(worldTurn, [0, -1, 0]);
    expect(undersideNormal[0]).toBeLessThan(-0.9);
    expect(undersideNormal[1]).toBeLessThan(-0.4);
    expect(rig.pivots['AP_SeamFlap']!.pivot).toEqual([0.3455, 0, 0]);
    expect(rig.fitFrames['fit-cushion']?.desktop).toMatchObject({
      position: [0.99, 0.63, 0.115], target: [1.593, 0.716, 0.115], fieldOfViewDegrees: 24,
    });
    expect(rig.fitFrames['fit-cushion']?.phone).toMatchObject({
      position: [0.99, 0.63, 0.115], target: [1.593, 0.716, 0.115], fieldOfViewDegrees: 34,
    });
    expect(rig.bakeLights[0]).toMatchObject({
      name: 'AP_WindowBake', position: [1.94, 1.65, -0.35], target: [1.35, 0.62, 0.1], power: 24, angle: 82,
    });
  });

  it('seats the printed tin on the front face under the latch fixing plate', () => {
    expect(rig.dimensionsMm['tin-packing']).toEqual([34, 24, 0.3]);
    expect(rig.modelNodes.nodeTransforms['AP_TinPacking']?.translation).toEqual([-0.095, -0.0025, 0.10015]);
    expect(rig.anchors['A_TinCut']).toMatchObject({ parent: 'AP_TinPacking', position: [0, 0, 0] });
    expect(rig.anchors['A_TinPrint']).toMatchObject({ parent: 'AP_TinPacking', position: [0, 0, 0.00025] });
    expect(rig.anchors['A_TinBearing']).toMatchObject({
      parent: 'AP_Housing', position: [-0.095, 0.0085, 0.10415],
    });
    expect(rig.fitFrames['fit-repair-cover']?.desktop).toMatchObject({
      position: [-0.145, 0.875, 0.17], target: [-0.215, 0.8, -0.058], fieldOfViewDegrees: 23,
    });
  });

  it('keeps the transmitter and ceramic moving parts on fixed bearings', () => {
    expect(rig.anchors['A_TinBearing']).toMatchObject({
      parent: 'AP_Housing', position: [-0.095, 0.0085, 0.10415],
    });
    expect(rig.anchors['A_LidPinL']).toMatchObject({
      parent: 'AP_Flap', position: [-0.128, -0.0135, 0.02],
    });
    expect(rig.anchors['A_LidPinR']).toMatchObject({
      parent: 'AP_Flap', position: [0.128, -0.0135, 0.02],
    });
    expect(rig.anchors['A_FingerToothContact']).toMatchObject({
      parent: 'AP_Housing', position: [-0.07, 0.006347, 0.001312],
    });
    expect(rig.anchors['A_CradleJournal']).toMatchObject({
      parent: 'AP_Table', position: [0.14, 0.77, -0.3],
    });
    expect(rig.anchors['A_ParallelJournal']).toMatchObject({
      parent: 'AP_Table', position: [0.18, 0.8, -0.33],
    });
    expect(rig.anchors['A_SaucerTiltPinL']).toMatchObject({
      parent: 'AP_Table', position: [0.348, 0.766, -0.381],
    });
    expect(rig.anchors['A_SaucerTiltPinR']).toMatchObject({
      parent: 'AP_Table', position: [0.452, 0.766, -0.381],
    });
    expect(rig.pivots['AP_PhoneRest']!.pivot).toEqual([0.1, 0.762, -0.079]);
    expect(rig.modelNodes.nodeTransforms['AP_PhoneSleeveFrame']?.translation).toEqual([0.048, 0.011, -0.089]);
    expect(rig.reveals['transmitter-found']?.phone).toMatchObject({
      position: [-0.05, 1.27, 0.47],
      target: [-0.005, 0.84, -0.16],
      fieldOfViewDegrees: 43.5,
    });
    expect(rig.pivots['AP_Finger']!.frameRotation).toEqual([0, 0.8870108332, 0.4617486132, 0]);
    expect(rig.modelNodes.nodeTransforms['AP_Patch']?.translation).toEqual([0.315, 0.00195, 0]);
  });

  it('raises the complete table plate assembly above the timber', () => {
    expect(rig.pivots['AP_TablePlate']!.pivot).toEqual([-0.42, 0.7662, -0.14]);
    expect(rig.anchors['A_TablePlatePivot']?.position).toEqual([-0.42, 0.7662, -0.14]);
    expect(rig.assemblies['table-plate']!.sweptBounds).toEqual({
      min: [-0.48, 0.7652, -0.18], max: [-0.2, 0.8452, -0.01],
    });
  });

  it('opens the list leaf toward the visitor while preserving the local positive Y travel', () => {
    const joint = rig.pivots['AP_ListLeaf']!;
    const frame = joint.frameRotation;
    expect(frame).toEqual([1, 0, 0, 0]);
    expect(joint.pivot).toEqual([0.3375, 0.48, 0.05]);
    const halfAngle = joint.end * Math.PI / 360;
    const localTravel = [0, Math.sin(halfAngle), 0, Math.cos(halfAngle)];
    const inverseFrame = [-frame![0], -frame![1], -frame![2], frame![3]];
    const worldTravel = multiplyQuaternions(multiplyQuaternions(frame!, localTravel), inverseFrame);
    const openedFaceNormal = rotateByQuaternion(worldTravel, [1, 0, 0]);
    expect(openedFaceNormal[2]).toBeGreaterThan(0.9);
    expect(rig.anchors['A_ListLeafPivot']?.position).toEqual(joint.pivot);
    expect(rig.fitFrames['fit-shopping-list']?.desktop).toMatchObject({
      position: [-0.745, 1.325, 0.425], target: [-1.04, 1.265, 0.082], fieldOfViewDegrees: 26,
    });
    expect(rig.fitFrames['fit-shopping-list']?.phone).toMatchObject({
      position: [-0.745, 1.325, 0.425], target: [-1.04, 1.265, 0.082], fieldOfViewDegrees: 49,
    });
    expect(rig.runtimeLights.find(light => light.name === 'AP_CabinetLight')).toMatchObject({
      position: [-0.935, 1.411, 0.35], target: [-1.043, 1.275, 0.081], power: 3.2, angle: 40,
    });
  });

  it('keeps station, reveal, and fitting frames roll-free and attached to known model nodes', () => {
    expect(Object.keys(rig.cameras).sort()).toEqual(['entry-sofa', 'kitchen', 'table']);
    expect(Object.keys(rig.reveals).sort()).toEqual(['saucer-reveal', 'transmitter-found', 'transmitter-reveal']);
    expect(rig.reveals['transmitter-reveal']?.phone).toMatchObject({
      position: [-0.05, 1.27, 0.47],
      target: [-0.05, 0.84, -0.16],
      fieldOfViewDegrees: 47,
    });
    const names = new Set([...rig.modelNodes.required, ...rig.modelNodes.auxiliary]);
    const frames = [
      ...Object.values(rig.cameras).flatMap(screens => Object.values(screens)),
      ...Object.values(rig.reveals).flatMap(screens => Object.values(screens)),
      ...Object.values(rig.fitFrames).flatMap(screens => Object.values(screens)),
    ];
    for (const frame of frames) {
      expect(frame.rollDegrees).toBe(0);
      expect(frame.fieldOfViewDegrees).toBeGreaterThan(15);
      expect(frame.fieldOfViewDegrees).toBeLessThan(100);
      expect(frame.position.every(Number.isFinite)).toBe(true);
      expect(frame.target.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(...frame.position.map((value, index) => value - frame.target[index]!))).toBeGreaterThan(0.1);
      for (const node of frame.envelope) expect(names, node).toContain(node);
    }
    expect(Object.keys(rig.fitFrames)).toHaveLength(14);
  });

  it('authors a real Table turn origin and a valid zero-roll quarter-turn heading', () => {
    expect(Object.keys(rig.turnFrames)).toEqual(['table']);
    const turn = rig.turnFrames.table;
    expect(turn.position.every(Number.isFinite)).toBe(true);
    expect(turn.forward.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...turn.forward)).toBeCloseTo(1, 4);
    expect(turn.fieldOfViewDegrees).toBeGreaterThan(15);
    expect(turn.fieldOfViewDegrees).toBeLessThan(70);
  });

  it('keeps each selectable assembly supported and inside measured bounds', () => {
    expect(Object.keys(rig.assemblies)).toHaveLength(12);
    const nodes = new Set([...rig.modelNodes.required, ...rig.modelNodes.auxiliary]);
    const anchors = new Set(Object.keys(rig.anchors));
    for (const [id, assembly] of Object.entries(rig.assemblies)) {
      expect(assembly.root, id).toBeTruthy();
      expect(nodes, id).toContain(assembly.root);
      expect(assembly.support.length, id).toBeGreaterThan(0);
      for (const support of assembly.support) expect(nodes, `${id}:${support}`).toContain(support);
      for (const [action, parts] of Object.entries(assembly.hitParts)) {
        expect(action.length).toBeGreaterThan(0);
        for (const part of parts) expect(nodes, `${id}:${part}`).toContain(part);
      }
      for (const anchor of assembly.contactAnchors) expect(anchors, `${id}:${anchor}`).toContain(anchor);
      for (let axis = 0; axis < 3; axis += 1) {
        expect(assembly.sweptBounds.min[axis]!, id).toBeLessThan(assembly.sweptBounds.max[axis]!);
      }
    }
  });

  it.skipIf(!existsSync(sourceFile) || !existsSync(runtimeFile))('validates source and prune-before-Draco runtime GLBs against the rig', () => {
    const source = unpack(sourceFile);
    const runtime = unpack(runtimeFile);
    const required = new Set([...rig.modelNodes.required, ...rig.modelNodes.auxiliary, ...Object.keys(rig.anchors)]);
    const parentContracts = rig.modelNodes.parentContracts;
    for (const [label, glb] of [['source', source], ['runtime', runtime]] as const) {
      const document = glb.json;
      const nodes = document.nodes ?? [];
      const names = nodes.map(node => node.name).filter((name): name is string => Boolean(name));
      expect(new Set(names).size, `${label} duplicate nodes`).toBe(names.length);
      expect(names, `${label} model nodes`).toEqual(expect.arrayContaining([...required]));
      expect(document.images ?? [], `${label} images`).toHaveLength(0);
      expect(document.buffers?.every(buffer => buffer.uri === undefined), `${label} self-contained`).toBe(true);
      for (const node of nodes) {
        expect((node.scale ?? [1, 1, 1]).every(scale => scale > 0), `${label}:${node.name} positive scale`).toBe(true);
      }
      const parentByName = new Map<string, string>();
      for (const parent of nodes) for (const child of parent.children ?? []) {
        const childName = nodes[child]?.name;
        if (parent.name && childName) parentByName.set(childName, parent.name);
      }
      for (const [child, parent] of Object.entries(parentContracts)) expect(parentByName.get(child), `${label}:${child}`).toBe(parent);
      for (const anchor of Object.keys(rig.anchors)) {
        let current = parentByName.get(anchor);
        let rooted = false;
        while (current) {
          if (current === rig.modelNodes.root) { rooted = true; break; }
          current = parentByName.get(current);
        }
        expect(rooted, `${label}:${anchor} under root`).toBe(true);
      }
      for (const name of rig.modelNodes.required.filter(name => name !== rig.modelNodes.root)) {
        const node = nodes.find(item => item.name === name);
        expect(node?.mesh, `${label}:${name} has fabricated geometry`).toBeDefined();
      }
      for (const mesh of document.meshes ?? []) for (const primitive of mesh.primitives) {
        const material = document.materials?.[primitive.material ?? -1]?.name ?? '';
        if (material.startsWith('Apartment Atlas ')) expect(primitive.attributes).toHaveProperty('_ATLAS');
      }
    }
    expect(source.json.extensionsRequired ?? []).not.toContain('KHR_draco_mesh_compression');
    expect(runtime.json.extensionsRequired ?? []).toContain('KHR_draco_mesh_compression');
    expect(drawCalls(runtime.json)).toBeLessThanOrEqual(rig.budgets.maxDrawCalls);
    expect(triangles(runtime.json)).toBeLessThanOrEqual(rig.budgets.maxTriangles);
    expect(source.bin.byteLength).toBeGreaterThan(0);
    expect(runtime.bin.byteLength).toBeGreaterThan(0);
    const sourceTargets = source.json.nodes?.filter(node => node.extras?.['actionTarget']).length ?? 0;
    const runtimeTargets = runtime.json.nodes?.filter(node => node.extras?.['actionTarget']).length ?? 0;
    expect(runtimeTargets).toBe(sourceTargets);
    const sofa = source.json.nodes?.find(node => node.name === 'AP_Sofa');
    const sofaPositionAccessors = (source.json.meshes?.[sofa?.mesh ?? -1]?.primitives ?? [])
      .map(primitive => source.json.accessors?.[primitive.attributes['POSITION'] ?? -1])
      .filter((accessor): accessor is NonNullable<typeof accessor> => Boolean(accessor?.min && accessor.max));
    expect(sofaPositionAccessors.length).toBeGreaterThan(0);
    const sofaRotation = sofa?.rotation ?? [0, 0, 0, 1];
    const sofaTranslation = sofa?.translation ?? [0, 0, 0];
    const sofaWorldX: number[] = [];
    for (const accessor of sofaPositionAccessors) {
      for (const x of [accessor.min![0]!, accessor.max![0]!]) {
        for (const y of [accessor.min![1]!, accessor.max![1]!]) {
          for (const z of [accessor.min![2]!, accessor.max![2]!]) {
            const world = rotateByQuaternion(sofaRotation, [x, y, z]);
            sofaWorldX.push(world[0] + sofaTranslation[0]!);
          }
        }
      }
    }
    expect(Math.min(...sofaWorldX)).toBeGreaterThan(0.3);
    expect(Math.max(...sofaWorldX)).toBeGreaterThan(1.8);
  });
});
