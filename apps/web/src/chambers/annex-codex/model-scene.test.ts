// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Worker as ThreadWorker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Box3, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, Raycaster, SphereGeometry, Vector3 } from 'three';
import { applyAnchoredFittingPose, applyModelFittingPoses, createRoomDracoLoader, fittingDrawingState, hitBindingForRay, parseRoomModel, prepareRoomModel, proceduralMarksForModel, ROOM_MODEL_PLACEMENT } from './scene-model.ts';
import { initialState, restore, step, view as runtimeView } from './model.ts';
import { sceneFor } from './scene.ts';

interface TestWorker {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: unknown, transfer?: readonly ArrayBuffer[]): void;
  terminate(): void;
}

const workerSources = new Map<string, Promise<string>>();
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const priorWorker = (globalThis as typeof globalThis & { Worker?: unknown }).Worker;
const priorSelf = (globalThis as typeof globalThis & { self?: unknown }).self;
let workerSequence = 0;
let modelScene: Group;

function installWorkerShim(): void {
  Object.defineProperty(globalThis, 'self', { configurable: true, value: globalThis });
  URL.createObjectURL = ((blob: Blob) => {
    const url = `node-draco-worker-${++workerSequence}`;
    workerSources.set(url, blob.text());
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = ((url: string) => { workerSources.delete(url); }) as typeof URL.revokeObjectURL;

  class NodeWorkerShim implements TestWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;
    private readonly ready: Promise<ThreadWorker>;

    constructor(url: string) {
      const source = workerSources.get(url);
      if (!source) throw new Error('The Draco worker source was not registered.');
      this.ready = source.then((workerSource) => {
        const bootstrap = [
          "const { parentPort } = require('node:worker_threads');",
          'globalThis.self = globalThis;',
          'globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer ?? []);',
          "parentPort.on('message', data => { if (typeof globalThis.onmessage === 'function') globalThis.onmessage({ data }); });",
          workerSource,
        ].join('\n');
        const worker = new ThreadWorker(bootstrap, { eval: true });
        worker.on('message', (data) => this.onmessage?.({ data } as MessageEvent));
        worker.on('error', (error) => this.onerror?.({ error, message: error.message } as ErrorEvent));
        return worker;
      });
    }

    postMessage(message: unknown, transfer?: readonly ArrayBuffer[]): void {
      void this.ready.then((worker) => worker.postMessage(message, transfer as ArrayBuffer[] | undefined));
    }

    terminate(): void {
      void this.ready.then((worker) => { void worker.terminate(); });
    }
  }

  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: NodeWorkerShim });
}

function stripTextureReferences(glb: Buffer): ArrayBuffer {
  const header = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = header.getUint32(12, true);
  if (header.getUint32(16, true) !== 0x4e4f534a) throw new Error('The room model has no leading glTF JSON chunk.');
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8').trim()) as {
    materials?: Record<string, unknown>[];
    images?: unknown[];
    textures?: unknown[];
    samplers?: unknown[];
  };
  for (const material of json.materials ?? []) {
    delete material['normalTexture'];
    delete material['occlusionTexture'];
    delete material['emissiveTexture'];
    const pbr = material['pbrMetallicRoughness'];
    if (typeof pbr === 'object' && pbr !== null) {
      delete (pbr as Record<string, unknown>)['baseColorTexture'];
      delete (pbr as Record<string, unknown>)['metallicRoughnessTexture'];
    }
    delete material['extensions'];
  }
  delete json.images;
  delete json.textures;
  delete json.samplers;

  const encodedJson = Buffer.from(JSON.stringify(json), 'utf8');
  const paddedJsonLength = Math.ceil(encodedJson.byteLength / 4) * 4;
  const binaryHeaderOffset = 20 + jsonLength;
  const binaryLength = header.getUint32(binaryHeaderOffset, true);
  const binaryType = header.getUint32(binaryHeaderOffset + 4, true);
  const binary = glb.subarray(binaryHeaderOffset + 8, binaryHeaderOffset + 8 + binaryLength);
  const totalLength = 12 + 8 + paddedJsonLength + 8 + binary.byteLength;
  const output = Buffer.alloc(totalLength);
  output.writeUInt32LE(0x46546c67, 0);
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(totalLength, 8);
  output.writeUInt32LE(paddedJsonLength, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  encodedJson.copy(output, 20);
  output.fill(0x20, 20 + encodedJson.byteLength, 20 + paddedJsonLength);
  const outputBinaryHeaderOffset = 20 + paddedJsonLength;
  output.writeUInt32LE(binary.byteLength, outputBinaryHeaderOffset);
  output.writeUInt32LE(binaryType, outputBinaryHeaderOffset + 4);
  binary.copy(output, outputBinaryHeaderOffset + 8);
  const buffer = new ArrayBuffer(output.byteLength);
  new Uint8Array(buffer).set(output);
  return buffer;
}

