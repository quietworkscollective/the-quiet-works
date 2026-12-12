import { Box3, BufferGeometry, Euler, Material, Matrix4, Mesh, Object3D, Quaternion, Raycaster, Vector3 as ThreeVector3 } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import dracoDecoderSource from 'three/addons/libs/draco/gltf/draco_decoder.js?raw';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlbLoader } from '../../assets/gltf.ts';
import { transformGeometry } from '../../baked/contract.ts';
import { modelPointToRoom, ROOM_MODEL_PLACEMENT, type FittingPose, type HitBinding, type SceneMark, type ScenePose } from './contract.ts';

export interface ModelBindTransform {
  readonly matrix: Matrix4;
  /** Transform from the model root to this node at bind pose, without an external room frame. */
  readonly worldMatrix: Matrix4;
  readonly matrixAutoUpdate: boolean;
  readonly position: ThreeVector3;
  readonly quaternion: Quaternion;
  readonly scale: ThreeVector3;
  readonly pivot: ThreeVector3;
  readonly visible: boolean;
}

export type ModelBindPose = ReadonlyMap<string, ModelBindTransform>;

export { modelPointToRoom, ROOM_MODEL_PLACEMENT } from './contract.ts';

/**
 * The room's fixed lights, in the room frame. Warm and motivated, as in the shipped rooms: the task
 * lamp over the bench is the one bright pool, a hood light keeps the tins readable, a low lamp glows
 * on the rear shelf, and a faint warm fill keeps deep shadow from going flat black.
 */
export const ROOM_LIGHTING = {
  fill: { sky: '#ffe2bd', ground: '#3a2a1c', intensity: 0.09 },
  lamp: {
    colour: '#ffcf96',
    position: modelPointToRoom([0, 2.58, 3.75]),
    target: modelPointToRoom([0, 0.93, 3.75]),
    intensity: 26,
    angle: 0.86,
  },
  hood: { colour: '#ffd9ae', position: modelPointToRoom([0, 1.35, 4.7]), intensity: 0.16, distance: 1.8 },
  shelf: { colour: '#ffbe7d', position: modelPointToRoom([0, 2.25, 6.75]), intensity: 0.4, distance: 2.4 },
  entry: { colour: '#ffd2a0', position: modelPointToRoom([0, 2.3, 1.4]), intensity: 0.24, distance: 4 },
} as const;

/** The authored vertical field of view, framed for a window at least as wide as it is tall. */
export const SCENE_FOV = 48;
const MIN_HORIZONTAL_FOV = 50;
const MAX_FOV = 78;

/**
 * Vertical field of view for a canvas of the given aspect. A tall phone canvas widens it so the
 * bench keeps its full width in frame; the extra height shows floor and ceiling instead.
 */
export function sceneFovFor(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return SCENE_FOV;
  const halfHorizontal = Math.tan((MIN_HORIZONTAL_FOV * Math.PI) / 360);
  const needed = (2 * Math.atan(halfHorizontal / aspect) * 180) / Math.PI;
  return Math.min(MAX_FOV, Math.max(SCENE_FOV, needed));
}

/**
 * Share of a tall canvas's height by which the picture is raised. On a phone the tray and captions
 * sit over the scene's foot, so the framed subject moves up into the clear part of the canvas.
 */
export function sceneLiftFor(aspect: number): number {
  return Number.isFinite(aspect) && aspect > 0 && aspect < 0.9 ? 0.1 : 0;
}

/**
 * Share of the way from the authored camera to its target that a tall canvas steps in. A phone
 * stands closer to a wide view, so the subject fills the band and the bench's front edge, not bare floor, meets
 * the tray at the foot.
 */
export function sceneDollyFor(aspect: number, distance: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 0.9 || !(distance > 0)) return 0;
  // A close view is already framed on its subject: never step nearer than 1.3 m.
  return Math.max(0, Math.min(0.34, 1 - 1.3 / distance));
}

export function createRoomDracoLoader(): DRACOLoader {
  const draco = new DRACOLoader();
  draco.setDecoderConfig({ type: 'js' });
  draco.setDecoderPath('/embedded/');
  const decoder = draco as DRACOLoader & {
    _loadLibrary(url: string, responseType: XMLHttpRequestResponseType): Promise<string>;
  };
  const loadLibrary = decoder._loadLibrary.bind(draco);
  decoder._loadLibrary = (url, responseType) => url.endsWith('/draco_decoder.js') && responseType === 'text'
    ? Promise.resolve(dracoDecoderSource)
    : loadLibrary(url, responseType);
  return draco;
}

