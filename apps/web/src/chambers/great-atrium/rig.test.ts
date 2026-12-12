// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { COPY } from './copy.ts';
import { PHONE_FRAME_LIFT, PHONE_FRAME_MAX_WIDTH } from './scene/scene-model.ts';

type Vec3 = readonly [number, number, number];
type BoxSpec = { center: Vec3; size: Vec3 };
type SupportCell = { strapInstanceId: number; crossBeam: string; beam: string; column: string; foot: string };
type Batch = {
  name: string;
  prototype: string;
  count: number;
  layout: {
    rows: number;
    columns: number;
    firstGlobalRow: number;
    firstGlobalColumn: number;
    origin: Vec3;
    step: Vec3;
    offsets?: Vec3[];
    baseBatches?: string[];
  };
};

const rig = JSON.parse(readFileSync(new URL('./rig.json', import.meta.url), 'utf8')) as {
  coordinateSystem: { runtimeConversion: string; cameraRollDegrees: number };
  modelNodes: { required: string[]; auxiliary: string[]; parentContracts: Record<string, string> };
  stage: {
    travelClearance: number;
    farBayColour: string;
    cameraBoundsModel: { min: Vec3; max: Vec3 };
    table: { center: Vec3; size: Vec3; rearRightCorner: Vec3 };
    repairFoot: { position: Vec3; distanceBeyondRearRightCorner: number };
    roof: { bounds: { min: readonly [number, number]; max: readonly [number, number] }; height: number };
  };
  cameras: Record<string, {
    role: string;
    finale?: boolean;
    desktop: { position: Vec3; target: Vec3; pitchDegrees: number; rollDegrees: number; fieldOfViewDegrees: number };
    phone: { position: Vec3; target: Vec3; pitchDegrees: number; rollDegrees: number; fieldOfViewDegrees: number };
  }>;
  closeUps: { id: string; position: Vec3; target: Vec3; rollDegrees: number }[];
  anchors: Record<string, { position: Vec3; parent: string; binding?: { batch: string; instanceId: number; supportCell: [number, number] } }>;
  derivedAnchors: Record<string, { path: string; fractionByLength: number }>;
  strokePaths: Record<string, { from: string; to: string; points: Vec3[] }>;
  pivots: Record<string, { parent: string; position: Vec3; axis: 'X' | 'Y' | 'Z' }>;
  instances: {
    prototypes: Record<string, { node: string; dimensions: Vec3; trianglesPerInstance: number; totalCount: number }>;
    batches: Batch[];
    supportMap: { squareRowsPerCell: number; squareColumnsPerCell: number; cells: SupportCell[][] };
    representativeSquare: { batch: string; instanceId: number };
  };
  runtimeLights: { name: string; type: string; position: Vec3; target?: Vec3; castShadow?: boolean }[];
  supportGeometry: {
    contactToleranceMm: number;
    floor: BoxSpec;
    foot: { baseSize: Vec3; baseCenterZ: number; capSize: Vec3; capCenterZ: number };
    column: { width: number; heightAboveRoof: number };
    beam: { width: number; depth: number };
    ceilingBeams: { origin: Vec3; stepY: number; count: number; size: Vec3; endSupportSize: Vec3 };
    exitLeaf: { panel: BoxSpec; insetPanel: BoxSpec; ringPull: { center: Vec3; majorRadius: number; minorRadius: number } };
    doorChain: { start: Vec3; count: number; stepX: number; sag: number; majorRadius: number; minorRadius: number };
    leftSheet: BoxSpec;
    pencilShoe: BoxSpec;
    cover: { felt: BoxSpec; feltPads: BoxSpec[]; supportSection: BoxSpec; bodyCenterLocal: Vec3; bodySize: Vec3 };
    hinge: { baseFoot: BoxSpec; supports: BoxSpec[]; pin: BoxSpec; movingLeafCenterLocal: Vec3; movingLeafSize: Vec3 };
    repair: { tagSize: Vec3; spareShimSize: Vec3 };
    stitching: {
      upper: { node: string; parent: string; supportedBy: string; segments: number; start: Vec3; endX: number; stepY: number; radius: number };
      lower: { node: string; parent: string; supportedBy: string; segments: number; start: Vec3; stepY: number; endOffset: Vec3; radius: number };
    };
  };
  budget: { maxCalls: number; maxTriangles: number; runtimeLights: number };
};

type Bounds3 = { min: Vec3; max: Vec3 };

function toModel(point: Vec3): Vec3 {
  return [point[0], point[2], -point[1]];
}

function boxBounds(center: Vec3, size: Vec3): Bounds3 {
  return {
    min: [center[0] - size[0] / 2, center[1] - size[1] / 2, center[2] - size[2] / 2],
    max: [center[0] + size[0] / 2, center[1] + size[1] / 2, center[2] + size[2] / 2],
  };
}

function boxGap(left: Bounds3, right: Bounds3): number {
  const axisGap = (axis: 0 | 1 | 2) => Math.max(0, left.min[axis] - right.max[axis], right.min[axis] - left.max[axis]);
  return Math.hypot(axisGap(0), axisGap(1), axisGap(2));
}

function squareBinding(batch: Batch, instanceId: number) {
  const row = Math.floor(instanceId / batch.layout.columns);
  const column = instanceId % batch.layout.columns;
  const globalRow = batch.layout.firstGlobalRow + row;
  const globalColumn = batch.layout.firstGlobalColumn + column;
  const supportRow = Math.floor(globalRow / rig.instances.supportMap.squareRowsPerCell);
  const supportColumn = Math.floor(globalColumn / rig.instances.supportMap.squareColumnsPerCell);
  const support = rig.instances.supportMap.cells[supportRow]?.[supportColumn];
  if (!support) throw new Error(`Missing support cell for ${batch.name}:${instanceId}`);
  return {
    square: { batch: batch.name, instanceId },
    strap: { batch: 'GA_Straps', instanceId: support.strapInstanceId },
    crossBeam: support.crossBeam,
    beam: support.beam,
    column: support.column,
    foot: support.foot,
    position: [
      batch.layout.origin[0] + column * batch.layout.step[0],
      batch.layout.origin[1] + row * batch.layout.step[1],
      batch.layout.origin[2] + row * batch.layout.step[2] + column * batch.layout.step[2],
    ],
    supportCell: [supportRow, supportColumn],
  };
}

function parseGlb(bytes: Buffer) {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(28);
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.byteLength);
  const jsonLength = bytes.readUInt32LE(12);
  expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a);
  return JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8').trim()) as {
    nodes?: { name?: string; children?: number[]; translation?: number[]; scale?: number[]; matrix?: number[]; extras?: Record<string, unknown>; mesh?: number }[];
    meshes?: { primitives?: { mode?: number; indices?: number; material?: number; attributes?: { POSITION?: number } }[] }[];
    materials?: { name?: string }[];
    accessors?: { count: number; min?: number[]; max?: number[] }[];
    buffers?: { uri?: string }[];
    images?: unknown[];
    extensionsRequired?: string[];
  };
}

function assertPositiveNodeTransforms(document: ReturnType<typeof parseGlb>) {
  for (const node of document.nodes ?? []) {
    if (node.scale) expect(node.scale.every(value => value > 0), node.name).toBe(true);
    if (node.matrix) {
      const m = node.matrix;
      const determinant = m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!)
        - m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!)
        + m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);
      expect(determinant, node.name).toBeGreaterThan(0);
    }
  }
}