function runtimeModel(includeProxies = false): { readonly scene: Group; readonly modelRoot: Group } {
  const modelRoot = modelScene.clone(true) as Group;
  const scene = new Group();
  const modelFrame = new Group();
  modelFrame.name = 'annex-codex-room-model';
  modelFrame.position.fromArray(ROOM_MODEL_PLACEMENT.position);
  modelFrame.rotation.set(...ROOM_MODEL_PLACEMENT.rotation);
  modelFrame.scale.fromArray(ROOM_MODEL_PLACEMENT.scale);
  modelFrame.add(modelRoot);
  scene.add(modelFrame);

  if (includeProxies) {
    const pose = sceneFor(initialState(), true);
    for (const fittingId of ['tin-a', 'blue-bowl']) {
      const fitting = pose.fittings.find((item) => item.id === fittingId);
      if (!fitting) throw new Error(`The scene is missing its ${fittingId} fitting`);
      const proxy = new Group();
      proxy.name = fitting.id;
      proxy.position.fromArray(fitting.position);
      proxy.rotation.set(fitting.rotation[0], fitting.rotation[1], fitting.rotation[2]);
      proxy.scale.fromArray(fitting.scale);
      const geometry = fittingId === 'tin-a'
        ? new CylinderGeometry(0.45, 0.45, 1, 16)
        : new SphereGeometry(0.5, 16, 12);
      const material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });
      proxy.add(new Mesh(geometry, material));
      scene.add(proxy);
    }
  }

  scene.updateMatrixWorld(true);
  return { scene, modelRoot };
}

function uniqueModelNodeNames(map: Readonly<Record<string, string>>): string[] {
  return [...new Set(Object.values(map))];
}

function objectNamed(root: Object3D, nodeName: string): Object3D | undefined {
  const named = root.getObjectByName(nodeName);
  if (named) return named;
  let sourceNamed: Object3D | undefined;
  root.traverse((node) => {
    if (!sourceNamed && node.userData['name'] === nodeName) sourceNamed = node;
  });
  return sourceNamed;
}

function worldBox(node: Object3D): Box3 {
  return new Box3().setFromObject(node);
}

function projectedBounds(box: Box3, position: Vector3, target: Vector3): { minX: number; maxX: number; minY: number; maxY: number } {
  const camera = new PerspectiveCamera(48, 16 / 9, 0.01, 100);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const projected = [
    new Vector3(box.min.x, box.min.y, box.min.z),
    new Vector3(box.min.x, box.min.y, box.max.z),
    new Vector3(box.min.x, box.max.y, box.min.z),
    new Vector3(box.min.x, box.max.y, box.max.z),
    new Vector3(box.max.x, box.min.y, box.min.z),
    new Vector3(box.max.x, box.min.y, box.max.z),
    new Vector3(box.max.x, box.max.y, box.min.z),
    new Vector3(box.max.x, box.max.y, box.max.z),
  ].map((point) => point.project(camera));
  return {
    minX: Math.min(...projected.map((point) => point.x)),
    maxX: Math.max(...projected.map((point) => point.x)),
    minY: Math.min(...projected.map((point) => point.y)),
    maxY: Math.max(...projected.map((point) => point.y)),
  };
}

function boxComponents(box: Box3): number[] {
  return [...box.min.toArray(), ...box.max.toArray()];
}

function maxDifference(left: readonly number[], right: readonly number[]): number {
  return Math.max(...left.map((value, index) => Math.abs(value - right[index]!)));
}

function boxDifference(left: Box3, right: Box3): number {
  if (left.isEmpty() || right.isEmpty()) return left.isEmpty() && right.isEmpty() ? 0 : Number.POSITIVE_INFINITY;
  return maxDifference(boxComponents(left), boxComponents(right));
}

function boxGap(left: Box3, right: Box3): number {
  const x = Math.max(0, left.min.x - right.max.x, right.min.x - left.max.x);
  const y = Math.max(0, left.min.y - right.max.y, right.min.y - left.max.y);
  const z = Math.max(0, left.min.z - right.max.z, right.min.z - left.max.z);
  return Math.hypot(x, y, z);
}

function isInSubtree(object: Object3D, root: Object3D): boolean {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (current === root) return true;
  }
  return false;
}