/**
 * The site's policy is connect-src 'none'. GLTFLoader's default image path fetches each embedded
 * map through a blob: URL, which production refuses, leaving the oak, plaster and terrazzo bare
 * white. The shared loader decodes them through an <img> instead (see assets/gltf.ts).
 */
export function parseRoomModel(buffer: ArrayBuffer, draco: DRACOLoader): Promise<GLTF> {
  return createGlbLoader().setDRACOLoader(draco).parseAsync(buffer, '');
}

function modelMeshVisible(mesh: Mesh, root: Object3D): boolean {
  for (let current: Object3D | null = mesh; current && current !== root.parent; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

function isActionTargetMesh(mesh: Mesh, root: Object3D): boolean {
  for (let current: Object3D | null = mesh; current && current !== root.parent; current = current.parent) {
    if (current.userData['actionTarget']) return true;
  }
  return false;
}

function attributeLayout(geometry: BufferGeometry): string {
  const attributes = Object.keys(geometry.attributes).sort().map((name) => {
    const attribute = geometry.getAttribute(name);
    return `${name}:${attribute.itemSize}:${attribute.normalized}`;
  });
  return `${attributes.join('|')}|index:${geometry.index !== null}`;
}

function findRoomModelNode(root: Object3D, nodeName: string): Object3D | undefined {
  const named = root.getObjectByName(nodeName);
  if (named) return named;
  let sourceNamed: Object3D | undefined;
  root.traverse((node) => {
    if (!sourceNamed && node.userData['name'] === nodeName) sourceNamed = node;
  });
  return sourceNamed;
}

function preservedRoomModelObjects(root: Object3D, preservedNames: ReadonlySet<string>): ReadonlySet<Object3D> {
  const preserved = new Set<Object3D>();
  for (const name of preservedNames) {
    const mapped = findRoomModelNode(root, name);
    if (!mapped) continue;
    for (let current: Object3D | null = mapped; current && current !== root.parent; current = current.parent) preserved.add(current);
    mapped.traverse((node) => preserved.add(node));
  }
  return preserved;
}

export function mergeStaticMeshesByMaterial(root: Object3D, preservedModelNodes: ReadonlySet<string> = new Set()): void {
  root.updateMatrixWorld(true);
  const inverseRoot = root.matrixWorld.clone().invert();
  const preservedObjects = preservedRoomModelObjects(root, preservedModelNodes);
  const groups = new Map<Material, Map<string, { material: Material; sources: Mesh[]; parts: BufferGeometry[] }>>();

  root.traverse((node) => {
    if (!(node instanceof Mesh) || !modelMeshVisible(node, root) || isActionTargetMesh(node, root)
      || preservedObjects.has(node)
      || Array.isArray(node.material) || node.material.transparent || node.material.opacity < 1) return;
    const byLayout = groups.get(node.material) ?? new Map();
    const layout = attributeLayout(node.geometry);
    const group = byLayout.get(layout) ?? { material: node.material, sources: [], parts: [] };
    const part = node.geometry.clone();
    transformGeometry(part, inverseRoot.clone().multiply(node.matrixWorld));
    group.sources.push(node);
    group.parts.push(part);
    byLayout.set(layout, group);
    groups.set(node.material, byLayout);
  });

  const mergedMeshes: Mesh[] = [];
  const releasedGeometry = new Set<BufferGeometry>();
  for (const byLayout of groups.values()) {
    for (const group of byLayout.values()) {
      if (group.parts.length < 2) {
        for (const part of group.parts) part.dispose();
        continue;
      }
      const merged = mergeGeometries(group.parts, false);
      if (!merged) {
        for (const part of group.parts) part.dispose();
        continue;
      }
      const firstSource = group.sources.at(0);
      if (!firstSource) {
        merged.dispose();
        continue;
      }
      const mesh = new Mesh(merged, group.material);
      mesh.name = `annex-static-${mergedMeshes.length}`;
      mesh.castShadow = firstSource.castShadow;
      mesh.receiveShadow = firstSource.receiveShadow;
      mergedMeshes.push(mesh);
      for (const source of group.sources) {
        source.removeFromParent();
        releasedGeometry.add(source.geometry);
      }
    }
  }

  for (const mesh of mergedMeshes) root.add(mesh);
  const retainedGeometry = new Set<BufferGeometry>();
  root.traverse((node) => { if (node instanceof Mesh) retainedGeometry.add(node.geometry); });
  for (const geometry of releasedGeometry) if (!retainedGeometry.has(geometry)) geometry.dispose();
}

export function applyFittingPose(node: Object3D, pose: FittingPose): void {
  node.matrixAutoUpdate = true;
  node.position.set(...pose.position);
  node.rotation.set(...pose.rotation);
  node.scale.set(...pose.scale);
  node.visible = pose.visible ?? true;
  node.updateMatrix();
  node.matrixWorldNeedsUpdate = true;
}

/** Places a procedural proxy in bind-pose model space and carries it with its anchor's pose delta. */
export function applyAnchoredFittingPose(
  node: Object3D,
  pose: FittingPose,
  modelRoot: Object3D,
  anchorName: string,
  bindPose: ModelBindPose,
): void {
  const anchor = modelRoot.getObjectByName(anchorName);
  const bind = bindPose.get(anchorName);
  if (!anchor) throw new Error(`Mapped room proxy anchor is missing: ${anchorName}`);
  if (!bind) throw new Error(`Mapped room proxy anchor bind pose is missing: ${anchorName}`);

  modelRoot.updateMatrixWorld(true);
  const roomFrame = modelRoot.parent;
  roomFrame?.updateWorldMatrix(true, false);
  const bindWorld = roomFrame
    ? roomFrame.matrixWorld.clone().multiply(bind.worldMatrix)
    : bind.worldMatrix.clone();
  const authoredWorld = new Matrix4().compose(
    new ThreeVector3(...pose.position),
    new Quaternion().setFromEuler(new Euler(...pose.rotation, 'XYZ')),
    new ThreeVector3(...pose.scale),
  );
  const localFromAnchor = bindWorld.invert().multiply(authoredWorld);
  const currentWorld = anchor.matrixWorld.clone().multiply(localFromAnchor);
  currentWorld.decompose(node.position, node.quaternion, node.scale);
  node.matrixAutoUpdate = false;
  node.matrix.copy(currentWorld);
  node.visible = pose.visible ?? true;
  node.matrixWorldNeedsUpdate = true;
}

export function applyModelNodeVisibility(root: Object3D, visibilityByName: Readonly<Record<string, boolean>>): void {
  for (const [nodeName, visible] of Object.entries(visibilityByName)) {
    const node = findRoomModelNode(root, nodeName);
    if (!node) throw new Error(`Mapped room model visibility node is missing: ${nodeName}`);
    node.visible = visible;
  }
}

export function fittingDrawingState(
  fittingId: string,
  modelLoaded: boolean,
  modelNodeByFitting: Readonly<Record<string, string>>,
  modelProxyFittingIds?: readonly string[],
): { readonly colorWrite: boolean; readonly depthWrite: boolean } {
  const represented = modelProxyFittingIds
    ? modelProxyFittingIds.includes(fittingId)
    : Object.hasOwn(modelNodeByFitting, fittingId);
  const draw = !modelLoaded || !represented;
  return { colorWrite: draw, depthWrite: draw };
}

export function proceduralMarksForModel(
  marks: readonly SceneMark[],
  modelLoaded: boolean,
  modelNodeByMark: Readonly<Record<string, string>>,
): readonly SceneMark[] {
  return modelLoaded ? marks.filter((mark) => !Object.hasOwn(modelNodeByMark, mark.id)) : marks;
}

export function captureModelBindPose(
  modelRoot: Object3D,
  modelNodeByFitting: Readonly<Record<string, string>>,
): ModelBindPose {
  modelRoot.updateMatrixWorld(true);
  const rootParentInverse = modelRoot.parent?.matrixWorld.clone().invert() ?? new Matrix4();
  const bindPose = new Map<string, ModelBindTransform>();
  for (const nodeName of new Set(Object.values(modelNodeByFitting))) {
    const node = modelRoot.getObjectByName(nodeName);
    if (!node) throw new Error(`Mapped room model node is missing: ${nodeName}`);
    if (node.matrixAutoUpdate) node.updateMatrix();
    const inverseNodeWorld = node.matrixWorld.clone().invert();
    const subtreeBounds = new Box3();
    node.traverse((descendant) => {
      if (!(descendant instanceof Mesh)) return;
      if (!descendant.geometry.boundingBox) descendant.geometry.computeBoundingBox();
      if (!descendant.geometry.boundingBox) return;
      const localFromMesh = inverseNodeWorld.clone().multiply(descendant.matrixWorld);
      subtreeBounds.union(descendant.geometry.boundingBox.clone().applyMatrix4(localFromMesh));
    });
    bindPose.set(nodeName, {
      matrix: node.matrix.clone(),
      worldMatrix: rootParentInverse.clone().multiply(node.matrixWorld),
      matrixAutoUpdate: node.matrixAutoUpdate,
      position: node.position.clone(),
      quaternion: node.quaternion.clone(),
      scale: node.scale.clone(),
      pivot: subtreeBounds.isEmpty() ? new ThreeVector3() : subtreeBounds.getCenter(new ThreeVector3()),
      visible: node.visible,
    });
  }
  return bindPose;
}

/** Runs the same merge, bind-pose capture, and fitting-pose application used by RoomModel. */
export function prepareRoomModel(
  modelRoot: Object3D,
  pose: ScenePose,
  restFittings: readonly FittingPose[],
): ModelBindPose {
  const modelNodeByFitting = pose.modelNodeByFitting ?? {};
  const modelNodeVisibilityByName = pose.modelNodeVisibilityByName ?? {};
  for (const nodeName of new Set(Object.values(modelNodeByFitting))) {
    const mapped = findRoomModelNode(modelRoot, nodeName);
    if (!mapped) throw new Error(`Mapped room model node is missing: ${nodeName}`);
    mapped.name = nodeName;
  }
  mergeStaticMeshesByMaterial(modelRoot, new Set([...Object.values(modelNodeByFitting), ...Object.keys(modelNodeVisibilityByName)]));
  const bindPose = captureModelBindPose(modelRoot, modelNodeByFitting);
  applyModelFittingPoses(
    modelRoot,
    pose.fittings,
    modelNodeByFitting,
    pose.modelPoseFittingIds ?? [],
    restFittings,
    bindPose,
  );
  applyModelNodeVisibility(modelRoot, modelNodeVisibilityByName);
  return bindPose;
}

function restoreModelBindPose(modelRoot: Object3D, modelNodeByFitting: Readonly<Record<string, string>>, bindPose: ModelBindPose): void {
  for (const nodeName of new Set(Object.values(modelNodeByFitting))) {
    const modelNode = modelRoot.getObjectByName(nodeName);
    const bind = bindPose.get(nodeName);
    if (!modelNode) throw new Error(`Mapped room model node is missing: ${nodeName}`);
    if (!bind) throw new Error(`Mapped room model bind pose is missing: ${nodeName}`);
    modelNode.matrixAutoUpdate = bind.matrixAutoUpdate;
    modelNode.position.copy(bind.position);
    modelNode.quaternion.copy(bind.quaternion);
    modelNode.scale.copy(bind.scale);
    modelNode.visible = bind.visible;
    modelNode.matrix.copy(bind.matrix);
    if (bind.matrixAutoUpdate) modelNode.updateMatrix();
    modelNode.matrixWorldNeedsUpdate = true;
  }
}

function fittingDelta(current: FittingPose, rest: FittingPose): {
  readonly position: ThreeVector3;
  readonly quaternion: Quaternion;
} {
  const worldPositionDelta = new ThreeVector3(
    current.position[0] - rest.position[0],
    current.position[1] - rest.position[1],
    current.position[2] - rest.position[2],
  );
  const roomFrameRotation = new Quaternion().setFromEuler(new Euler(...ROOM_MODEL_PLACEMENT.rotation, 'XYZ'));
  const position = worldPositionDelta.applyQuaternion(roomFrameRotation.clone().invert());
  const currentRotation = new Quaternion().setFromEuler(new Euler(...current.rotation, 'XYZ'));
  const restRotation = new Quaternion().setFromEuler(new Euler(...rest.rotation, 'XYZ'));
  const worldRotationDelta = currentRotation.multiply(restRotation.invert());
  const quaternion = roomFrameRotation.clone().invert().multiply(worldRotationDelta).multiply(roomFrameRotation);
  return { position, quaternion };
}

export function applyModelFittingPoses(
  modelRoot: Object3D,
  fittings: readonly FittingPose[],
  modelNodeByFitting: Readonly<Record<string, string>>,
  modelPoseFittingIds: readonly string[],
  restFittings: readonly FittingPose[],
  bindPose: ModelBindPose,
): void {
  const fittingById = new Map(fittings.map((fitting) => [fitting.id, fitting]));
  const restFittingById = new Map(restFittings.map((fitting) => [fitting.id, fitting]));
  restoreModelBindPose(modelRoot, modelNodeByFitting, bindPose);

  for (const fittingId of modelPoseFittingIds) {
    const nodeName = modelNodeByFitting[fittingId];
    if (!nodeName) continue;
    const fitting = fittingById.get(fittingId);
    const restFitting = restFittingById.get(fittingId);
    if (!fitting || !restFitting) throw new Error(`Mapped model fitting is missing its pose or rest pose: ${fittingId}`);
    const modelNode = modelRoot.getObjectByName(nodeName);
    const bind = bindPose.get(nodeName);
    if (!modelNode) throw new Error(`Mapped room model node is missing: ${nodeName}`);
    if (!bind) throw new Error(`Mapped room model bind pose is missing: ${nodeName}`);

    const delta = fittingDelta(fitting, restFitting);
    modelNode.quaternion.copy(delta.quaternion).multiply(bind.quaternion);
    const bindPivotOffset = bind.pivot.clone().multiply(bind.scale).applyQuaternion(bind.quaternion);
    const posedPivotOffset = bind.pivot.clone().multiply(bind.scale).applyQuaternion(modelNode.quaternion);
    modelNode.position.copy(bind.position).add(delta.position).add(bindPivotOffset).sub(posedPivotOffset);
    modelNode.scale.copy(bind.scale);
    modelNode.visible = fitting.visible ?? bind.visible;
    if (bind.matrixAutoUpdate) {
      modelNode.updateMatrix();
    } else {
      modelNode.matrix.compose(modelNode.position, modelNode.quaternion, modelNode.scale);
    }
    modelNode.matrixWorldNeedsUpdate = true;
  }
}

function visibleThroughAncestors(object: Object3D): boolean {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

function bindingOnProxyHit(hitObject: Object3D, byFittingId: ReadonlyMap<string, HitBinding>): HitBinding | null {
  for (let current: Object3D | null = hitObject; current; current = current.parent) {
    const binding = byFittingId.get(current.name);
    if (binding) return binding;
  }
  return null;
}

function isInModel(object: Object3D, modelRoot: Object3D): boolean {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (current === modelRoot) return true;
  }
  return false;
}

function bindingOnModelHit(
  hitObject: Object3D,
  modelRoot: Object3D,
  fittingByNodeName: ReadonlyMap<string, string>,
  byFittingId: ReadonlyMap<string, HitBinding>,
): HitBinding | null {
  for (let current: Object3D | null = hitObject; current; current = current.parent) {
    // A part the model tags with its own fitting answers for it, ahead of the node that carries it.
    const tagged: unknown = current.userData['fitting'];
    const taggedBinding = typeof tagged === 'string' ? byFittingId.get(tagged) : undefined;
    if (taggedBinding) return taggedBinding;
    const fittingId = fittingByNodeName.get(current.name);
    if (fittingId) return byFittingId.get(fittingId) ?? null;
    if (current === modelRoot) break;
  }
  return null;
}

export function hitBindingForRay(
  raycaster: Raycaster,
  root: Object3D,
  bindings: readonly HitBinding[],
  modelRoot: Object3D | null = null,
  modelNodeByFitting: Readonly<Record<string, string>> = {},
  modelProxyFittingIds?: readonly string[],
): HitBinding | null {
  const byFittingId = new Map(bindings.map((binding) => [binding.fittingId, binding]));
  if (!modelRoot) {
    const targets = [...byFittingId.keys()]
      .map((name) => root.getObjectByName(name))
      .filter((node): node is Object3D => node !== undefined && visibleThroughAncestors(node));
    const hit = raycaster.intersectObjects(targets, true).find((intersection) => visibleThroughAncestors(intersection.object));
    return hit ? bindingOnProxyHit(hit.object, byFittingId) : null;
  }

  const fittingByNodeName = new Map<string, string>();
  for (const [fittingId, nodeName] of Object.entries(modelNodeByFitting)) {
    if (!fittingByNodeName.has(nodeName)) fittingByNodeName.set(nodeName, fittingId);
  }
  const modelMeshes: Mesh[] = [];
  modelRoot.traverse((node) => {
    if (node instanceof Mesh && visibleThroughAncestors(node)) modelMeshes.push(node);
  });
  const representedFittings = new Set(modelProxyFittingIds ?? Object.keys(modelNodeByFitting));
  const proxyTargets = [...byFittingId.keys()]
    .filter((fittingId) => !representedFittings.has(fittingId))
    .map((fittingId) => root.getObjectByName(fittingId))
    .filter((node): node is Object3D => node !== undefined && visibleThroughAncestors(node));
  const intersections = raycaster.intersectObjects([...modelMeshes, ...proxyTargets], true);

  for (const intersection of intersections) {
    if (!visibleThroughAncestors(intersection.object)) continue;
    if (isInModel(intersection.object, modelRoot)) {
      const binding = bindingOnModelHit(intersection.object, modelRoot, fittingByNodeName, byFittingId);
      if (binding) return binding;
      continue;
    }
    const binding = bindingOnProxyHit(intersection.object, byFittingId);
    if (binding) return binding;
  }
  return null;
}
