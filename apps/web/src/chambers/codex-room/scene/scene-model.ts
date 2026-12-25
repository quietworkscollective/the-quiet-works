import {
  BufferGeometry, Material, Matrix3, Mesh, MeshStandardMaterial, Object3D, OrthographicCamera, PerspectiveCamera,
  Quaternion, SRGBColorSpace, Vector3, type Camera, type Intersection, type Texture,
} from 'three';
import type { HitBinding, HitPart, ModelNodeName, StationId } from '../contract.ts';
import { HIT_BINDINGS, type CodexRoomSnapshotV2 } from '../contract.ts';
import type { FrameId } from '../model.ts';
import type { CodexRoomRig, CameraPose, RigJoint, Vec3 } from './rig-types.ts';
import { codexPoseFor, type JointPose } from './pose.ts';
import type { CodexCameraPose, CodexScreen } from './stage.ts';

export interface CodexBindPose {
  readonly nodes: ReadonlyMap<string, { readonly position: Vector3; readonly quaternion: Quaternion }>;
}

export interface ProjectedBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
}

const HIT_NODE_PARTS: Readonly<Record<HitPart, readonly string[]>> = {
  'index-board': ['indexBoard'],
  'register-cover': ['registerCover'],
  'cover-tab': ['registerCoverTab'],
  'tab-1': ['leaf1974Tab'],
  'tab-2': ['leaf1972Tab'],
  'tab-3': ['leaf1976Tab'],
  'guard-tab': ['guardTab'],
  'repair-stitches': ['CR_RepairThread'],
  'duplicate-card': ['duplicateCard'],
  'duplicate-hinge': ['duplicateHinge'],
  'lightbox-rim': ['CR_Frame'],
  'door-lever': ['doorLever'],
  'binder-assembly': ['CR_BinderCradle'],
};

const AUTHORITY_ANCHORS = Object.freeze({
  indexBoard: 'A_IndexAuthority',
  leaf1: 'A_Leaf1Authority',
  leaf2: 'A_Leaf2Authority',
  leaf3: 'A_Leaf3Authority',
  duplicate: 'A_DuplicateAuthority',
} satisfies Readonly<Record<string, string>>);

export function screenForWidth(width: number): CodexScreen { return width <= 600 ? 'phone' : 'desktop'; }

function axisVector(axis: Vec3): Vector3 { return new Vector3(axis[0], axis[1], axis[2]).normalize(); }

export function readJointValue(joint: RigJoint, amount: number): { readonly rotation: Quaternion; readonly translation: Vector3 } {
  const delta = amount - joint.rest;
  const axis = axisVector(joint.axis);
  return {
    rotation: joint.unit === 'degrees' ? new Quaternion().setFromAxisAngle(axis, delta * Math.PI / 180) : new Quaternion(),
    translation: joint.unit === 'mm' ? axis.multiplyScalar(delta / 1000) : new Vector3(),
  };
}

export function applyCodexPose(root: Object3D, rig: CodexRoomRig, bind: CodexBindPose, pose: JointPose): void {
  for (const [name, amount] of Object.entries(pose)) {
    if (amount === undefined) continue;
    const node = root.getObjectByName(name);
    const original = bind.nodes.get(name);
    const joint = rig.joints[name as ModelNodeName];
    if (!node || !original || !joint) continue;
    const delta = readJointValue(joint, amount);
    node.position.copy(original.position).add(delta.translation);
    node.quaternion.copy(original.quaternion).multiply(delta.rotation);
  }
}