function visibleThroughAncestors(object: Object3D): boolean {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

function visibleWaxLineNames(root: Object3D): string[] {
  const visible: string[] = [];
  root.traverse((node) => {
    if (node.name.startsWith('WaxLine_') && visibleThroughAncestors(node)) visible.push(node.name);
  });
  return visible.sort();
}

function worldPosition(node: Object3D): Vector3 {
  return new Vector3().setFromMatrixPosition(node.matrixWorld);
}

function drawerFrontNormal(modelRoot: Object3D): Vector3 {
  const front = objectNamed(modelRoot, 'Service_drawer_oxblood_front')
    ?? objectNamed(modelRoot, 'Service drawer oxblood front');
  const pull = objectNamed(modelRoot, 'Service_drawer_brass_pull')
    ?? objectNamed(modelRoot, 'Service drawer brass pull');
  let frontMesh: Mesh | undefined;
  front?.traverse((node) => { if (!frontMesh && node instanceof Mesh) frontMesh = node; });
  if (!front || !pull || !frontMesh) throw new Error('The runtime model is missing the drawer front or its pull');
  frontMesh.geometry.computeBoundingBox();
  const size = frontMesh.geometry.boundingBox?.getSize(new Vector3());
  if (!size) throw new Error('The runtime model drawer front has no bounds');
  const elements = frontMesh.matrixWorld.elements;
  const axes = [
    new Vector3(elements[0], elements[1], elements[2]),
    new Vector3(elements[4], elements[5], elements[6]),
    new Vector3(elements[8], elements[9], elements[10]),
  ];
  const dimensions = [size.x * axes[0]!.length(), size.y * axes[1]!.length(), size.z * axes[2]!.length()];
  const thinAxis = dimensions.indexOf(Math.min(...dimensions));
  const normal = axes[thinAxis]!.normalize();
  const outward = worldBox(pull).getCenter(new Vector3()).sub(worldBox(front).getCenter(new Vector3()));
  if (normal.dot(outward) < 0) normal.negate();
  return normal;
}

function drawerAimPoint(modelRoot: Object3D): Vector3 {
  const front = objectNamed(modelRoot, 'Service_drawer_oxblood_front')
    ?? objectNamed(modelRoot, 'Service drawer oxblood front');
  const pull = objectNamed(modelRoot, 'Service_drawer_brass_pull')
    ?? objectNamed(modelRoot, 'Service drawer brass pull');
  if (!front || !pull) throw new Error('The runtime model is missing the drawer front or its pull');
  const frontBounds = worldBox(front);
  const target = frontBounds.getCenter(new Vector3());
  target.y = frontBounds.min.y + 0.025;
  target.z = worldBox(pull).getCenter(new Vector3()).z;
  return target;
}

function matrixSnapshots(root: Object3D): Map<Object3D, number[]> {
  root.updateMatrixWorld(true);
  const snapshots = new Map<Object3D, number[]>();
  root.traverse((object) => snapshots.set(object, [...object.matrixWorld.elements]));
  return snapshots;
}

function rayThroughNodeCenter(modelRoot: Group, nodeName: string, cameraPosition: readonly [number, number, number]): Raycaster {
  const node = modelRoot.getObjectByName(nodeName);
  if (!node) throw new Error(`The runtime model is missing ${nodeName}`);
  const center = worldBox(node).getCenter(new Vector3());
  const camera = new Vector3(...cameraPosition);
  return new Raycaster(camera, center.sub(camera).normalize(), 0, 50);
}

beforeAll(async () => {
  installWorkerShim();
  const packed = readFileSync(new URL('./assets/outline-room-runtime.glb.gz', import.meta.url));
  const buffer = stripTextureReferences(gunzipSync(packed));
  const draco = createRoomDracoLoader();
  draco.setWorkerLimit(1);
  try {
    modelScene = (await parseRoomModel(buffer, draco)).scene;
  } finally {
    draco.dispose();
  }
});

afterAll(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  if (priorWorker === undefined) Reflect.deleteProperty(globalThis, 'Worker');
  else Object.defineProperty(globalThis, 'Worker', { configurable: true, value: priorWorker });
  if (priorSelf === undefined) Reflect.deleteProperty(globalThis, 'self');
  else Object.defineProperty(globalThis, 'self', { configurable: true, value: priorSelf });
});

