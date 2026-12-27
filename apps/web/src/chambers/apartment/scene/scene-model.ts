import { BufferGeometry, Material, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Quaternion, SRGBColorSpace, Vector3, type Camera, type Intersection, type Texture } from 'three';
import type { HitPart, ObjectId, StationId } from '../contract.ts';
import type { ApartmentRig, CameraFrame, Screen } from './rig-types.ts';
import { apartmentPoseFor, type JointPose } from './pose.ts';
import type { ApartmentSnapshotV1 } from '@tqw/engine';
import type { FrameId } from '../model.ts';

export interface ApartmentBindPose {
  readonly nodes: ReadonlyMap<string, { readonly position: Vector3; readonly quaternion: Quaternion }>;
}

export function screenForWidth(width: number): Screen { return width <= 600 ? 'phone' : 'desktop'; }

export function visibleStationForObject(rig: ApartmentRig, object: ObjectId): StationId {
  return rig.assemblies[object].support.includes('AP_Fridge') || object === 'shopping-list' ? 'kitchen'
    : rig.assemblies[object].support.includes('AP_Sofa') || object === 'door' ? 'entry-sofa' : 'table';
}

export function resolveCameraFrame(rig: ApartmentRig, frame: FrameId, station: StationId, screen: Screen): CameraFrame {
  if (frame === 'transmitter-reveal' || frame === 'saucer-reveal') return rig.reveals[frame][screen];
  if (frame.startsWith('fit-')) return rig.fitFrames[frame]?.[screen] ?? rig.cameras[station][screen];
  return rig.cameras[station][screen];
}

export function readJointValue(rig: ApartmentRig, node: string, amount: number): { readonly rotation: Quaternion; readonly translation: Vector3 } {
  const joint = rig.pivots[node];
  const axis = joint?.axis === 'X' ? new Vector3(1, 0, 0) : joint?.axis === 'Y' ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  const degrees = joint?.kind === 'rotate' ? amount - joint.rest : 0;
  const millimetres = joint && joint.kind !== 'rotate' ? amount - joint.rest : 0;
  return { rotation: new Quaternion().setFromAxisAngle(axis, degrees * Math.PI / 180), translation: axis.multiplyScalar(millimetres / 1000) };
}

export function applyApartmentPose(root: Object3D, rig: ApartmentRig, bind: ApartmentBindPose, pose: JointPose): void {
  for (const [name, amount] of Object.entries(pose)) {
    const node = root.getObjectByName(name);
    const original = bind.nodes.get(name);
    if (!node || !original) continue;
    const delta = readJointValue(rig, name, amount);
    node.position.copy(original.position).add(delta.translation);
    node.quaternion.copy(original.quaternion).multiply(delta.rotation);
  }
}

export function prepareApartmentModel(root: Object3D, rig: ApartmentRig, snapshot: ApartmentSnapshotV1): ApartmentBindPose {
  const nodes = new Map<string, { position: Vector3; quaternion: Quaternion }>();
  for (const name of rig.modelNodes.required) {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`Apartment model is missing required node ${name}`);
  }
  for (const name of Object.keys(rig.pivots)) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    nodes.set(name, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  const bind = { nodes };
  applyApartmentPose(root, rig, bind, apartmentPoseFor(snapshot, rig));
  return bind;
}

export function adoptApartmentAtlasCharts(root: Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof Mesh) || Array.isArray(object.material)) return;
    const chart = object.geometry.getAttribute('_atlas');
    if (!chart) return;
    object.geometry.deleteAttribute('_atlas');
    object.geometry.setAttribute('uv', chart);
  });
}

/** The atlas's metalness channel follows its roughness, which draws cloth as dark metal under the room's few lamps. */
const CLOTH: ReadonlySet<string> = new Set(['AP_Sofa', 'AP_Cushion', 'AP_SeamFlap', 'AP_Patch']);

function isCloth(node: Object3D): boolean {
  for (let at: Object3D | null = node; at; at = at.parent) if (CLOTH.has(at.name)) return true;
  return false;
}