export function prepareCodexModel(root: Object3D, rig: CodexRoomRig, snapshot: CodexRoomSnapshotV2): CodexBindPose {
  for (const name of rig.modelNodes.required) {
    if (!root.getObjectByName(name)) throw new Error(`Codex Room model is missing required node ${name}`);
  }
  const nodes = new Map<string, { position: Vector3; quaternion: Quaternion }>();
  for (const name of Object.keys(rig.joints)) {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`Codex Room model is missing joint node ${name}`);
    node.userData['bake'] = 'dynamic';
    nodes.set(name, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  const bind = { nodes };
  applyCodexPose(root, rig, bind, codexPoseFor(snapshot, rig));
  return bind;
}

/** Shipped material textures; each is named for the "Codex Atlas …" materials it covers. */
export const CODEX_MATERIAL_ATLASES = ['architecture', 'bench', 'fittings', 'textiles', 'working'] as const;
export type CodexMaterialAtlas = typeof CODEX_MATERIAL_ATLASES[number];

export function codexAtlasForPath(path: string): CodexMaterialAtlas {
  const atlas = CODEX_MATERIAL_ATLASES.find((name) => path.includes(`codex-room-${name}`));
  if (!atlas) throw new Error(`Codex Room texture belongs to no material: ${path}`);
  return atlas;
}

// The bake writes the attribute as _ATLAS; GLTFLoader stores custom attributes in lower case.
const CHART_ATTRIBUTE = '_atlas';

// Ink on clear stock, laid over another surface.
const INK_OVERLAYS = ['coverSchedule', 'duplicateCorrection'] as const;

/** Only the overlays' own materials blend, so every sheet they lie on stays opaque. */
function clearInkOverlays(root: Object3D): void {
  const clear = (material: Material): Material => Object.assign(material.clone(), { transparent: true, depthWrite: false });
  for (const name of INK_OVERLAYS) root.getObjectByName(name)?.traverse((object) => {
    if (object instanceof Mesh) object.material = Array.isArray(object.material) ? object.material.map(clear) : clear(object.material);
  });
}

export function adoptAtlasCharts(root: Object3D): void {
  clearInkOverlays(root);
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      const name = material.name.toLowerCase();
      const atlas = CODEX_MATERIAL_ATLASES.find((candidate) => name.includes(`codex atlas ${candidate}`));
      if (atlas) material.userData['atlasGroup'] = atlas;
      else if (name.includes('authenticated print carrier')) material.userData['atlasGroup'] = 'prints';
    }
    const chart = object.geometry.getAttribute(CHART_ATTRIBUTE);
    if (!chart) return;
    object.geometry.deleteAttribute(CHART_ATTRIBUTE);
    // A printed sheet samples the print texture, whose layout is already in its own coordinates.
    if (!materials.every((material) => material.userData['atlasGroup'] === 'prints')) object.geometry.setAttribute('uv', chart);
  });
}

export function bindCodexAtlas(root: Object3D, group: CodexMaterialAtlas | 'prints', texture?: Texture, orm?: Texture): void {
  const assigned = new Set<MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial) || material.userData['atlasGroup'] !== group || assigned.has(material)) continue;
      assigned.add(material);
      if (texture) {
        material.map = texture;
        material.color.set('#ffffff');
        texture.colorSpace = SRGBColorSpace;
      }
      if (orm) {
        material.aoMap = orm;
        material.roughnessMap = orm;
        material.metalnessMap = orm;
        material.roughness = 1;
        material.metalness = 1;
      }
      material.needsUpdate = true;
    }
  });
}

function cameraForFrame(rig: CodexRoomRig, frame: FrameId, station: StationId, screen: CodexScreen, state?: Pick<CodexRoomSnapshotV2, 'leaf'>): CameraPose {
  const stationCamera = station === 'index' || station === 'binder' || station === 'frame' ? station : 'index';
  const id = frame === 'index-motion' ? 'index'
    : frame === 'cover-motion' || frame === 'cover-inspection' ? 'cover-inspection'
      : frame === 'leaf-motion' ? state?.leaf === 'middle' ? 'leaf-2-evidence' : state?.leaf === 'back' ? 'leaf-3-evidence' : 'leaf-1-evidence'
        : frame === 'duplicate-motion' || frame === 'comparison' ? 'comparison'
          : frame === 'guard-motion' || frame === 'repair' ? 'repair'
            : frame === 'index-evidence' ? 'index-evidence'
              : frame === 'index-memo' ? 'index-memo'
                : frame === 'leaf-1-evidence' ? 'leaf-1-evidence'
                  : frame === 'leaf-2-evidence' ? 'leaf-2-evidence'
                    : frame === 'leaf-3-evidence' ? 'leaf-3-evidence'
                      : frame === 'schedule' ? 'schedule'
                        : frame === 'correction' ? 'correction'
                          : frame.startsWith('fit-') ? frame.slice(4) === 'register' ? 'cover-inspection'
                            : frame.slice(4) === 'leaf-1' ? 'leaf-1-evidence'
                              : frame.slice(4) === 'leaf-2' ? 'leaf-2-evidence'
                                : frame.slice(4) === 'leaf-3' ? 'leaf-3-evidence'
                                  : frame.slice(4) === 'cloth-guard' ? 'repair'
                                    : frame.slice(4) === 'duplicate' ? 'comparison' : 'index'
                            : stationCamera;
  const pose = rig.cameras[id]?.[screen] ?? rig.cameras[stationCamera]?.[screen];
  if (!pose) throw new Error(`Codex Room rig is missing camera ${id} for ${screen}`);
  return pose;
}