function projectPoint(
  camera: { position: Vec3; target: Vec3; fieldOfViewDegrees: number },
  point: Vec3,
  width = 390,
  height = 236,
): [number, number] {
  const subtract = (left: Vec3, right: Vec3): Vec3 => [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
  const dot = (left: Vec3, right: Vec3): number => left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
  const normalize = (vector: Vec3): Vec3 => {
    const length = Math.hypot(...vector);
    return [vector[0] / length, vector[1] / length, vector[2] / length];
  };
  const cross = (left: Vec3, right: Vec3): Vec3 => [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
  const forward = normalize(subtract(camera.target, camera.position));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const relative = subtract(point, camera.position);
  const depth = dot(relative, forward);
  const tangent = Math.tan(camera.fieldOfViewDegrees * Math.PI / 360);
  const aspect = width / height;
  const ndcX = dot(relative, right) / (depth * tangent * aspect);
  const ndcY = dot(relative, up) / (depth * tangent);
  // A phone band shows the picture raised, clear of the tray over its foot (see scene-model.ts).
  const lift = width <= PHONE_FRAME_MAX_WIDTH ? Math.round(height * PHONE_FRAME_LIFT) : 0;
  return [(ndcX + 1) * width / 2, (1 - ndcY) * height / 2 - lift];
}

// The scene band at the two review viewports: 1440 x 900 desktop (beside the 400 px rail) and
// 390 x 844 phone (between the tool strip and the stations).
const DESKTOP_BAND = [1040, 844] as const;
const PHONE_BAND = [390, 650] as const;

const runtimeModel = parseGlb(gunzipSync(readFileSync(new URL('./assets/great-atrium-runtime.glb.gz', import.meta.url))));

/** World bounds of a named runtime model node and its children, in Y-up model space. */
function nodeBounds(name: string): Bounds3 {
  const nodes = runtimeModel.nodes ?? [];
  const parents = new Map<number, number>();
  nodes.forEach((node, index) => node.children?.forEach(child => parents.set(child, index)));
  const worldOffset = (index: number): Vec3 => {
    let offset: Vec3 = [0, 0, 0];
    for (let current: number | undefined = index; current !== undefined; current = parents.get(current)) {
      const node = nodes[current]!;
      // The room model is exported with translations only; anything else needs a full transform here.
      expect(node.matrix ?? node.scale ?? (node as { rotation?: number[] }).rotation, `${node.name} transform`).toBeUndefined();
      const t = node.translation ?? [0, 0, 0];
      offset = [offset[0] + t[0]!, offset[1] + t[1]!, offset[2] + t[2]!];
    }
    return offset;
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (index: number) => {
    const node = nodes[index]!;
    if (node.mesh !== undefined) {
      const offset = worldOffset(index);
      for (const primitive of runtimeModel.meshes?.[node.mesh]?.primitives ?? []) {
        const accessor = runtimeModel.accessors?.[primitive.attributes?.POSITION ?? -1];
        if (!accessor?.min || !accessor.max) throw new Error(`Missing position bounds for ${node.name}`);
        for (const axis of [0, 1, 2] as const) {
          min[axis] = Math.min(min[axis]!, accessor.min[axis]! + offset[axis]);
          max[axis] = Math.max(max[axis]!, accessor.max[axis]! + offset[axis]);
        }
      }
    }
    node.children?.forEach(visit);
  };
  const root = nodes.findIndex(node => node.name === name);
  if (root < 0) throw new Error(`Runtime model has no node ${name}`);
  visit(root);
  return { min: min as unknown as Vec3, max: max as unknown as Vec3 };
}

function boundsCentre(bounds: Bounds3): Vec3 {
  return [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
}

function boundsCorners(bounds: Bounds3): Vec3[] {
  const corners: Vec3[] = [];
  for (const x of [bounds.min[0], bounds.max[0]]) for (const y of [bounds.min[1], bounds.max[1]]) for (const z of [bounds.min[2], bounds.max[2]]) corners.push([x, y, z]);
  return corners;
}

/** Screen-space rectangle of a box in a frame, in CSS px of the scene band. */
function projectedRect(camera: { position: Vec3; target: Vec3; fieldOfViewDegrees: number }, bounds: Bounds3, band: readonly [number, number]) {
  const points = boundsCorners(bounds).map(corner => projectPoint(camera, corner, band[0], band[1]));
  return {
    left: Math.min(...points.map(point => point[0])),
    right: Math.max(...points.map(point => point[0])),
    top: Math.min(...points.map(point => point[1])),
    bottom: Math.max(...points.map(point => point[1])),
  };
}

/** True when the straight line between two points passes through the box. */
function segmentCrossesBox(from: Vec3, to: Vec3, box: Bounds3): boolean {
  let enter = 0;
  let exit = 1;
  for (const axis of [0, 1, 2] as const) {
    const delta = to[axis] - from[axis];
    if (Math.abs(delta) < 1e-9) {
      if (from[axis] < box.min[axis] || from[axis] > box.max[axis]) return false;
      continue;
    }
    const a = (box.min[axis] - from[axis]) / delta;
    const b = (box.max[axis] - from[axis]) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  return enter <= exit;
}

describe('Great Atrium fabrication rig', () => {
  it('names every parent-contract node in the rig, as the Blender generator requires', () => {
    const raw = JSON.parse(readFileSync(new URL('./rig.json', import.meta.url), 'utf8')) as {
      modelNodes: { required: string[]; auxiliary: string[]; parentContracts: Record<string, string> };
    };
    const names = new Set([...raw.modelNodes.required, ...raw.modelNodes.auxiliary]);
    const missing = Object.entries(raw.modelNodes.parentContracts).flat().filter((name) => !names.has(name));
    expect(missing).toEqual([]);
  });

  it('keeps the architecture node and anchor names with one positive-scale model root', () => {
    expect(rig.coordinateSystem.runtimeConversion).toBe('[x, z, -y]');
    expect(rig.coordinateSystem.cameraRollDegrees).toBe(0);
    expect(rig.stage.farBayColour).toBe('#100c08');
    expect(rig.modelNodes.required[0]).toBe('GA_Root');
    expect(new Set(rig.modelNodes.required).size).toBe(rig.modelNodes.required.length);
    expect(rig.modelNodes.required).toEqual(expect.arrayContaining([
      'GA_Floor', 'GA_ExitJamb', 'GA_ExitDoor', 'GA_Beam_North', 'GA_Beam_South', 'GA_Beam_East', 'GA_Beam_West',
      'GA_Column_NW', 'GA_Column_NE', 'GA_Column_SW', 'GA_Column_SE',
      'GA_Foot_NW', 'GA_Foot_NE', 'GA_Foot_SW', 'GA_Foot_SE',
      'GA_Squares_A', 'GA_Squares_B', 'GA_Straps', 'GA_Rivets', 'GA_Table', 'GA_Plate',
      'GA_LeftSheet', 'GA_PencilShoe', 'GA_KeyExchange', 'GA_KeyTomorrow', 'GA_KeyOfficeReturn',
      'GA_OfficeClip', 'GA_MemoSlip', 'GA_ExchangeCard', 'GA_TomorrowHolder', 'GA_TicketSlip',
      'GA_CoverPivot', 'GA_Catch', 'GA_Felt', 'GA_SupportSection', 'GA_BracketPivot',
      'GA_BracketSheet', 'GA_ArmPivot', 'GA_LeatherFold', 'GA_Ledger', 'GA_Bench',
      'GA_BenchClip', 'GA_BenchPage', 'GA_BearingFoot', 'GA_InstalledShim', 'GA_RepairTagPivot',
      'GA_BlueStitch', 'GA_BlueStitchTag', 'GA_SparePivot', 'GA_CoverHingeBase', 'GA_CoverHingePin',
      'GA_CoverHingeLeaf',
    ]));
    expect(rig.modelNodes.parentContracts).toMatchObject({
      GA_DoorChain: 'GA_ExitLeaf_R',
      GA_Cover: 'GA_CoverPivot',
      GA_CoverHingeLeaf: 'GA_CoverPivot',
      GA_BlueStitch: 'GA_SparePivot',
      GA_BlueStitchTag: 'GA_RepairTagPivot',
    });
    expect(Object.keys(rig.anchors)).toEqual(expect.arrayContaining([
      'A_OfficeStart', 'A_Exchange', 'A_Tomorrow', 'A_OfficeReturn', 'A_Signature', 'A_ExitMargin',
      'A_MemoAddress', 'A_HolderName', 'A_ReturnAddress', 'A_DrawnBearing', 'A_RepairIndex',
      'A_BuckleHoles', 'A_InkJump', 'A_StraightDash', 'A_RealShimEdge', 'A_InstalledCut',
      'A_SpareCut', 'A_SquareAboveTable',
    ]));
    expect(Object.keys(rig.derivedAnchors)).toEqual(['A_Line1Mid', 'A_Line2Mid', 'A_Line3Mid']);
    for (const [name, derived] of Object.entries(rig.derivedAnchors)) {
      expect(derived.fractionByLength, name).toBe(0.5);
      expect(rig.strokePaths[derived.path]).toBeDefined();
    }
    expect(rig.modelNodes.auxiliary).toEqual(expect.arrayContaining([
      'GA_ExitLeaf_L', 'GA_ExitLeaf_R', 'GA_RingPull_L', 'GA_RingPull_R', 'GA_DoorChain', 'GA_EntryLamp', 'GA_Foliage',
      'GA_CeilingBeams',
    ]));
    expect(rig.pivots.GA_CoverPivot!.position).toEqual([0.42, 3.45, 1.01]);
    expect(rig.pivots.GA_BracketPivot!.position).toEqual([-3.2, 2.74, 0.9375]);
    expect(rig.pivots.GA_ArmPivot!.position).toEqual([-3.18, 3, 1]);
    expect(rig.pivots.GA_RepairTagPivot!.position).toEqual([2.36, 4.69, 0.86]);
    expect(rig.pivots.GA_SparePivot).toMatchObject({ parent: 'GA_RepairTagPivot', position: [0.02, 0, 0.0215] });
    expect(rig.pivots.GA_ExitLeaf_R).toMatchObject({ parent: 'GA_ExitDoor', axis: 'Z', position: [0.66, 0, 0] });
  });

  it('maps every square instance through a stable strap, beam, column and foot', () => {
    const batches = new Map(rig.instances.batches.map(batch => [batch.name, batch]));
    expect([...batches].map(([name, batch]) => [name, batch.count])).toEqual([
      ['GA_Squares_A', 1024], ['GA_Squares_B', 1024], ['GA_Straps', 64], ['GA_Rivets', 4096],
    ]);
    expect(rig.instances.supportMap.cells).toHaveLength(8);
    expect(rig.instances.supportMap.cells.every(row => row.length === 8)).toBe(true);
    const strapIds = new Set<number>();
    for (const row of rig.instances.supportMap.cells) for (const cell of row) {
      expect(cell.beam).toMatch(/^GA_Beam_(North|South|East|West)$/);
      expect(cell.crossBeam).toBe('GA_CeilingBeams');
      expect(cell.column).toMatch(/^GA_Column_(NW|NE|SW|SE)$/);
      expect(cell.foot).toMatch(/^GA_Foot_(NW|NE|SW|SE)$/);
      strapIds.add(cell.strapInstanceId);
    }
    expect(strapIds.size).toBe(64);
    let resolved = 0;
    for (const batchName of ['GA_Squares_A', 'GA_Squares_B']) {
      const batch = batches.get(batchName)!;
      for (let instanceId = 0; instanceId < batch.count; instanceId += 1) {
        const binding = squareBinding(batch, instanceId);
        expect(binding.strap.batch).toBe('GA_Straps');
        expect(binding.strap.instanceId).toBeGreaterThanOrEqual(0);
        expect(binding.strap.instanceId).toBeLessThan(64);
        expect(binding.crossBeam).toBe('GA_CeilingBeams');
        expect(binding.beam).toMatch(/^GA_Beam_/);
        expect(binding.column).toMatch(/^GA_Column_/);
        expect(binding.foot).toMatch(/^GA_Foot_/);
        resolved += 1;
      }
    }
    expect(resolved).toBe(2048);
    const representative = rig.anchors.A_SquareAboveTable!;
    expect(representative.binding).toEqual({ batch: 'GA_Squares_B', instanceId: 512, supportCell: [4, 4] });
    expect(squareBinding(batches.get(representative.binding!.batch)!, representative.binding!.instanceId)).toMatchObject({
      square: { batch: 'GA_Squares_B', instanceId: 512 },
      strap: { batch: 'GA_Straps', instanceId: 36 },
      crossBeam: 'GA_CeilingBeams',
      beam: 'GA_Beam_East',
      column: 'GA_Column_NE',
      foot: 'GA_Foot_NE',
      position: representative.position,
      supportCell: [4, 4],
    });
  });

  it('stores runtime poses in Y-up model space and assigns the finale to the table', () => {
    expect(Object.keys(rig.cameras)).toEqual(['inspectionTable', 'lowArm', 'repairAnchor', 'bench']);
    const tableFrame = rig.cameras.inspectionTable!;
    expect(tableFrame.finale).toBe(true);
    expect(rig.stage.travelClearance).toBe(0.08);
    const modelBounds = rig.stage.cameraBoundsModel;
    expect(modelBounds).toBeDefined();
    if (!modelBounds) return;
    const cameraPoses = [
      ...Object.entries(rig.cameras).flatMap(([name, frame]) => [
        { id: `${name}.desktop`, camera: frame.desktop },
        { id: `${name}.phone`, camera: frame.phone },
      ]),
      ...rig.closeUps.map(camera => ({ id: camera.id, camera })),
    ];
    for (const { id, camera } of cameraPoses) {
      expect(camera.rollDegrees, `${id} roll`).toBe(0);
      expect(camera.target.every(Number.isFinite), `${id} target`).toBe(true);
      expect(camera.position[1], `${id} above the floor`).toBeGreaterThan(0);
      expect(camera.position[0], `${id} x bounds`).toBeGreaterThanOrEqual(modelBounds.min[0]);
      expect(camera.position[0], `${id} x bounds`).toBeLessThanOrEqual(modelBounds.max[0]);
      expect(camera.position[1], `${id} y bounds`).toBeGreaterThanOrEqual(modelBounds.min[1]);
      expect(camera.position[1], `${id} y bounds`).toBeLessThanOrEqual(modelBounds.max[1]);
      expect(camera.position[2], `${id} z bounds`).toBeGreaterThanOrEqual(modelBounds.min[2]);
      expect(camera.position[2], `${id} z bounds`).toBeLessThanOrEqual(modelBounds.max[2]);
    }
    const pitch = (camera: { position: Vec3; target: Vec3 }) => {
      const horizontal = Math.hypot(camera.position[0] - camera.target[0], camera.position[2] - camera.target[2]);
      return Math.atan2(camera.position[1] - camera.target[1], horizontal) * 180 / Math.PI;
    };
    // The table frames stand south of the bay and below the hung roof, looking down on the drawing.
    for (const camera of [tableFrame.desktop, tableFrame.phone]) {
      expect(camera.position[2], 'the table camera stands on the visitor side').toBeGreaterThan(0);
      expect(camera.position[1], 'the table camera is under the roof').toBeLessThan(rig.stage.roof.height);
      expect(pitch(camera), 'the table camera looks down').toBeGreaterThan(8);
    }
    for (const frame of Object.values(rig.cameras)) {
      for (const camera of [frame.desktop, frame.phone]) expect(pitch(camera)).toBeCloseTo(camera.pitchDegrees, 0);
    }
    // The table frame keeps the route marks in its left half and the reveal in its right half.
    for (const [mode, camera, band] of [['desktop', tableFrame.desktop, DESKTOP_BAND], ['phone', tableFrame.phone, PHONE_BAND]] as const) {
      const inFrame = (anchorName: string) => {
        const point = projectPoint(camera, toModel(rig.anchors[anchorName]!.position), band[0], band[1]);
        expect(point[0], `${mode} ${anchorName} x`).toBeGreaterThanOrEqual(8);
        expect(point[0], `${mode} ${anchorName} x`).toBeLessThanOrEqual(band[0] - 8);
        expect(point[1], `${mode} ${anchorName} y`).toBeGreaterThanOrEqual(8);
        expect(point[1], `${mode} ${anchorName} y`).toBeLessThanOrEqual(band[1] - 8);
        return point;
      };
      const routeMarks = ['A_OfficeStart', 'A_Exchange', 'A_Tomorrow', 'A_OfficeReturn', 'A_Signature'].map(inFrame);
      const reveal = ['A_DrawnBearing', 'A_RealShimEdge'].map(inFrame);
      expect(Math.max(...routeMarks.map(point => point[0])), `${mode} route marks left of the reveal`).toBeLessThan(Math.min(...reveal.map(point => point[0])));
      if (mode === 'phone') {
        for (const point of routeMarks) expect(point[0], 'phone route marks in the left half').toBeLessThan(band[0] / 2);
        for (const point of reveal) expect(point[0], 'phone reveal in the right half').toBeGreaterThan(band[0] / 2);
      }
    }

    const beyondCorner = rig.stage.repairFoot.position[0] - rig.stage.table.rearRightCorner[0];
    expect(beyondCorner).toBeCloseTo(rig.stage.repairFoot.distanceBeyondRearRightCorner, 6);
    // The seven lights the room is allowed, with no fill among them: the lamp over the table (the one
    // shadow caster), a lamp at each of the other three stations, the lantern over the door, and a
    // faint cool glow at the window in each side wall.
    expect(rig.runtimeLights.map(light => [light.name, light.type, light.castShadow === true])).toEqual([
      ['GA_Light_Pencil', 'SpotLight', true],
      ['GA_Light_Arm', 'SpotLight', false],
      ['GA_Light_Repair', 'SpotLight', false],
      ['GA_Light_Bench', 'PointLight', false],
      ['GA_Light_Entry', 'PointLight', false],
      ['GA_Light_Window', 'PointLight', false],
      ['GA_Light_WindowWest', 'PointLight', false],
    ]);
    const tableLamp = rig.runtimeLights[0]!;
    expect(tableLamp.position[0]).toBeCloseTo(rig.stage.table.center[0], 6);
    expect(-tableLamp.position[2]).toBeCloseTo(rig.stage.table.center[1], 6);
    expect(tableLamp.position[1], 'the lamp hangs between the table and the roof').toBeGreaterThan(rig.stage.table.center[2] + 1.5);
    expect(tableLamp.position[1]).toBeLessThan(rig.stage.roof.height - 1);
    // The room's hard limits are 150 draws, 250,000 triangles and seven lights.
    expect(rig.budget).toMatchObject({ maxCalls: 150, maxTriangles: 250000, runtimeLights: 7 });
    expect(rig.budget.runtimeLights).toBeLessThanOrEqual(7);
  });

  it('shows the low arm with the pin at left, the leather stop in the middle and the ledger at right, all whole', () => {
    const lowArm = rig.cameras.lowArm!;
    const pin = toModel(rig.pivots.GA_ArmPivot!.position);
    const arm = nodeBounds('GA_ArmPivot');
    const leather = nodeBounds('GA_LeatherFold');
    const ledger = nodeBounds('GA_Ledger');
    for (const [name, camera, band, minMargin] of [
      ['phone', lowArm.phone, PHONE_BAND, 12],
      ['desktop', lowArm.desktop, DESKTOP_BAND, 24],
    ] as const) {
      const pinPoint = projectPoint(camera, pin, band[0], band[1]);
      const stopPoint = projectPoint(camera, boundsCentre(leather), band[0], band[1]);
      const ledgerPoint = projectPoint(camera, boundsCentre(ledger), band[0], band[1]);
      expect(stopPoint[0] - pinPoint[0], `${name} pin to leather stop`).toBeGreaterThanOrEqual(minMargin);
      expect(ledgerPoint[0] - stopPoint[0], `${name} leather stop to ledger`).toBeGreaterThanOrEqual(minMargin);
      for (const [part, bounds] of [['arm', arm], ['leather stop', leather], ['ledger', ledger]] as const) {
        const rect = projectedRect(camera, bounds, band);
        expect(rect.left, `${name} ${part} left edge in frame`).toBeGreaterThanOrEqual(8);
        expect(rect.right, `${name} ${part} right edge in frame`).toBeLessThanOrEqual(band[0] - 8);
        expect(rect.top, `${name} ${part} top edge in frame`).toBeGreaterThanOrEqual(8);
        expect(rect.bottom, `${name} ${part} bottom edge in frame`).toBeLessThanOrEqual(band[1] - 8);
      }
    }
  });

  it('frames each station and close-up on its fittings: whole, large enough to read, and not behind the door', () => {
    const door = [nodeBounds('GA_ExitJamb'), nodeBounds('GA_ExitDoor')];
    const closeUp = (id: string) => {
      const frame = rig.closeUps.find(entry => entry.id === id)!;
      return {
        desktop: { ...frame, fieldOfViewDegrees: 34 },
        phone: { ...frame, fieldOfViewDegrees: 38 },
      };
    };
    // whole: boxes that must sit entirely in the frame. subject: the box that must span at least a
    // tenth of the frame's width.
    const frames: [string, { desktop: { position: Vec3; target: Vec3; fieldOfViewDegrees: number }; phone: { position: Vec3; target: Vec3; fieldOfViewDegrees: number } }, string[], string][] = [
      ['lowArm', rig.cameras.lowArm!, ['GA_ArmPivot', 'GA_LeatherFold', 'GA_Ledger'], 'GA_Ledger'],
      ['repairAnchor', rig.cameras.repairAnchor!, ['GA_BearingFoot', 'GA_InstalledShim', 'GA_RepairTagPivot'], 'GA_RepairTagPivot'],
      ['bench', rig.cameras.bench!, ['GA_BenchClip', 'GA_BenchPage'], 'GA_BenchPage'],
      ['low-arm-stop', closeUp('low-arm-stop'), ['GA_LeatherFold'], 'GA_LeatherFold'],
      ['repair-cuts', closeUp('repair-cuts'), ['GA_InstalledShim', 'GA_RepairTagPivot'], 'GA_RepairTagPivot'],
      ['bench-clip', closeUp('bench-clip'), ['GA_BenchClip', 'GA_BenchPage'], 'GA_BenchPage'],
    ];
    for (const [id, frame, whole, subject] of frames) {
      for (const [mode, camera, band] of [['desktop', frame.desktop, DESKTOP_BAND], ['phone', frame.phone, PHONE_BAND]] as const) {
        for (const part of whole) {
          const bounds = nodeBounds(part);
          const rect = projectedRect(camera, bounds, band);
          expect(rect.left, `${id} ${mode} ${part} left edge in frame`).toBeGreaterThanOrEqual(0);
          expect(rect.right, `${id} ${mode} ${part} right edge in frame`).toBeLessThanOrEqual(band[0]);
          expect(rect.top, `${id} ${mode} ${part} top edge in frame`).toBeGreaterThanOrEqual(0);
          expect(rect.bottom, `${id} ${mode} ${part} bottom edge in frame`).toBeLessThanOrEqual(band[1]);
          for (const blocker of door) {
            expect(segmentCrossesBox(camera.position, boundsCentre(bounds), blocker), `${id} ${mode} sees ${part} past the door`).toBe(false);
          }
        }
        const subjectRect = projectedRect(camera, nodeBounds(subject), band);
        expect(subjectRect.right - subjectRect.left, `${id} ${mode} ${subject} width`).toBeGreaterThanOrEqual(band[0] / 10);
      }
    }
    // The bench frame keeps a sliver of the doorway: the jamb post beside the bench, at the left.
    const jamb = nodeBounds('GA_ExitJamb');
    const post: Vec3 = [jamb.min[0], 1, jamb.min[2]];
    for (const [mode, camera, band] of [['desktop', rig.cameras.bench!.desktop, DESKTOP_BAND], ['phone', rig.cameras.bench!.phone, PHONE_BAND]] as const) {
      const point = projectPoint(camera, post, band[0], band[1]);
      expect(point[0], `bench ${mode} jamb post in frame`).toBeGreaterThanOrEqual(0);
      expect(point[0], `bench ${mode} jamb post at the left`).toBeLessThan(band[0] * 0.4);
      expect(point[1], `bench ${mode} jamb post in frame`).toBeGreaterThanOrEqual(0);
      expect(point[1], `bench ${mode} jamb post in frame`).toBeLessThanOrEqual(band[1]);
    }
  });

  it('looks across the low-arm axis within twenty degrees of perpendicular', () => {
    const lowArm = rig.cameras.lowArm!;
    const armAxis = toModel([0, 1, 0]);
    const dot = (left: Vec3, right: Vec3) => left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
    const normalize = (vector: Vec3): Vec3 => {
      const length = Math.hypot(...vector);
      return [vector[0] / length, vector[1] / length, vector[2] / length];
    };
    const maxAxisAlignment = Math.sin(20 * Math.PI / 180);
    for (const [name, camera] of [['phone', lowArm.phone], ['desktop', lowArm.desktop]] as const) {
      const viewDirection = normalize([
        camera.target[0] - camera.position[0],
        camera.target[1] - camera.position[1],
        camera.target[2] - camera.position[2],
      ]);
      expect(Math.abs(dot(viewDirection, armAxis)), `${name} view angle across arm`).toBeLessThanOrEqual(maxAxisAlignment);
    }
  });

  it('keeps each authored part in contact with its physical support within one millimetre', () => {
    const squareBatch = rig.instances.batches.find(batch => batch.name === 'GA_Squares_A')!;
    const squareSize = rig.instances.prototypes[squareBatch.prototype]!.dimensions;
    expect(Math.abs(squareBatch.layout.step[0] - squareSize[0]) * 1000, 'continuous ceiling tile columns').toBeLessThanOrEqual(1);
    expect(Math.abs(squareBatch.layout.step[1] - squareSize[1]) * 1000, 'continuous ceiling tile rows').toBeLessThanOrEqual(1);
    const geometry = rig.supportGeometry;
    expect(geometry).toBeDefined();
    if (!geometry) return;
    const tolerance = geometry.contactToleranceMm / 1000;
    expect(geometry.contactToleranceMm).toBeLessThanOrEqual(1);
    const checked: string[] = [];
    const requireContact = (part: string, support: string, partBox: Bounds3, supportBox: Bounds3) => {
      const gap = boxGap(partBox, supportBox);
      expect(gap, `${part} rests on ${support}; gap ${gap * 1000} mm`).toBeLessThanOrEqual(tolerance);
      checked.push(`${part} -> ${support}`);
    };
    const requireFaceContact = (part: string, support: string, partFace: number, supportFace: number) => {
      const gap = Math.abs(partFace - supportFace);
      expect(gap, `${part} touches ${support}; face gap ${gap * 1000} mm`).toBeLessThanOrEqual(tolerance);
      checked.push(`${part} -> ${support}`);
    };

    const roof = rig.stage.roof;
    const [xMin, yMin] = roof.bounds.min;
    const [xMax, yMax] = roof.bounds.max;
    const floor = boxBounds(geometry.floor.center, geometry.floor.size);
    const columnBoxes = new Map<string, Bounds3>();
    const cornerPoints = {
      NW: [xMin, yMax] as const,
      NE: [xMax, yMax] as const,
      SW: [xMin, yMin] as const,
      SE: [xMax, yMin] as const,
    };
    for (const [corner, [x, y]] of Object.entries(cornerPoints)) {
      const foot = boxBounds([x, y, geometry.foot.baseCenterZ], geometry.foot.baseSize);
      const column = boxBounds([x, y, (roof.height + geometry.column.heightAboveRoof) / 2], [
        geometry.column.width,
        geometry.column.width,
        roof.height + geometry.column.heightAboveRoof,
      ]);
      columnBoxes.set(corner, column);
      requireFaceContact(`GA_Foot_${corner}`, 'GA_Floor', foot.min[2], floor.max[2]);
      requireContact(`GA_Foot_${corner}`, 'GA_Floor', foot, floor);
      requireFaceContact(`GA_Column_${corner}`, 'GA_Floor', column.min[2], floor.max[2]);
      requireContact(`GA_Column_${corner}`, 'GA_Floor', column, floor);
    }

    const beamBoxes: Record<string, Bounds3> = {
      GA_Beam_North: boxBounds([(xMin + xMax) / 2, yMax, roof.height + 0.12], [xMax - xMin, geometry.beam.width, geometry.beam.depth]),
      GA_Beam_South: boxBounds([(xMin + xMax) / 2, yMin, roof.height + 0.12], [xMax - xMin, geometry.beam.width, geometry.beam.depth]),
      GA_Beam_East: boxBounds([xMax, (yMin + yMax) / 2, roof.height + 0.12], [geometry.beam.width, yMax - yMin, geometry.beam.depth]),
      GA_Beam_West: boxBounds([xMin, (yMin + yMax) / 2, roof.height + 0.12], [geometry.beam.width, yMax - yMin, geometry.beam.depth]),
    };
    for (const [beam, corners] of Object.entries({
      GA_Beam_North: ['NW', 'NE'],
      GA_Beam_South: ['SW', 'SE'],
      GA_Beam_East: ['NE', 'SE'],
      GA_Beam_West: ['NW', 'SW'],
    })) {
      for (const corner of corners) {
        requireFaceContact(beam, `GA_Column_${corner}`, beamBoxes[beam]!.min[2], columnBoxes.get(corner)!.max[2]);
        requireContact(beam, `GA_Column_${corner}`, beamBoxes[beam]!, columnBoxes.get(corner)!);
      }
    }

    const batches = new Map(rig.instances.batches.map(batch => [batch.name, batch]));
    const squareBatches = ['GA_Squares_A', 'GA_Squares_B'].map(name => batches.get(name)!);
    const firstSquare = squareBatches[0]!;
    const lastSquare = squareBatches[1]!;
    const squareDimensions = rig.instances.prototypes[firstSquare.prototype]!.dimensions;
    expect(Math.abs(firstSquare.layout.step[0] - squareDimensions[0]) * 1000, 'adjacent ceiling columns').toBeLessThanOrEqual(geometry.contactToleranceMm);
    expect(Math.abs(firstSquare.layout.step[1] - squareDimensions[1]) * 1000, 'adjacent ceiling rows').toBeLessThanOrEqual(geometry.contactToleranceMm);
    expect(Math.abs(firstSquare.layout.origin[2] + squareDimensions[2] / 2 - (roof.height + 0.12 - geometry.beam.depth / 2)) * 1000,
      'ceiling tile tops meet the perimeter beam bottoms').toBeLessThanOrEqual(geometry.contactToleranceMm);
    const gridMinX = firstSquare.layout.origin[0] - squareDimensions[0] / 2;
    const gridMaxX = lastSquare.layout.origin[0] + (lastSquare.layout.columns - 1) * lastSquare.layout.step[0] + squareDimensions[0] / 2;
    const gridMinY = firstSquare.layout.origin[1] - squareDimensions[1] / 2;
    const gridMaxY = firstSquare.layout.origin[1] + (firstSquare.layout.rows - 1) * firstSquare.layout.step[1] + squareDimensions[1] / 2;
    const gridBox = boxBounds(
      [(gridMinX + gridMaxX) / 2, (gridMinY + gridMaxY) / 2, firstSquare.layout.origin[2]],
      [gridMaxX - gridMinX, gridMaxY - gridMinY, squareDimensions[2]],
    );
    for (const [beam, beamBox] of Object.entries(beamBoxes)) {
      requireFaceContact('continuous ceiling grid', beam, gridBox.max[2], beamBox.min[2]);
      requireContact('continuous ceiling grid footprint', beam, gridBox, beamBox);
    }
    expect(Math.abs(gridMinX - xMin) * 1000, 'ceiling west edge bears on perimeter beam').toBeLessThanOrEqual(geometry.contactToleranceMm);
    expect(Math.abs(gridMaxX - xMax) * 1000, 'ceiling east edge bears on perimeter beam').toBeLessThanOrEqual(geometry.contactToleranceMm);
    expect(Math.abs(gridMinY - yMin) * 1000, 'ceiling south edge bears on perimeter beam').toBeLessThanOrEqual(geometry.contactToleranceMm);
    expect(Math.abs(gridMaxY - yMax) * 1000, 'ceiling north edge bears on perimeter beam').toBeLessThanOrEqual(geometry.contactToleranceMm);

    const railBatch = geometry.ceilingBeams;
    const railBoxes = Array.from({ length: railBatch.count }, (_, index) => boxBounds(
      [railBatch.origin[0], railBatch.origin[1] + index * railBatch.stepY, railBatch.origin[2]], railBatch.size,
    ));
    railBoxes.forEach((rail, index) => {
      requireFaceContact(`ceiling grid row ${index}`, 'GA_CeilingBeams', gridBox.min[2], rail.max[2]);
      requireContact(`ceiling grid row ${index}`, 'GA_CeilingBeams', gridBox, rail);
      const railY = railBatch.origin[1] + index * railBatch.stepY;
      const endSupports = [
        { beam: 'GA_Beam_West', x: xMin + railBatch.endSupportSize[0] / 2 },
        { beam: 'GA_Beam_East', x: xMax - railBatch.endSupportSize[0] / 2 },
      ];
      for (const endSupport of endSupports) {
        const connector = boxBounds([
          endSupport.x,
          railY,
          rail.max[2] + railBatch.endSupportSize[2] / 2,
        ], railBatch.endSupportSize);
        requireFaceContact(`GA_CeilingBeams row ${index} end support`, 'horizontal crossbeam', connector.min[2], rail.max[2]);
        requireContact(`GA_CeilingBeams row ${index} end support`, 'horizontal crossbeam', connector, rail);
        requireFaceContact(`GA_CeilingBeams row ${index} end support`, endSupport.beam,
          connector.max[2], beamBoxes[endSupport.beam]!.min[2]);
        requireContact(`GA_CeilingBeams row ${index} end support`, endSupport.beam, connector, beamBoxes[endSupport.beam]!);
      }
    });
    const strapBatch = batches.get('GA_Straps')!;
    const strapDimensions = rig.instances.prototypes[strapBatch.prototype]!.dimensions;
    const strapBoxes = Array.from({ length: strapBatch.count }, (_, instanceId) => {
      const row = Math.floor(instanceId / strapBatch.layout.columns);
      const column = instanceId % strapBatch.layout.columns;
      const center: Vec3 = [
        strapBatch.layout.origin[0] + column * strapBatch.layout.step[0],
        strapBatch.layout.origin[1] + row * strapBatch.layout.step[1],
        strapBatch.layout.origin[2] + row * strapBatch.layout.step[2] + column * strapBatch.layout.step[2],
      ];
      const strap = boxBounds(center, strapDimensions);
      const rail = railBoxes[row]!;
      requireFaceContact(`GA_Straps:${instanceId}`, `GA_CeilingBeams:${row}`, strap.max[2], rail.min[2]);
      requireContact(`GA_Straps:${instanceId}`, `GA_CeilingBeams:${row}`, strap, rail);
      return center;
    });
    expect(strapBoxes).toHaveLength(64);

    const rivetBatch = batches.get('GA_Rivets')!;
    const rivetOffsets = rivetBatch.layout.offsets!;
    const rivetSize = rig.instances.prototypes[rivetBatch.prototype]!.dimensions;
    for (const squareBatch of squareBatches) {
      const tileSize = rig.instances.prototypes[squareBatch.prototype]!.dimensions;
      for (let instanceId = 0; instanceId < squareBatch.count; instanceId += 1) {
        const row = Math.floor(instanceId / squareBatch.layout.columns);
        const column = instanceId % squareBatch.layout.columns;
        const tileCenter: Vec3 = [
          squareBatch.layout.origin[0] + column * squareBatch.layout.step[0],
          squareBatch.layout.origin[1] + row * squareBatch.layout.step[1],
          squareBatch.layout.origin[2] + row * squareBatch.layout.step[2] + column * squareBatch.layout.step[2],
        ];
        const tileBox = boxBounds(tileCenter, tileSize);
        for (const [offsetIndex, offset] of rivetOffsets.entries()) {
          const rivetCenter: Vec3 = [tileCenter[0] + offset[0], tileCenter[1] + offset[1], tileCenter[2] + offset[2]];
          const rivetBox = boxBounds(rivetCenter, rivetSize);
          requireFaceContact(`GA_Rivets:${squareBatch.name}:${instanceId}:${offsetIndex}`, `${squareBatch.name}:${instanceId}`,
            rivetBox.min[2], tileBox.max[2]);
          requireContact(`GA_Rivets:${squareBatch.name}:${instanceId}:${offsetIndex}`, `${squareBatch.name}:${instanceId}`,
            rivetBox, tileBox);
        }
      }
    }

    const leaf = geometry.exitLeaf;
    const chain = geometry.doorChain;
    const chainExtent = chain.majorRadius + chain.minorRadius;
    const ringExtent = leaf.ringPull.majorRadius + leaf.ringPull.minorRadius;
    for (let index = 0; index < chain.count; index += 1) {
      const axis = index % 2 === 0 ? 'Y' : 'X';
      const center: Vec3 = [
        chain.start[0] + index * chain.stepX,
        chain.start[1] - (axis === 'X' ? chain.majorRadius : 0),
        chain.start[2] - chain.sag * Math.sin(Math.PI * index / (chain.count - 1)),
      ];
      const linkSize: Vec3 = axis === 'Y'
        ? [2 * chainExtent, 2 * chain.minorRadius, 2 * chainExtent]
        : [2 * chain.minorRadius, 2 * chainExtent, 2 * chainExtent];
      const link = boxBounds(center, linkSize);
      const insetPanel = boxBounds(leaf.insetPanel.center, leaf.insetPanel.size);
      requireFaceContact(`GA_DoorChain link ${index}`, 'GA_ExitLeaf_R inset panel', link.max[1], insetPanel.min[1]);
      requireContact(`GA_DoorChain link ${index}`, 'GA_ExitLeaf_R inset panel', link, insetPanel);
      for (const axis of [0, 2] as const) {
        expect(link.min[axis], `GA_DoorChain link ${index} stays within the door leaf`).toBeGreaterThanOrEqual(insetPanel.min[axis]);
        expect(link.max[axis], `GA_DoorChain link ${index} stays within the door leaf`).toBeLessThanOrEqual(insetPanel.max[axis]);
      }
      const pull = boxBounds(leaf.ringPull.center, [2 * ringExtent, 2 * leaf.ringPull.minorRadius, 2 * ringExtent]);
      expect(boxGap(link, pull), `GA_DoorChain link ${index} clears GA_RingPull_R`).toBeGreaterThan(0.08);
    }

    const cover = geometry.cover;
    const coverPivot = rig.pivots.GA_CoverPivot!.position;
    const coverCenter: Vec3 = [
      coverPivot[0] + cover.bodyCenterLocal[0],
      coverPivot[1] + cover.bodyCenterLocal[1],
      coverPivot[2] + cover.bodyCenterLocal[2],
    ];
    const coverBox = boxBounds(coverCenter, cover.bodySize);
    const feltBox = boxBounds(cover.felt.center, cover.felt.size);
    const supportSectionBox = boxBounds(cover.supportSection.center, cover.supportSection.size);
    requireFaceContact('GA_SupportSection', 'GA_Felt', supportSectionBox.min[2], feltBox.max[2]);
    requireContact('GA_SupportSection', 'GA_Felt', supportSectionBox, feltBox);
    requireFaceContact('GA_Cover', 'GA_SupportSection', coverBox.min[2], supportSectionBox.max[2]);
    requireContact('GA_Cover', 'GA_SupportSection', coverBox, supportSectionBox);
    cover.feltPads.forEach((pad, index) => {
      const padBox = boxBounds(pad.center, pad.size);
      requireFaceContact(`GA_Felt rest pad ${index}`, 'GA_Felt', padBox.min[2], feltBox.max[2]);
      requireContact(`GA_Felt rest pad ${index}`, 'GA_Felt', padBox, feltBox);
      requireFaceContact('GA_Cover', `GA_Felt rest pad ${index}`, coverBox.min[2], padBox.max[2]);
      requireContact('GA_Cover', `GA_Felt rest pad ${index}`, coverBox, padBox);
    });

    const tableBox = boxBounds(rig.stage.table.center, rig.stage.table.size);
    const hinge = geometry.hinge;
    const hingeBase = boxBounds(hinge.baseFoot.center, hinge.baseFoot.size);
    const hingePin = boxBounds(hinge.pin.center, hinge.pin.size);
    requireFaceContact('GA_CoverHingeBase', 'GA_Table', hingeBase.min[2], tableBox.max[2]);
    requireContact('GA_CoverHingeBase', 'GA_Table', hingeBase, tableBox);
    for (const [index, support] of hinge.supports.entries()) {
      const supportBox = boxBounds(support.center, support.size);
      requireFaceContact(`GA_CoverHingeBase support ${index}`, 'GA_CoverHingeBase foot', supportBox.min[2], hingeBase.max[2]);
      requireContact(`GA_CoverHingeBase support ${index}`, 'GA_CoverHingeBase foot', supportBox, hingeBase);
      requireFaceContact('GA_CoverHingePin', `GA_CoverHingeBase support ${index}`, hingePin.min[2], supportBox.max[2]);
      requireContact('GA_CoverHingePin', `GA_CoverHingeBase support ${index}`, hingePin, supportBox);
    }
    const leafCenter: Vec3 = [
      coverPivot[0] + hinge.movingLeafCenterLocal[0],
      coverPivot[1] + hinge.movingLeafCenterLocal[1],
      coverPivot[2] + hinge.movingLeafCenterLocal[2],
    ];
    const hingeLeaf = boxBounds(leafCenter, hinge.movingLeafSize);
    requireFaceContact('GA_CoverHingeLeaf', 'GA_Cover', hingeLeaf.max[2], coverBox.min[2]);
    requireContact('GA_CoverHingeLeaf', 'GA_Cover', hingeLeaf, coverBox);
    requireContact('GA_CoverHingePin', 'GA_CoverHingeLeaf', hingePin, hingeLeaf);

    const sheetBox = boxBounds(geometry.leftSheet.center, geometry.leftSheet.size);
    const shoeBox = boxBounds(geometry.pencilShoe.center, geometry.pencilShoe.size);
    requireFaceContact('GA_PencilShoe', 'GA_LeftSheet', shoeBox.min[2], sheetBox.max[2]);
    requireContact('GA_PencilShoe', 'GA_LeftSheet', shoeBox, sheetBox);

    const stitching = geometry.stitching;
    expect(stitching.upper.segments).toBe(3);
    expect(stitching.lower.segments).toBe(5);
    expect(stitching.upper.parent).toBe('GA_SparePivot');
    expect(stitching.lower.parent).toBe('GA_RepairTagPivot');
    expect(rig.modelNodes.parentContracts[stitching.upper.node]).toBe(stitching.upper.parent);
    expect(rig.modelNodes.parentContracts[stitching.lower.node]).toBe(stitching.lower.parent);
    const tagBox = boxBounds([0, 0, 0], geometry.repair.tagSize);
    const spareBox = boxBounds([0, 0, 0], geometry.repair.spareShimSize);
    const upper = stitching.upper;
    for (let index = 0; index < upper.segments; index += 1) {
      const y = upper.start[1] + index * upper.stepY;
      const stitchBox = boxBounds([(upper.start[0] + upper.endX) / 2, y, upper.start[2]], [
        upper.endX - upper.start[0] + upper.radius * 2,
        upper.radius * 2,
        upper.radius * 2,
      ]);
      requireFaceContact(`${upper.node} segment ${index}`, upper.supportedBy, stitchBox.min[2], spareBox.max[2]);
      requireContact(`${upper.node} segment ${index}`, upper.supportedBy, stitchBox, spareBox);
    }
    const lower = stitching.lower;
    for (let index = 0; index < lower.segments; index += 1) {
      const start: Vec3 = [lower.start[0], lower.start[1] + index * lower.stepY, lower.start[2]];
      const end: Vec3 = [start[0] + lower.endOffset[0], start[1] + lower.endOffset[1], start[2] + lower.endOffset[2]];
      const stitchBox = boxBounds([(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2], [
        Math.abs(end[0] - start[0]) + lower.radius * 2,
        Math.abs(end[1] - start[1]) + lower.radius * 2,
        Math.abs(end[2] - start[2]) + lower.radius * 2,
      ]);
      requireFaceContact(`${lower.node} segment ${index}`, lower.supportedBy, stitchBox.min[2], tagBox.max[2]);
      requireContact(`${lower.node} segment ${index}`, lower.supportedBy, stitchBox, tagBox);
    }
    expect(checked.length).toBeGreaterThan(4200);
  });

  it.skipIf(!existsSync(new URL('./assets/great-atrium.glb.gz', import.meta.url))
    || !existsSync(new URL('./assets/great-atrium-runtime.glb.gz', import.meta.url)))('checks generated source and runtime GLBs after the Boss produces them', () => {
    const source = parseGlb(gunzipSync(readFileSync(new URL('./assets/great-atrium.glb.gz', import.meta.url))));
    const runtime = parseGlb(gunzipSync(readFileSync(new URL('./assets/great-atrium-runtime.glb.gz', import.meta.url))));
    const expectedNodes = new Set([
      ...rig.modelNodes.required,
      ...rig.modelNodes.auxiliary,
      ...Object.values(rig.instances.prototypes).map(prototype => prototype.node),
      ...Object.keys(rig.anchors),
      ...Object.keys(rig.derivedAnchors),
    ]);
    for (const document of [source, runtime]) {
      const nodes = document.nodes ?? [];
      const names = nodes.map(node => node.name).filter((name): name is string => Boolean(name));
      expect(new Set(names).size).toBe(names.length);
      expect(names).toEqual(expect.arrayContaining([...expectedNodes]));
      expect(document.buffers?.every(buffer => buffer.uri === undefined)).toBe(true);
      // The model carries no image: the two baked atlases are files beside it.
      expect(document.images ?? []).toHaveLength(0);
      // Every baked face keeps its place in its atlas as a named attribute, which survives pruning.
      const baked = (document.meshes ?? []).flatMap(mesh => mesh.primitives ?? [])
        .filter(primitive => /^GA Atlas (Fittings|Hall)$/.test(document.materials?.[primitive.material ?? -1]?.name ?? ''));
      expect(baked.length).toBeGreaterThan(40);
      for (const primitive of baked) expect(primitive.attributes).toHaveProperty('_ATLAS');
      assertPositiveNodeTransforms(document);
      const parentByName = new Map<string, string>();
      for (const parent of nodes) for (const childIndex of parent.children ?? []) {
        const childName = nodes[childIndex]?.name;
        if (parent.name && childName) parentByName.set(childName, parent.name);
      }
      const hasAncestor = (nodeName: string, ancestorName: string): boolean => {
        let current = parentByName.get(nodeName);
        while (current) {
          if (current === ancestorName) return true;
          current = parentByName.get(current);
        }
        return false;
      };
      for (const anchorName of [...Object.keys(rig.anchors), ...Object.keys(rig.derivedAnchors)]) {
        expect(hasAncestor(anchorName, 'GA_Root'), anchorName).toBe(true);
      }
      for (const [nodeName, pivotName] of [
        ['GA_ExitLeaf_L', 'GA_ExitDoor'], ['GA_ExitLeaf_R', 'GA_ExitDoor'],
        ['GA_Cover', 'GA_CoverPivot'], ['GA_Catch', 'GA_CoverPivot'], ['GA_CoverHingeLeaf', 'GA_CoverPivot'],
        ['GA_BracketSheet', 'GA_BracketPivot'], ['GA_Arm', 'GA_ArmPivot'],
        ['GA_LeatherFold', 'GA_ArmPivot'], ['GA_RepairTag', 'GA_RepairTagPivot'],
        ['GA_SpareShim', 'GA_SparePivot'], ['GA_DoorChain', 'GA_ExitLeaf_R'],
        ['GA_BlueStitch', 'GA_SparePivot'], ['GA_BlueStitchTag', 'GA_RepairTagPivot'],
      ]) expect(hasAncestor(nodeName!, pivotName!), `${nodeName} under ${pivotName}`).toBe(true);
      const trianglesForMesh = (meshIndex: number): number => (document.meshes?.[meshIndex]?.primitives ?? []).reduce((sum, primitive) => {
        if (primitive.mode !== undefined && primitive.mode !== 4) return sum;
        const accessor = primitive.indices ?? primitive.attributes?.POSITION;
        const count = accessor === undefined ? 0 : document.accessors?.[accessor]?.count ?? 0;
        return sum + count / 3;
      }, 0);
      const prototypeCounts = new Map(Object.values(rig.instances.prototypes).map(prototype => [prototype.node, prototype.totalCount]));
      const countedPrototypeMeshes = new Set<string>();
      let triangleCount = 0;
      let meshDrawCount = 0;
      for (const node of nodes) {
        if (node.mesh === undefined) continue;
        if (!prototypeCounts.has(node.name ?? '')) meshDrawCount += 1;
        const prototypeCount = node.name ? prototypeCounts.get(node.name) : undefined;
        if (prototypeCount !== undefined) {
          if (countedPrototypeMeshes.has(node.name!)) continue;
          countedPrototypeMeshes.add(node.name!);
          triangleCount += trianglesForMesh(node.mesh) * prototypeCount;
        } else {
          triangleCount += trianglesForMesh(node.mesh);
        }
      }
      expect(triangleCount).toBeLessThanOrEqual(rig.budget.maxTriangles);
      expect(meshDrawCount + rig.instances.batches.length).toBeLessThanOrEqual(rig.budget.maxCalls);
      for (const [batch, count] of [['GA_Squares_A', 1024], ['GA_Squares_B', 1024], ['GA_Straps', 64], ['GA_Rivets', 4096]] as const) {
        const node = nodes.find(item => item.name === batch);
        expect(node?.extras).toMatchObject({ instanceBatch: batch, instanceCount: count, bake: 'dynamic' });
      }
      expect(nodes.find(node => node.name === 'GA_Root')?.extras).toMatchObject({
        roomSpace: 'great-atrium', farBayColour: '#100c08', runtimeConversion: '[x, z, -y]',
      });
      expect(nodes.find(node => node.name === 'A_SquareAboveTable')?.extras).toMatchObject({
        anchor: true, batch: 'GA_Squares_B', instanceId: 512,
      });
    }
    expect(runtime.extensionsRequired).toContain('KHR_draco_mesh_compression');
  });

  it('builds the stage set: walls, the screen and its sign, the lamp, and dressing where the cameras look', () => {
    const names = new Set((runtimeModel.nodes ?? []).map(node => node.name));
    for (const name of ['GA_Shell', 'GA_Windows', 'GA_ScreenWall', 'GA_ExitSign', 'GA_TableLamp', 'GA_ArmLamp', 'GA_RepairLamp', 'GA_BenchSconce', 'GA_PlanChest',
      'GA_FramedElevation', 'GA_DrawingHorse', 'GA_Foreground', 'GA_DeskDressing', 'GA_Planter', 'GA_Foliage']) {
      expect(names.has(name), `${name} in the runtime model`).toBe(true);
      expect(rig.modelNodes.auxiliary, `${name} recorded in the rig`).toContain(name);
    }
    // The back wall closes the view behind the bay: the shell reaches the floor and the soffit's height.
    const shell = nodeBounds('GA_Shell');
    expect(shell.min[1]).toBeLessThanOrEqual(0.001);
    expect(shell.max[1]).toBeGreaterThan(rig.stage.roof.height);
    expect(-shell.min[2], 'back wall behind the north columns').toBeGreaterThan(rig.stage.roof.bounds.max[1] + 1);
    // The lamp hangs over the table from the roof rails.
    const lamp = nodeBounds('GA_TableLamp');
    expect(lamp.max[1]).toBeGreaterThan(rig.stage.roof.height - 0.2);
    expect(lamp.min[1]).toBeGreaterThan(rig.stage.table.center[2] + 1.5);
  });

  it('letters the plate, the sheet, the holder and the way out with the room copy, as authored in the generator', () => {
    const generator = readFileSync(new URL('../../../../../scripts/blender/rooms/great-atrium/build.py', import.meta.url), 'utf8');
    const constant = (name: string) => new RegExp(`^${name} = '([^']*)'$`, 'm').exec(generator)?.[1];
    expect(constant('PLATE_TITLE')).toBe(COPY.plate.title);
    expect(constant('EXIT_MARGIN')).toBe(COPY.exit.margin);
    expect(constant('DEST_EXCHANGE')).toBe(COPY.verb['dest-exchange']);
    expect(constant('DEST_TOMORROW')).toBe(COPY.verb['dest-tomorrow']);
    expect(constant('DEST_OFFICE')).toBe(COPY.verb['dest-office-return']);
    expect(constant('DEST_TOMORROW')).toBe(COPY.source['tomorrow-holder']);
    // Lettering is raised mesh in the ink material; a node that carries it has more than a slab's triangles.
    const inkTriangles = (name: string) => {
      const node = (runtimeModel.nodes ?? []).find(entry => entry.name === name);
      const primitives = runtimeModel.meshes?.[node?.mesh ?? -1]?.primitives ?? [];
      return primitives.filter(primitive => runtimeModel.materials?.[primitive.material ?? -1]?.name === 'GA Ink').length;
    };
    for (const name of ['GA_Plate', 'GA_LeftSheet', 'GA_TomorrowHolder', 'GA_ExitSign']) {
      expect(inkTriangles(name), `${name} carries lettering`).toBe(1);
    }
    // No node is mirrored, so no lettering can read backwards.
    assertPositiveNodeTransforms(runtimeModel);
  });

  it('keeps the palm clear of the bench note in both bench frames', () => {
    // Nothing of the plant stands between either bench camera and any corner of the note.
    const foliage = nodeBounds('GA_Foliage');
    const planter = nodeBounds('GA_Planter');
    const page = nodeBounds('GA_BenchPage');
    for (const [mode, camera] of [['desktop', rig.cameras.bench!.desktop], ['phone', rig.cameras.bench!.phone]] as const) {
      for (const corner of [...boundsCorners(page), boundsCentre(page)]) {
        expect(segmentCrossesBox(camera.position, corner, foliage), `${mode} foliage over the bench note`).toBe(false);
        expect(segmentCrossesBox(camera.position, corner, planter), `${mode} planter over the bench note`).toBe(false);
      }
    }
  });

  it('shows a brass pin on the arm and two buckle holes under the leather', () => {
    const materialsOf = (name: string) => {
      const node = (runtimeModel.nodes ?? []).find(entry => entry.name === name);
      return (runtimeModel.meshes?.[node?.mesh ?? -1]?.primitives ?? []).map(primitive => runtimeModel.materials?.[primitive.material ?? -1]?.name);
    };
    // The iron arm and its brass pin are baked into the fittings atlas; the holes stay drawn in ink.
    expect(materialsOf('GA_Arm'), 'the arm and its pin wear the fittings atlas').toContain('GA Atlas Fittings');
    expect(materialsOf('GA_Arm'), 'the holes are drawn in ink on the strap').toContain('GA Ink');
    // The pin's axis is the arm's own: the rig pivot lies inside the arm, not below the ledge.
    const arm = nodeBounds('GA_ArmPivot');
    const pin = toModel(rig.pivots.GA_ArmPivot!.position);
    expect(pin[1]).toBeGreaterThan(arm.min[1]);
    expect(pin[1]).toBeLessThan(arm.max[1]);
    // The holes lie under the folded leather until it is rubbed back.
    const holes = toModel(rig.anchors.A_BuckleHoles!.position);
    const leather = nodeBounds('GA_LeatherFold');
    expect(holes[0]).toBeGreaterThan(leather.min[0]);
    expect(holes[0]).toBeLessThan(leather.max[0]);
    expect(holes[2]).toBeGreaterThan(leather.min[2]);
    expect(holes[2]).toBeLessThan(leather.max[2]);
  });
});