export function bindApartmentAtlas(root: Object3D, group: 'room' | 'fittings', base?: Texture, orm?: Texture): void {
  const assigned = new Set<MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof Mesh) || Array.isArray(object.material) || object.userData['atlasGroup'] !== group) return;
    const material = object.material;
    if (!(material instanceof MeshStandardMaterial) || assigned.has(material)) return;
    assigned.add(material);
    if (base) { material.map = base; material.color.set('#ffffff'); base.colorSpace = SRGBColorSpace; }
    if (orm) { material.aoMap = orm; material.roughnessMap = orm; material.metalnessMap = orm; material.roughness = 1; material.metalness = 1; }
    material.needsUpdate = true;
  });
  if (!orm) return;
  const cloths = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof Mesh) || !assigned.has(object.material as MeshStandardMaterial) || !isCloth(object)) return;
    const shared = object.material as MeshStandardMaterial;
    let cloth = cloths.get(shared);
    if (!cloth) {
      cloth = shared.clone();
      cloth.metalnessMap = null;
      cloth.metalness = 0;
      cloths.set(shared, cloth);
    }
    object.material = cloth;
  });
}

export function hitBindingForName(rig: ApartmentRig, nodeName: string): { readonly object: ObjectId; readonly part: HitPart } | null {
  for (const [object, assembly] of Object.entries(rig.assemblies) as [ObjectId, ApartmentRig['assemblies'][ObjectId]][]) {
    for (const [part, nodes] of Object.entries(assembly.hitParts)) {
      if (nodes.includes(nodeName)) return { object, part: part as HitPart };
    }
  }
  return null;
}

function isDeclaredNonOccluding(node: Object3D): boolean {
  let current: Object3D | null = node;
  while (current) {
    if (current.userData['apartmentNonOccluding'] === true) return true;
    current = current.parent;
  }
  return false;
}

function isVisibleInTree(node: Object3D): boolean {
  let current: Object3D | null = node;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

export function isUnobstructedTargetSurface(
  targetDistance: number,
  intersections: readonly Intersection<Object3D>[],
  tolerance = 0.00008,
): boolean {
  if (!Number.isFinite(targetDistance) || targetDistance < 0 || !Number.isFinite(tolerance) || tolerance < 0) return false;
  const firstVisible = intersections.find((hit) => isVisibleInTree(hit.object));
  return firstVisible !== undefined && Math.abs(firstVisible.distance - targetDistance) <= tolerance;
}

export function hitBindingForIntersection(rig: ApartmentRig, intersections: readonly Intersection<Object3D>[]): { readonly object: ObjectId; readonly part: HitPart } | null {
  for (const hit of intersections) {
    if (isDeclaredNonOccluding(hit.object)) continue;
    let node: Object3D | null = hit.object;
    while (node) {
      const binding = hitBindingForName(rig, node.name);
      if (binding) return binding;
      node = node.parent;
    }
    return null;
  }
  return null;
}

export function pointInCameraFrame(frame: CameraFrame, width: number, height: number, point: Vector3): { readonly x: number; readonly y: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const camera = new PerspectiveCamera(frame.fieldOfViewDegrees, width / height, 0.1, 60);
  camera.position.set(...frame.position);
  camera.lookAt(new Vector3(...frame.target));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const forward = new Vector3(...frame.target).sub(camera.position);
  if (point.clone().sub(camera.position).dot(forward) <= 0) return null;
  const projected = point.clone().project(camera);
  return { x: (projected.x + 1) * 50, y: (1 - projected.y) * 50 };
}

export function projectApartmentAnchor(root: Object3D, rig: ApartmentRig, anchorName: string, camera: Camera, width: number, height: number): { readonly x: number; readonly y: number; readonly depth: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const anchor = rig.anchors[anchorName];
  const parent = anchor ? root.getObjectByName(anchor.parent) : null;
  if (!anchor || !parent) return null;
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const point = parent.localToWorld(new Vector3(...anchor.position));
  const projected = point.project(camera);
  if (projected.z < -1 || projected.z > 1) return null;
  return { x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2, depth: projected.z };
}

export function projectApartmentAnchorBounds(root: Object3D, rig: ApartmentRig, anchorNames: readonly string[], camera: Camera, width: number, height: number): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
} | null {
  if (anchorNames.length < 2) return null;
  const points = anchorNames.map((name) => projectApartmentAnchor(root, rig, name, camera, width, height));
  if (points.some((point) => point === null)) return null;
  const visible = points.filter((point): point is NonNullable<typeof point> => point !== null);
  const left = Math.min(...visible.map((point) => point.x));
  const right = Math.max(...visible.map((point) => point.x));
  const top = Math.min(...visible.map((point) => point.y));
  const bottom = Math.max(...visible.map((point) => point.y));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function releaseApartmentModel(root: Object3D): void {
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