export function resolveCameraFrame(rig: CodexRoomRig, frame: FrameId, station: StationId, screen: CodexScreen, snapshot?: Pick<CodexRoomSnapshotV2, 'leaf'>): CameraPose {
  return cameraForFrame(rig, frame, station, screen, snapshot);
}

export interface CodexViewport { readonly width: number; readonly height: number }

export function codexCamera(camera: Camera, pose: CodexCameraPose, viewport: CodexViewport): void {
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);
  camera.position.set(...pose.position);
  camera.up.set(...pose.up);
  camera.lookAt(new Vector3(...pose.target));
  if (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera) {
    const orthographic = camera instanceof OrthographicCamera;
    if (orthographic) {
      const halfWidth = (pose.orthographicWidth ?? 0.565) / 2;
      const halfHeight = halfWidth * height / width;
      camera.left = -halfWidth; camera.right = halfWidth;
      camera.top = halfHeight; camera.bottom = -halfHeight;
    } else {
      camera.fov = pose.fov;
      camera.aspect = width / height;
    }
    const span = orthographic ? width : height;
    camera.setViewOffset(width, height, pose.shift[0] * span, pose.shift[1] * span, width, height);
  }
  camera.updateMatrixWorld(true);
}

export function pointInCameraFrame(frame: CameraPose, width: number, height: number, point: Vector3): { readonly x: number; readonly y: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const aspect = width / height;
  const orthoHalfWidth = (frame.orthographicWidthMm ?? 565) / 2000;
  const camera = frame.projection === 'orthographic'
    ? new OrthographicCamera(-orthoHalfWidth, orthoHalfWidth, orthoHalfWidth / aspect, -orthoHalfWidth / aspect, 0.01, 60)
    : new PerspectiveCamera(frame.fieldOfViewDegrees ?? 40, aspect, 0.01, 60);
  camera.position.set(...frame.position);
  if (frame.up) camera.up.set(...frame.up);
  camera.lookAt(new Vector3(...frame.target));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const forward = new Vector3(...frame.target).sub(camera.position);
  if (point.clone().sub(camera.position).dot(forward) <= 0) return null;
  const projected = point.clone().project(camera);
  if (projected.z < -1 || projected.z > 1) return null;
  return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 };
}

export function projectAnchor(root: Object3D, rig: CodexRoomRig, name: string, camera: Camera, width: number, height: number): { readonly x: number; readonly y: number; readonly depth: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const anchor = rig.anchors[name];
  const parent = anchor ? root.getObjectByName(anchor.parent) : null;
  if (!anchor || !parent) return null;
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const point = parent.localToWorld(new Vector3(...anchor.position));
  const projected = point.project(camera);
  if (projected.z < -1 || projected.z > 1) return null;
  return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2, depth: projected.z };
}

function projectCorners(root: Object3D, rig: CodexRoomRig, anchorName: string, camera: Camera, width: number, height: number): ProjectedBounds | null {
  const anchor = rig.anchors[anchorName];
  const parent = anchor ? root.getObjectByName(anchor.parent) : null;
  if (!anchor?.corners || !parent || !(width > 0) || !(height > 0)) return null;
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  if (anchor.normal) {
    const center = parent.localToWorld(new Vector3(...anchor.position));
    const normal = new Vector3(...anchor.normal).applyMatrix3(new Matrix3().getNormalMatrix(parent.matrixWorld)).normalize();
    const towardCamera = camera.position.clone().sub(center).normalize();
    if (normal.dot(towardCamera) <= 0) return null;
  }
  const points = anchor.corners.map((corner) => {
    const point = parent.localToWorld(new Vector3(...corner)).project(camera);
    return { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2, z: point.z };
  });
  if (points.some((point) => point.z < -1 || point.z > 1)) return null;
  const left = Math.max(0, Math.min(...points.map(({ x }) => x)));
  const top = Math.max(0, Math.min(...points.map(({ y }) => y)));
  const right = Math.min(width, Math.max(...points.map(({ x }) => x)));
  const bottom = Math.min(height, Math.max(...points.map(({ y }) => y)));
  if (right <= left || bottom <= top) return { x: left, y: top, width: 0, height: 0, visible: false };
  return { x: left, y: top, width: right - left, height: bottom - top, visible: true };
}