describe('loaded room model', () => {
  it('keeps every baked wax line hidden on arrival before any tracing', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(initialState(), true);
    prepareRoomModel(modelRoot, pose, pose.fittings);

    const waxLineNames: string[] = [];
    modelRoot.traverse((node) => {
      if (node.name.startsWith('WaxLine_')) waxLineNames.push(node.name);
    });
    expect(waxLineNames).toEqual(expect.arrayContaining([
      'WaxLine_TinA', 'WaxLine_Wingnut', 'WaxLine_TinB', 'WaxLine_Service',
    ]));
    expect(visibleWaxLineNames(modelRoot)).toEqual([]);
  });

  it('shows only the Tin A baked wax line after tracing Tin A', () => {
    const { modelRoot } = runtimeModel();
    const traced = step(initialState(), { type: 'activate', objectId: 'tin-a', controlId: 'trace-tin-a' }).state;
    const pose = sceneFor(traced, true);
    prepareRoomModel(modelRoot, pose, pose.fittings);

    expect(visibleWaxLineNames(modelRoot)).toEqual(['WaxLine_TinA']);
  });

  it('uses one drawing for a traced model wax line and keeps the procedural fallback', () => {
    const traced = step(initialState(), { type: 'activate', objectId: 'tin-a', controlId: 'trace-tin-a' }).state;
    const pose = sceneFor(traced, true);
    const modelNodeByMark = pose.modelNodeByMark ?? {};

    expect(pose.marks.map((mark) => mark.id)).toEqual(['outline-a']);
    expect(proceduralMarksForModel(pose.marks, true, modelNodeByMark)).toEqual([]);
    expect(proceduralMarksForModel(pose.marks, false, modelNodeByMark)).toEqual(pose.marks);
  });

  it('keeps every loaded and posed model mesh in a positive-determinant frame', () => {
    const { modelRoot } = runtimeModel();
    const restPose = sceneFor(initialState(), true);
    const bindPose = prepareRoomModel(modelRoot, restPose, restPose.fittings);
    const expectPositiveDeterminants = (phase: string) => {
      modelRoot.updateMatrixWorld(true);
      const negative: string[] = [];
      modelRoot.traverse((node) => {
        if (node instanceof Mesh && node.matrixWorld.determinant() <= 0) {
          negative.push(`${node.name || node.type}: ${node.matrixWorld.determinant()}`);
        }
      });
      expect(negative, `${phase} mesh determinants`).toEqual([]);
    };
    expectPositiveDeterminants('loaded');

    const posedPose = sceneFor({
      ...initialState(),
      panesTogether: true,
      lids: 'open',
      drawer: 'open',
      shoe: 'socket',
      boat: 'turned',
      mast: 'raised',
      cloth: 'lifted',
    }, true);
    applyModelFittingPoses(
      modelRoot,
      posedPose.fittings,
      posedPose.modelNodeByFitting ?? {},
      posedPose.modelPoseFittingIds ?? [],
      restPose.fittings,
      bindPose,
    );
    expectPositiveDeterminants('posed');
  });

  it('faces the service drawer front within 30 degrees', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor({ ...initialState(), station: 'service-drawer' }, true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);
    const normal = drawerFrontNormal(modelRoot);
    const cameraFromTarget = new Vector3(...pose.camera.position).sub(new Vector3(...pose.camera.target)).normalize();
    const facingAngle = Math.acos(Math.max(-1, Math.min(1, cameraFromTarget.dot(normal)))) * 180 / Math.PI;
    expect(facingAngle, JSON.stringify({ camera: pose.camera, drawerFrontNormal: normal.toArray(), facingAngle })).toBeLessThanOrEqual(30);
  });

  it('projects TIN A left of TIN B from the arrival camera', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(initialState(), true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);
    const tinA = objectNamed(modelRoot, 'TIN A enamel body');
    const tinB = objectNamed(modelRoot, 'TIN B enamel body');
    if (!tinA || !tinB) throw new Error('The runtime model is missing a tin body');
    const cameraPosition = new Vector3(...pose.camera.position);
    const cameraTarget = new Vector3(...pose.camera.target);
    const projectedA = projectedBounds(worldBox(tinA), cameraPosition, cameraTarget);
    const projectedB = projectedBounds(worldBox(tinB), cameraPosition, cameraTarget);
    const centerA = (projectedA.minX + projectedA.maxX) / 2;
    const centerB = (projectedB.minX + projectedB.maxX) / 2;
    expect(centerA, JSON.stringify({ camera: pose.camera, centerA, centerB })).toBeLessThan(centerB);
  });

  it('projects the pane mapped to Tin A on the visitor left', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(initialState(), true);
    const paneLeftName = pose.modelNodeByFitting?.['pane-left'];
    const paneRightName = pose.modelNodeByFitting?.['pane-right'];
    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);
    const paneLeft = paneLeftName ? objectNamed(modelRoot, paneLeftName) : undefined;
    const paneRight = paneRightName ? objectNamed(modelRoot, paneRightName) : undefined;
    if (!paneLeft || !paneRight) throw new Error('The runtime model is missing a mapped pane');
    const cameraPosition = new Vector3(...pose.camera.position);
    const cameraTarget = new Vector3(...pose.camera.target);
    const projectedLeft = projectedBounds(worldBox(paneLeft), cameraPosition, cameraTarget);
    const projectedRight = projectedBounds(worldBox(paneRight), cameraPosition, cameraTarget);
    const centerLeft = (projectedLeft.minX + projectedLeft.maxX) / 2;
    const centerRight = (projectedRight.minX + projectedRight.maxX) / 2;
    expect(paneLeftName).toBe('Left ground-glass leaf');
    expect(centerLeft, JSON.stringify({ camera: pose.camera, paneLeftName, centerLeft })).toBeLessThan(0);
    expect(centerLeft, JSON.stringify({ camera: pose.camera, centerLeft, centerRight })).toBeLessThan(centerRight);
  });

  it.each([
    {
      frame: 'specimen-hood',
      state: () => ({ ...initialState(), station: 'specimen-hood' as const }),
      nodes: ['ComparisonHood', 'TIN A enamel body', 'TIN B enamel body'],
      aimNode: null,
      minimumDownwardAngle: 20,
      maximumDownwardAngle: 35,
    },
    {
      frame: 'service-drawer',
      state: () => ({ ...initialState(), station: 'service-drawer' as const }),
      nodes: ['ServiceDrawer'],
      aimNode: 'Service_drawer_oxblood_front',
      minimumDownwardAngle: 10,
      maximumDownwardAngle: 25,
    },
  ])('$frame camera frames its primary bind box with the required downward angle', ({ frame, state, nodes, aimNode, minimumDownwardAngle, maximumDownwardAngle }) => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(state(), true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);
    const bounds = nodes.reduce((result, name) => {
      const node = objectNamed(modelRoot, name);
      if (!node) throw new Error(`The runtime model is missing camera target ${name}`);
      return result.union(worldBox(node));
    }, new Box3());
    const aim = aimNode ? objectNamed(modelRoot, aimNode) : undefined;
    if (aimNode && !aim) throw new Error(`The runtime model is missing camera aim node ${aimNode}`);
    const target = aim
      ? frame === 'service-drawer' ? drawerAimPoint(modelRoot) : worldBox(aim).getCenter(new Vector3())
      : bounds.getCenter(new Vector3());
    const position = new Vector3(...pose.camera.position);
    const actualTarget = new Vector3(...pose.camera.target);
    const projected = projectedBounds(bounds, position, actualTarget);
    const downwardAngle = Math.atan2(position.y - actualTarget.y, Math.hypot(position.x - actualTarget.x, position.z - actualTarget.z)) * 180 / Math.PI;
    const diagnostic = `${frame}: ${JSON.stringify({
      camera: pose.camera,
      targetCenter: target.toArray(),
      bindBox: { min: bounds.min.toArray(), max: bounds.max.toArray() },
      projected,
      downwardAngle,
    })}`;

    expect(actualTarget.distanceTo(target), diagnostic).toBeLessThanOrEqual(0.01);
    expect(projected.minX, diagnostic).toBeGreaterThanOrEqual(-0.9);
    expect(projected.maxX, diagnostic).toBeLessThanOrEqual(0.9);
    expect(projected.minY, diagnostic).toBeGreaterThanOrEqual(-0.9);
    expect(projected.maxY, diagnostic).toBeLessThanOrEqual(0.9);
    expect(projected.maxY - projected.minY, diagnostic).toBeGreaterThanOrEqual(0.8);
    expect(downwardAngle, diagnostic).toBeGreaterThanOrEqual(minimumDownwardAngle);
    expect(downwardAngle, diagnostic).toBeLessThanOrEqual(maximumDownwardAngle);
  });

  const frameCases = [
    {
      name: 'pantograph',
      state: () => initialState(),
      targets: ['Static_Blackened_cast_iron_·_warm_rubbed_edges', 'TIN A enamel body', 'TIN B enamel body'],
    },
    {
      name: 'specimen-hood',
      state: () => ({ ...initialState(), station: 'specimen-hood' as const }),
      targets: ['ComparisonHood'],
    },
    {
      name: 'service-drawer',
      state: () => ({ ...initialState(), station: 'service-drawer' as const }),
      targets: ['ServiceDrawer'],
    },
    {
      name: 'boat-close',
      state: () => ({ ...initialState(), frame: 'boat-close' as const, lids: 'open' as const }),
      targets: ['WoodenBoat'],
    },
    {
      name: 'shoe-close',
      state: () => ({ ...initialState(), frame: 'shoe-close' as const, drawer: 'open' as const }),
      targets: ['GuideShoe'],
    },
    {
      name: 'plate-close-ratio',
      state: () => ({ ...initialState(), frame: 'plate-close' as const, selectedObject: 'ratio-plate' as const }),
      targets: ['Static_Blackened_cast_iron_·_warm_rubbed_edges', 'TIN A enamel body', 'TIN B enamel body'],
    },
    {
      name: 'plate-close-portrait',
      state: () => ({ ...initialState(), frame: 'plate-close' as const, selectedObject: 'portrait-plate' as const }),
      targets: ['Static_Blackened_cast_iron_·_warm_rubbed_edges', 'TIN A enamel body', 'TIN B enamel body'],
    },
    {
      name: 'plate-close-hood',
      state: () => ({ ...initialState(), frame: 'plate-close' as const, selectedObject: 'hood-plate' as const }),
      targets: ['ComparisonHood'],
    },
    {
      name: 'plate-close-inner-rail',
      state: () => ({ ...initialState(), frame: 'plate-close' as const, selectedObject: 'inner-rail' as const, lids: 'open' as const }),
      targets: ['ComparisonHood'],
    },
    {
      name: 'plate-close-maker',
      state: () => ({ ...initialState(), frame: 'plate-close' as const, selectedObject: 'maker-plate' as const }),
      targets: ['Static_Blackened_cast_iron_·_warm_rubbed_edges', 'TIN A enamel body', 'TIN B enamel body'],
    },
  ] as const;

  it.each(frameCases)('$name camera is inside the shell and targets its bind-pose nodes', ({ state, targets }) => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(state(), true);
    const targetBounds = targets.reduce((bounds, name) => {
      const node = objectNamed(modelRoot, name);
      if (!node) throw new Error(`The runtime model is missing camera target ${name}`);
      return bounds.union(worldBox(node));
    }, new Box3());
    const expectedTarget = pose.camera.frame === 'service-drawer'
      ? drawerAimPoint(modelRoot)
      : targetBounds.getCenter(new Vector3());
    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);

    const shell = worldBox(objectNamed(modelRoot, 'StageShell_Lime_plaster_·_#C6C0B0')!);
    const [x, y, z] = pose.camera.position;
    expect(x, `${pose.camera.frame} camera x`).toBeGreaterThanOrEqual(shell.min.x + 0.3);
    expect(x, `${pose.camera.frame} camera x`).toBeLessThanOrEqual(shell.max.x - 0.3);
    expect(y, `${pose.camera.frame} camera y`).toBeGreaterThanOrEqual(shell.min.y + 0.3);
    expect(y, `${pose.camera.frame} camera y`).toBeLessThanOrEqual(shell.max.y - 0.3);
    expect(z, `${pose.camera.frame} camera z`).toBeGreaterThanOrEqual(shell.min.z + 0.3);
    expect(z, `${pose.camera.frame} camera z`).toBeLessThanOrEqual(shell.max.z - 0.3);
    expect(maxDifference(pose.camera.target, expectedTarget.toArray()), `${pose.camera.frame} bind-pose target`).toBeLessThanOrEqual(0.01);

    const origin = new Vector3(...pose.camera.position);
    const direction = expectedTarget.clone().sub(origin).normalize();
    const raycaster = new Raycaster(origin, direction, 0, origin.distanceTo(expectedTarget) + 0.05);
    const meshes: Mesh[] = [];
    modelRoot.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      for (let current: Object3D | null = node; current && current !== modelRoot.parent; current = current.parent) {
        if (!current.visible) return;
      }
      meshes.push(node);
    });
    const firstHit = raycaster.intersectObjects(meshes, false)[0];
    const hitIsTarget = (object: Object3D | undefined) => object !== undefined
      && targets.some((targetName) => isInSubtree(object, modelRoot.getObjectByName(targetName)!));
    expect(firstHit, `${pose.camera.frame} ray to its target`).toBeDefined();
    const hitPath: string[] = [];
    for (let current: Object3D | null = firstHit?.object ?? null; current && current !== modelRoot.parent; current = current.parent) hitPath.push(current.name);
    expect(hitIsTarget(firstHit?.object), `${pose.camera.frame} first ray hit ${hitPath.join(' > ')} at ${firstHit?.point.toArray().join(',')}; camera ${pose.camera.position}; target ${pose.camera.target}`).toBe(true);
  });

  const proxyAnchors = {
    'boat-cradle': 'WoodenBoat',
    'hand-catch': 'SelectorPointer',
    'trial-record': 'ServiceDrawer',
    'metal-clip': 'ServiceDrawer',
    'drawer-tab': 'ServiceDrawer',
    'spare-socket': 'ServiceDrawer',
    'spare-pin': 'ServiceDrawer',
    'inner-rail': 'TinA',
  } as const;

  it.each(Object.entries(proxyAnchors) as [keyof typeof proxyAnchors, typeof proxyAnchors[keyof typeof proxyAnchors]][])(
    '%s stays within 0.25 m of its model anchor',
    (fittingId, anchorName) => {
      const { modelRoot } = runtimeModel();
      const pose = sceneFor(initialState(), true);
      const anchor = objectNamed(modelRoot, anchorName);
      const fitting = pose.fittings.find((item) => item.id === fittingId);
      if (!anchor || !fitting) throw new Error(`The runtime model is missing ${fittingId} or its ${anchorName} anchor`);
      expect(pose.modelNodeByFitting?.[fittingId], `${fittingId} anchor mapping`).toBe(anchorName);
      expect(worldBox(anchor).distanceToPoint(new Vector3(...fitting.position)), fittingId).toBeLessThanOrEqual(0.25);
    },
  );

  it('moves drawer proxies with the opened drawer node', () => {
    const { modelRoot } = runtimeModel();
    const closedState = initialState();
    const closedPose = sceneFor(closedState, true);
    const bindPose = prepareRoomModel(modelRoot, closedPose, closedPose.fittings);
    const drawer = modelRoot.getObjectByName('ServiceDrawer');
    const trialRecord = closedPose.fittings.find((item) => item.id === 'trial-record');
    if (!drawer || !trialRecord) throw new Error('The runtime model is missing the drawer proxy fixture');

    const proxy = new Group();
    applyAnchoredFittingPose(proxy, trialRecord, modelRoot, 'ServiceDrawer', bindPose);
    const beforeProxy = new Vector3().setFromMatrixPosition(proxy.matrix);
    const beforeDrawer = worldPosition(drawer);

    const openPose = sceneFor({ ...closedState, drawer: 'open' }, true);
    applyModelFittingPoses(
      modelRoot,
      openPose.fittings,
      openPose.modelNodeByFitting ?? {},
      openPose.modelPoseFittingIds ?? [],
      closedPose.fittings,
      bindPose,
    );
    const openTrialRecord = openPose.fittings.find((item) => item.id === 'trial-record');
    if (!openTrialRecord) throw new Error('The open drawer scene is missing its record proxy');
    applyAnchoredFittingPose(proxy, openTrialRecord, modelRoot, 'ServiceDrawer', bindPose);
    const afterProxy = new Vector3().setFromMatrixPosition(proxy.matrix);
    const afterDrawer = worldPosition(drawer);

    expect(maxDifference(afterProxy.clone().sub(beforeProxy).toArray(), afterDrawer.sub(beforeDrawer).toArray())).toBeLessThanOrEqual(0.001);
  });

  it('keeps every mapped node at its bind-pose world bounds in the rest pose', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor(initialState(), true);
    const modelNodeByFitting = pose.modelNodeByFitting ?? {};
    const bindBoxes = new Map(uniqueModelNodeNames(modelNodeByFitting).map((name) => {
      const node = objectNamed(modelRoot, name);
      if (!node) throw new Error(`The runtime model is missing ${name}`);
      return [name, worldBox(node).clone()] as const;
    }));

    prepareRoomModel(modelRoot, pose, pose.fittings);
    modelRoot.updateMatrixWorld(true);

    for (const [name, bindBox] of bindBoxes) {
      const node = modelRoot.getObjectByName(name);
      if (!node) throw new Error(`The runtime model is missing ${name}`);
      expect(boxDifference(worldBox(node), bindBox), name).toBeLessThanOrEqual(0.001);
    }
  });

  it('moves only TinA_Lid by its fitting delta when tin A opens', () => {
    const { modelRoot } = runtimeModel();
    const restPose = sceneFor(initialState(), true);
    const openPose = sceneFor({ ...initialState(), lids: 'open' }, true);
    const bindPose = prepareRoomModel(modelRoot, restPose, restPose.fittings);
    const restLid = restPose.fittings.find((fitting) => fitting.id === 'tin-a-lid');
    const openLid = openPose.fittings.find((fitting) => fitting.id === 'tin-a-lid');
    const lid = modelRoot.getObjectByName('TinA_Lid');
    if (!restLid || !openLid || !lid) throw new Error('The tin A lid fitting is missing');
    const map = restPose.modelNodeByFitting ?? {};
    const beforePosition = worldPosition(lid);
    const before = matrixSnapshots(modelRoot);
    const fittings = restPose.fittings.map((fitting) => fitting.id === 'tin-a-lid' ? openLid : fitting);

    applyModelFittingPoses(modelRoot, fittings, map, ['tin-a-lid'], restPose.fittings, bindPose);
    modelRoot.updateMatrixWorld(true);

    const delta = worldPosition(lid).sub(beforePosition);
    const expected = new Vector3(
      openLid.position[0] - restLid.position[0],
      openLid.position[1] - restLid.position[1],
      openLid.position[2] - restLid.position[2],
    );
    expect(delta.length()).toBeGreaterThan(0.001);
    expect(maxDifference(delta.toArray(), expected.toArray())).toBeLessThanOrEqual(0.001);

    const after = matrixSnapshots(modelRoot);
    for (const [object, matrix] of before) {
      if (isInSubtree(object, lid)) continue;
      expect(maxDifference(after.get(object) ?? [], matrix), object.name || object.type).toBeLessThanOrEqual(0.001);
    }
  });

  it('resolves a ray through TIN A enamel body to tin-a from the arrival camera', () => {
    const { scene, modelRoot } = runtimeModel(true);
    const pose = sceneFor(initialState(), true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    const ray = rayThroughNodeCenter(modelRoot, 'TIN A enamel body', pose.camera.position);
    expect(ray.intersectObject(modelRoot, true).length).toBeGreaterThan(0);

    expect(hitBindingForRay(
      ray,
      scene,
      pose.hitBindings,
      modelRoot,
      pose.modelNodeByFitting ?? {},
      pose.modelProxyFittingIds ?? Object.keys(pose.modelNodeByFitting ?? {}),
    )).toEqual({ fittingId: 'tin-a', objectId: 'tin-a' });
  });

  it('shows none of the tin contents above the closed lids', () => {
    const { modelRoot } = runtimeModel();
    const pose = sceneFor({ ...initialState(), station: 'specimen-hood' }, true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    const showing: string[] = [];
    modelRoot.traverse((node) => {
      if (node instanceof Mesh && !node.name.startsWith('Static_') && /bowl|cloth|cotton|boat|mast/i.test(node.name) && visibleThroughAncestors(node)) showing.push(node.name);
    });
    expect(showing).toEqual([]);
  });

  it('draws no stand-in primitive at the hood once the model is loaded', () => {
    const pose = sceneFor({ ...initialState(), station: 'specimen-hood', lids: 'open' }, true);
    for (const fittingId of ['inner-rail', 'boat-cradle']) {
      expect(fittingDrawingState(fittingId, true, pose.modelNodeByFitting ?? {}, pose.modelProxyFittingIds), fittingId)
        .toEqual({ colorWrite: false, depthWrite: false });
    }
  });

  it('resolves a tap on the open drawer\'s record sheet to the trial record', () => {
    const { scene, modelRoot } = runtimeModel(true);
    const pose = sceneFor({ ...initialState(), station: 'service-drawer', drawer: 'open' }, true);
    const rest = sceneFor(initialState(), true);
    prepareRoomModel(modelRoot, pose, rest.fittings);
    modelRoot.updateMatrixWorld(true);
    const ray = rayThroughNodeCenter(modelRoot, 'Trial_record_sheet', pose.camera.position);
    expect(hitBindingForRay(
      ray,
      scene,
      pose.hitBindings,
      modelRoot,
      pose.modelNodeByFitting ?? {},
      pose.modelProxyFittingIds ?? Object.keys(pose.modelNodeByFitting ?? {}),
    )).toEqual({ fittingId: 'trial-record', objectId: 'trial-record' });
  });

  it('resolves a ray through Blue ceramic bowl to bowl-and-cotton from the arrival camera', () => {
    const { scene, modelRoot } = runtimeModel();
    const pose = sceneFor({ ...initialState(), lids: 'open' }, true);
    prepareRoomModel(modelRoot, pose, pose.fittings);
    const ray = rayThroughNodeCenter(modelRoot, 'Blue ceramic bowl', pose.camera.position);
    expect(ray.intersectObject(modelRoot, true).length).toBeGreaterThan(0);

    expect(hitBindingForRay(
      ray,
      scene,
      pose.hitBindings,
      modelRoot,
      pose.modelNodeByFitting ?? {},
      pose.modelProxyFittingIds,
    )).toEqual({ fittingId: 'blue-bowl', objectId: 'bowl-and-cotton' });
  });

  it('moves the open service drawer only along its slide without changing its bind size', () => {
    const { modelRoot } = runtimeModel();
    const freshState = restore(null, null, []);
    const restPose = sceneFor(freshState, true);
    const openPose = sceneFor({ ...freshState, drawer: 'open' }, true);
    const drawer = modelRoot.getObjectByName('ServiceDrawer');
    if (!drawer) throw new Error('The runtime model is missing ServiceDrawer');
    const bindBox = worldBox(drawer).clone();
    const bindPose = prepareRoomModel(modelRoot, restPose, restPose.fittings);
    const before = matrixSnapshots(modelRoot);

    applyModelFittingPoses(
      modelRoot,
      openPose.fittings,
      openPose.modelNodeByFitting ?? {},
      openPose.modelPoseFittingIds ?? [],
      restPose.fittings,
      bindPose,
    );
    modelRoot.updateMatrixWorld(true);

    const opened = worldBox(drawer);
    const travel = opened.getCenter(new Vector3()).sub(bindBox.getCenter(new Vector3()));
    expect(Math.abs(travel.x)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(travel.y)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(travel.z)).toBeGreaterThan(0.001);
    expect(Math.abs(travel.z)).toBeLessThanOrEqual(0.5);
    expect(maxDifference(opened.getSize(new Vector3()).toArray(), bindBox.getSize(new Vector3()).toArray())).toBeLessThanOrEqual(0.001);

    for (const [object, matrix] of before) {
      if (isInSubtree(object, drawer)) continue;
      expect(maxDifference([...object.matrixWorld.elements], matrix), object.name || object.type).toBeLessThanOrEqual(0.001);
    }
  });

  it('uses the authored raised mast variant and keeps it on the boat', () => {
    const { modelRoot } = runtimeModel();
    const freshState = restore(null, null, []);
    const restPose = sceneFor({ ...freshState, lids: 'open' }, true);
    const raisedPose = sceneFor({ ...freshState, lids: 'open', mast: 'raised' }, true);
    const mast = objectNamed(modelRoot, 'BoatMast');
    const raisedMast = objectNamed(modelRoot, 'Raised mast');
    const foldedMast = objectNamed(modelRoot, 'Folded mast');
    const hull = objectNamed(modelRoot, 'Wooden boat hull');
    if (!mast || !raisedMast || !foldedMast || !hull) throw new Error('The runtime model is missing a boat mast variant or hull mesh');
    prepareRoomModel(modelRoot, raisedPose, restPose.fittings);
    modelRoot.updateMatrixWorld(true);

    expect(mast.visible).toBe(true);
    expect(raisedMast.visible).toBe(true);
    expect(foldedMast.visible).toBe(false);
    expect(boxGap(worldBox(raisedMast), worldBox(hull))).toBeLessThanOrEqual(0.1);
  });

  it('uses the fresh bind rest when a found matching-outlines record opens lids on arrival', () => {
    const found = [{ id: 'matching-outlines', kind: 'payoff', title: 'Found item' }] as const;
    const returningState = restore(null, null, found);
    expect(returningState.lids).toBe('open');
    const context = { found, mode: 'visual' as const, reducedMotion: true, archiveEpoch: 0 };
    const closedPose = sceneFor(restore(null, null, []), true);
    const openPose = runtimeView(returningState, context).scene;
    const expectedRoot = runtimeModel().modelRoot;
    const expectedBind = prepareRoomModel(expectedRoot, closedPose, closedPose.fittings);
    expectedRoot.updateMatrixWorld(true);
    const expectedLid = expectedRoot.getObjectByName('TinA_Lid');
    if (!expectedLid) throw new Error('The runtime model is missing TinA_Lid');
    const bindBox = worldBox(expectedLid).clone();
    applyModelFittingPoses(
      expectedRoot,
      openPose.fittings,
      openPose.modelNodeByFitting ?? {},
      openPose.modelPoseFittingIds ?? [],
      closedPose.fittings,
      expectedBind,
    );
    expectedRoot.updateMatrixWorld(true);
    const expectedOpenBox = worldBox(expectedLid).clone();

    const remountedRoot = runtimeModel().modelRoot;
    const remountedBind = prepareRoomModel(remountedRoot, openPose, openPose.restFittings ?? openPose.fittings);
    remountedRoot.updateMatrixWorld(true);
    const remountedLid = remountedRoot.getObjectByName('TinA_Lid');
    if (!remountedLid) throw new Error('The runtime model is missing TinA_Lid');
    expect(boxDifference(worldBox(remountedLid), expectedOpenBox)).toBeLessThanOrEqual(0.001);

    const closePose = runtimeView({ ...returningState, lids: 'shut' }, context).scene;
    applyModelFittingPoses(
      remountedRoot,
      closePose.fittings,
      closePose.modelNodeByFitting ?? {},
      closePose.modelPoseFittingIds ?? [],
      closePose.restFittings ?? closePose.fittings,
      remountedBind,
    );
    remountedRoot.updateMatrixWorld(true);
    expect(boxDifference(worldBox(remountedLid), bindBox)).toBeLessThanOrEqual(0.001);
  });
});