export function projectAuthorityFields(root: Object3D, rig: CodexRoomRig, camera: Camera, width: number, height: number): Readonly<Record<string, ProjectedBounds | null>> {
  return Object.fromEntries(Object.entries(AUTHORITY_ANCHORS).map(([key, anchor]) => [key, projectCorners(root, rig, anchor, camera, width, height)]));
}

export function hitBindingForName(rig: CodexRoomRig, name: string): HitBinding | null {
  void rig;
  const candidates = HIT_BINDINGS;
  for (const binding of candidates) {
    if (HIT_NODE_PARTS[binding.part].includes(name)) return binding;
  }
  return null;
}

function belongsTo(node: Object3D, root: Object3D): boolean {
  let current: Object3D | null = node;
  while (current) { if (current === root) return true; current = current.parent; }
  return false;
}

export function hitBindingForIntersection(rig: CodexRoomRig, root: Object3D, intersections: readonly Intersection<Object3D>[]): HitBinding | null {
  for (const hit of intersections) {
    if (!belongsTo(hit.object, root)) continue;
    if (hit.object.userData['codexNonOccluding'] === true) continue;
    let node: Object3D | null = hit.object;
    while (node && node !== root) {
      const binding = hitBindingForName(rig, node.name);
      if (binding) return binding;
      node = node.parent;
    }
    return null;
  }
  return null;
}

export function markNonOccluding(node: Object3D): void {
  node.userData['codexNonOccluding'] = true;
}

export function releaseCodexModel(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

/** Moving nodes whose meshes are lit from the moving atlas, in bake cell order. */
export const MOVING_LIGHT_NODES = ['indexBoard', 'registerCover', 'leaf1974', 'leaf1972', 'leaf1976', 'duplicateCard', 'clothGuard'] as const;

/** Pose-sample joint amounts in runtime units. Index board samples are offsets from its rest angle. */
export function movingSampleAmounts(rig: CodexRoomRig, name: ModelNodeName): readonly number[] {
  const joint = rig.joints[name];
  if (!joint) throw new Error(`Codex Room rig has no joint ${name}`);
  const samples = rig.lighting.poseSamples[name];
  if (!samples?.length) return [joint.rest];
  return name === 'indexBoard' ? samples.map((offset) => joint.rest + offset) : [...samples];
}

export interface MovingPoseCapture {
  /** The node's world matrix in the captured scene, column-major. */
  readonly capture: readonly number[];
  readonly samples: readonly { readonly amount: number; readonly matrix: readonly number[] }[];
}

/** World matrices of each moving node at the capture and at every pose sample; the pose is restored. */
export function captureMovingPoses(root: Object3D, rig: CodexRoomRig, bind: CodexBindPose): Record<string, MovingPoseCapture> {
  root.updateMatrixWorld(true);
  const captured: Record<string, MovingPoseCapture> = {};
  for (const name of MOVING_LIGHT_NODES) {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`Codex Room model is missing moving node ${name}`);
    const position = node.position.clone();
    const quaternion = node.quaternion.clone();
    const capture = node.matrixWorld.toArray();
    const samples = movingSampleAmounts(rig, name).map((amount) => {
      applyCodexPose(root, rig, bind, { [name]: amount });
      node.updateMatrixWorld(true);
      return { amount, matrix: node.matrixWorld.toArray() };
    });
    node.position.copy(position);
    node.quaternion.copy(quaternion);
    node.updateMatrixWorld(true);
    captured[name] = { capture, samples };
  }
  return captured;
}
