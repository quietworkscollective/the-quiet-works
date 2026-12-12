import { Box3, Color, InstancedMesh, Line, Matrix4, Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, Quaternion, Raycaster, ShaderMaterial, Vector3, type Texture } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { OBJECTS, type ControlId, type ObjectId, type SquareRef, type VerbId } from '../contract.ts';
import type { AtriumView } from '../model.ts';
import { atriumViewId, type AtriumViewId } from '../views.ts';
import { channelTargets, pencilStop, type DirectorInput, type RouteGeometry, type SetPose, type SheetPoint } from './pose.ts';
import type { AtriumRig, Vec3 } from './rig-types.ts';

export type AtriumHitBinding = {
  readonly objectId: ObjectId;
  readonly controlId?: VerbId | 'leave';
  readonly square?: SquareRef;
  /** The verb this part of the fitting stands for, used when the room's state allows it. */
  readonly prefer?: VerbId;
};

const CONTACT_NODES = [
  'GA_PencilShoe', 'GA_KeyExchange', 'GA_KeyTomorrow', 'GA_KeyOfficeReturn', 'GA_OfficeClip',
  'GA_TomorrowHolder', 'GA_Plate', 'GA_ExchangeCard', 'GA_CoverPivot', 'GA_BracketPivot',
  'GA_ArmPivot', 'GA_LeatherFold', 'GA_RepairTagPivot', 'GA_SparePivot', 'GA_BenchClip',
  'GA_Straps', 'GA_Beam_North', 'GA_Column_NW', 'GA_Floor', 'GA_ExitDoor',
] as const;

export interface AtriumBindPose {
  readonly transforms: ReadonlyMap<string, {
    readonly position: Vector3;
    readonly quaternion: Quaternion;
    readonly scale: Vector3;
    readonly matrix: Matrix4;
    readonly matrixAutoUpdate: boolean;
    readonly visible: boolean;
  }>;
}

/** Converts fabrication-export points used by drawn stroke paths into runtime room coordinates. */
export function modelPointToRoom(point: Vec3): [number, number, number] {
  return [point[0], point[2], -point[1]];
}

export function roomVector(point: Vec3): Vector3 {
  return new Vector3(...modelPointToRoom(point));
}

export function rigVector(point: Vec3): Vector3 {
  return new Vector3(...point);
}

/** The view the camera rests at for a room view. */
export function viewIdFor(view: Pick<AtriumView, 'scene'>): AtriumViewId {
  return atriumViewId(view.scene.frame, view.scene.poses);
}

export function runtimeCameraForView(
  rig: AtriumRig,
  view: Pick<AtriumView, 'phase' | 'scene'>,
  phone: boolean,
): { readonly position: Vector3; readonly target: Vector3; readonly fov: number } {
  const id = viewIdFor(view);
  const closeUp = rig.closeUps.find((frame) => frame.id === id);
  if (closeUp) return {
    position: rigVector(closeUp.position),
    target: rigVector(closeUp.target),
    fov: phone ? 38 : 34,
  };
  const station = view.scene.frame.station;
  const stationKey = station === 'inspection-table' ? 'inspectionTable'
    : station === 'low-arm' ? 'lowArm'
      : station === 'repair-anchor' ? 'repairAnchor' : 'bench';
  const pose = rig.cameras[stationKey][phone ? 'phone' : 'desktop'];
  return { position: rigVector(pose.position), target: rigVector(pose.target), fov: pose.fieldOfViewDegrees };
}

/** The scene band is framed by the phone poses at or below this CSS width. */
export const PHONE_FRAME_MAX_WIDTH = 600;

/**
 * The share of the band's height by which a phone's picture is raised clear of its tray. The
 * compact tray covers little of the band and the arrival keeps the table low in it, under the
 * lamp, so the picture is not raised. The camera, the DOM lettering and the tests share the number.
 */
export const PHONE_FRAME_LIFT = 0;

export function frameLiftFor(width: number): number {
  return width <= PHONE_FRAME_MAX_WIDTH ? PHONE_FRAME_LIFT : 0;
}

/** Raises the picture inside its band without changing the pose or the field of view. */
export function applyFrameLift(camera: PerspectiveCamera, width: number, height: number): void {
  const lift = frameLiftFor(width);
  if (lift > 0 && width > 0 && height > 0) camera.setViewOffset(width, height, 0, Math.round(height * lift), width, height);
  else camera.clearViewOffset();
}

export type FramePoint = { readonly left: number; readonly top: number };

/**
 * Projects fabrication-space rig points through the frame the scene shows for this view, as
 * percentages of the scene band. DOM lettering and line controls use it to stay on their fittings
 * at every station and band size. A point behind the camera has no position.
 */
export function frameProjector(
  rig: AtriumRig,
  view: Pick<AtriumView, 'phase' | 'scene'>,
  width: number,
  height: number,
): (point: Vec3) => FramePoint | null {
  if (!(width > 0) || !(height > 0)) return () => null;
  const frame = runtimeCameraForView(rig, view, width <= PHONE_FRAME_MAX_WIDTH);
  const camera = new PerspectiveCamera(frame.fov, width / height, 0.1, 60);
  camera.position.copy(frame.position);
  camera.lookAt(frame.target);
  applyFrameLift(camera, width, height);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const forward = frame.target.clone().sub(frame.position);
  return (point) => {
    const room = roomVector(point);
    if (room.clone().sub(frame.position).dot(forward) <= 0) return null;
    const projected = room.project(camera);
    return { left: (projected.x + 1) * 50, top: (1 - projected.y) * 50 };
  };
}

/**
 * Where each drawn leg's line control stands along its stroke, as a share of the stroke's length.
 * The second and third legs meet at one key and a low frame draws them close together: off their
 * middles, the three controls stand clear of one another in every table frame.
 */
export const LINE_CONTROL_SHARE: Readonly<Record<1 | 2 | 3, number>> = { 1: 0.5, 2: 0.72, 3: 0.6 };

/** The point halfway along a drawn stroke by length, in fabrication space. */
export function strokeMidpoint(points: readonly Vec3[]): Vec3 | null {
  return strokePoint(points, 0.5);
}

/** The point this share of the way along a drawn stroke by length, in fabrication space. */
export function strokePoint(points: readonly Vec3[], share: number): Vec3 | null {
  const first = points[0];
  if (!first) return null;
  const segments: { readonly from: Vec3; readonly to: Vec3; readonly length: number }[] = [];
  let previous = first;
  for (const point of points.slice(1)) {
    segments.push({ from: previous, to: point, length: Math.hypot(point[0] - previous[0], point[1] - previous[1], point[2] - previous[2]) });
    previous = point;
  }
  let remaining = segments.reduce((total, segment) => total + segment.length, 0) * Math.min(1, Math.max(0, share));
  for (const { from, to, length } of segments) {
    if (remaining <= length && length > 0) {
      const t = remaining / length;
      return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
    }
    remaining -= length;
  }
  return first;
}

export function representativeSquare(rig: AtriumRig): SquareRef {
  return rig.instances.representativeSquare;
}

export function supportForSquare(rig: AtriumRig, square: SquareRef): { readonly beam: string; readonly column: string; readonly foot: string; readonly strapInstanceId: number } | null {
  const squaresPerRow = rig.instances.supportMap.squareRowsPerCell * rig.instances.supportMap.squareColumnsPerCell;
  const row = Math.floor(square.instanceId / squaresPerRow);
  const localColumn = square.instanceId % squaresPerRow;
  const globalColumn = square.batch === 'GA_Squares_B' ? localColumn + squaresPerRow : localColumn;
  const cellRow = Math.floor(row / rig.instances.supportMap.squareRowsPerCell);
  const cellColumn = Math.floor(globalColumn / rig.instances.supportMap.squareColumnsPerCell);
  return rig.instances.supportMap.cells[cellRow]?.[cellColumn] ?? null;
}

const PIVOT_ANGLES: Readonly<Record<string, number>> = {
  GA_CoverPivot: -1.3,
  GA_BracketPivot: 1.05,
  GA_ArmPivot: -0.42,
  GA_LeatherFold: -0.92,
  GA_RepairTagPivot: -1.05,
  GA_SparePivot: 2.3,
};

function axisVector(axis: 'X' | 'Y' | 'Z'): Vector3 {
  if (axis === 'X') return new Vector3(1, 0, 0);
  if (axis === 'Y') return new Vector3(0, 0, -1);
  return new Vector3(0, 1, 0);
}

function rigPoseNames(rig: AtriumRig): Set<string> {
  return new Set([...rig.modelNodes.required, ...Object.keys(rig.pivots), ...Object.values(rig.anchors).map((anchor) => anchor.parent), ...CONTACT_NODES]);
}

const STRUCTURE_TARGETS: ReadonlySet<string> = new Set(['GA_Floor', 'GA_Straps', 'GA_Beam_East', 'GA_Column_NE', 'GA_ExitDoor', 'GA_Table']);
const ROOM_CONTROLS: ReadonlySet<string> = new Set(['objects', 'hint', 'archive', 'more-actions', 'close', 'retry-3d', 'back-to-table']);

/**
 * The model node a control touches: the key, the pencil shoe, the door, or the selected fitting. A
 * room control (Objects, Hint, a station) and a structural surface touch no fitting.
 */
export function contactNodeName(view: Pick<AtriumView, 'scene'>, control?: ControlId | null): string | null {
  if (!control || !view.scene.contact) return null;
  if (control === 'dest-exchange') return 'GA_KeyExchange';
  if (control === 'dest-tomorrow') return 'GA_KeyTomorrow';
  if (control === 'dest-office-return') return 'GA_KeyOfficeReturn';
  if (control === 'leave') return 'GA_ExitDoor';
  if (control === 'trace-return' || control === 'trace-again') return 'GA_PencilShoe';
  if (ROOM_CONTROLS.has(control) || control.startsWith('station-') || control.startsWith('found-') || control.startsWith('read-line-')) return null;
  const target = OBJECTS.find((object) => object.id === view.scene.selectedObject)?.target;
  return target && !STRUCTURE_TARGETS.has(target) && target !== 'A_SquareAboveTable' ? target : null;
}

/**
 * Materials that take no baked light: lettering and drawn lines (hundreds of tiny charts that would
 * starve the atlas), glowing glass and leaves. They are lit by the runtime lamps alone.
 */
const UNBAKED_MATERIALS: ReadonlySet<string> = new Set([
  'GA Ink', 'GA Stone Joint', 'GA Lamp Glow', 'GA Lamp Lining', 'GA Night Glass', 'GA Pilot', 'GA Thread Blue', 'GA Leaves', 'GA Leaves Light',
]);

/**
 * Surfaces drawn as their own light, unlit: a bulb, a lamp shade (a near-black body, a rim and a
 * lining whose brightness is carried by vertex tone) and the night glass of a window, whose tone
 * fades its moon glow to nothing before the frame. None is a lit surface for the bake to read.
 */
const SELF_LIT_MATERIALS: ReadonlySet<string> = new Set(['GA Lamp Glow', 'GA Lamp Lining', 'GA Night Glass']);

/**
 * The two shared atlases the model's baked surfaces wear, by the material that names each: the
 * fittings under the lamps, and the hall round them. The maps are files beside the model (the bake
 * runner takes a model with no image in it); each baked face carries its place in its atlas as the
 * attribute `_atlas`, with the origin at the image's lower left.
 */
export const ATLAS_BY_MATERIAL: Readonly<Record<string, AtlasId>> = { 'GA Atlas Fittings': 'fittings', 'GA Atlas Hall': 'hall' };
export type AtlasId = 'fittings' | 'hall';
export interface AtlasMaps {
  readonly base?: Texture | undefined;
  /** Occlusion, roughness and metal, packed red, green, blue. */
  readonly orm?: Texture | undefined;
}

/**
 * Moves each baked face's chart onto the texture coordinate. A face in a plain material keeps no
 * chart at all, so every mesh of one material has the same attributes and the static ones merge.
 */
export function adoptAtlasCharts(root: Object3D): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh) || Array.isArray(node.material)) return;
    const chart = node.geometry.getAttribute('_atlas');
    if (!chart) return;
    node.geometry.deleteAttribute('_atlas');
    if (ATLAS_BY_MATERIAL[node.material.name]) node.geometry.setAttribute('uv', chart);
  });
}

/** Puts an atlas's maps on every material that wears it. Without its maps a material keeps its flat grey. */
export function bindAtlas(root: Object3D, atlas: AtlasId, maps: AtlasMaps): void {
  const done = new Set<Material>();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || Array.isArray(node.material) || done.has(node.material)) return;
    const material = node.material;
    if (ATLAS_BY_MATERIAL[material.name] !== atlas || !(material instanceof MeshStandardMaterial)) return;
    done.add(material);
    if (maps.base) {
      material.map = maps.base;
      material.color.set('#ffffff');
    }
    if (maps.orm) {
      material.aoMap = maps.orm;
      material.roughnessMap = maps.orm;
      material.metalnessMap = maps.orm;
      material.roughness = 1;
      material.metalness = 1;
    }
    material.needsUpdate = true;
  });
}

function markUnbakedMeshes(root: Object3D): void {
  const glows = new Map<Material, MeshBasicMaterial>();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || Array.isArray(node.material)) return;
    if (UNBAKED_MATERIALS.has(node.material.name)) node.userData['bake'] = 'dynamic';
    // Lamp glass is drawn as its own light: an unlit colour above white, which the finishing stack
    // blooms. It is no surface for the bake, which would otherwise read it as a second lamp.
    if (SELF_LIT_MATERIALS.has(node.material.name) && node.material instanceof MeshStandardMaterial) {
      const source = node.material;
      const glow = glows.get(source) ?? new MeshBasicMaterial({
        // A shade's lining is seen from inside the bell: it keeps the model's two-sided faces.
        name: source.name, color: source.emissive.clone().multiplyScalar(source.emissiveIntensity), vertexColors: source.vertexColors, side: source.side,
      });
      glows.set(source, glow);
      node.material = glow;
      source.dispose();
    }
  });
}

export function mergeStaticMeshesByMaterial(root: Object3D, rig: AtriumRig): void {
  root.updateMatrixWorld(true);
  const preserved = new Set<Object3D>();
  for (const name of rigPoseNames(rig)) {
    if (name === rig.modelNodes.root) continue;
    const node = root.getObjectByName(name);
    if (!node) continue;
    for (let parent: Object3D | null = node; parent && parent !== root.parent; parent = parent.parent) preserved.add(parent);
    node.traverse((child) => preserved.add(child));
  }
  const inverseRoot = root.matrixWorld.clone().invert();
  const groups = new Map<Material, Mesh[]>();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || preserved.has(node) || (node.userData['bake'] === 'dynamic' && !UNBAKED_MATERIALS.has((node.material as Material).name))
      || Array.isArray(node.material) || node.material.transparent || node.material.opacity < 1) return;
    const meshes = groups.get(node.material) ?? [];
    meshes.push(node);
    groups.set(node.material, meshes);
  });
  for (const [material, meshes] of groups) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((mesh) => {
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(inverseRoot.clone().multiply(mesh.matrixWorld));
      return geometry;
    });
    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    if (!merged) continue;
    const combined = new Mesh(merged, material);
    combined.name = 'GA_MergedStatic';
    combined.userData['bake'] = UNBAKED_MATERIALS.has(material.name) ? 'dynamic' : 'static';
    root.add(combined);
    for (const mesh of meshes) mesh.visible = false;
  }
}

function capturePose(root: Object3D, rig: AtriumRig): AtriumBindPose {
  const transforms = new Map<string, {
    position: Vector3;
    quaternion: Quaternion;
    scale: Vector3;
    matrix: Matrix4;
    matrixAutoUpdate: boolean;
    visible: boolean;
  }>();
  for (const name of rigPoseNames(rig)) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    transforms.set(name, {
      position: node.position.clone(),
      quaternion: node.quaternion.clone(),
      scale: node.scale.clone(),
      matrix: node.matrix.clone(),
      matrixAutoUpdate: node.matrixAutoUpdate,
      visible: node.visible,
    });
  }
  return { transforms };
}

function restorePose(root: Object3D, pose: AtriumBindPose): void {
  for (const [name, transform] of pose.transforms) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    node.matrixAutoUpdate = transform.matrixAutoUpdate;
    node.position.copy(transform.position);
    node.quaternion.copy(transform.quaternion);
    node.scale.copy(transform.scale);
    node.matrix.copy(transform.matrix);
    if (node.matrixAutoUpdate) node.updateMatrix();
    node.visible = transform.visible;
    node.matrixWorldNeedsUpdate = true;
  }
}

/** Where the pencil parks before a trace: beside the Office mark, on the sheet. */
const PENCIL_PARK_OFFSET: SheetPoint = [0.3, 0];

/** The sheet's route as the pose director reads it. */
export function routeGeometry(rig: AtriumRig): RouteGeometry {
  const leg = (name: string): SheetPoint[] => (rig.strokePaths[name]?.points ?? []).map((point) => [point[0], point[1]] as const);
  const lines = { 1: leg('line1'), 2: leg('line2'), 3: leg('line3') };
  const start = lines[1][0] ?? [0, 0];
  return { parked: [start[0] + PENCIL_PARK_OFFSET[0], start[1] + PENCIL_PARK_OFFSET[1]], lines };
}

export function directorInput(view: Pick<AtriumView, 'phase' | 'scene'>, control?: ControlId | null): DirectorInput {
  const contact = view.scene.contact;
  return {
    phase: view.phase,
    poses: view.scene.poses,
    contact: contact?.contact ?? null,
    contactSerial: view.scene.contactSerial,
    contactNode: contactNodeName(view, control),
    square: view.scene.square ? `${view.scene.square.batch}:${view.scene.square.instanceId}` : null,
  };
}

/** The pose a view rests at, with nothing in motion. */
export function settledSetPose(rig: AtriumRig, view: Pick<AtriumView, 'phase' | 'scene'>): SetPose {
  const legs = view.scene.lines;
  return {
    channels: channelTargets({ phase: view.phase, poses: view.scene.poses }),
    pencil: pencilStop(routeGeometry(rig), view.phase),
    drawn: [legs.includes(1) ? 1 : 0, legs.includes(2) ? 1 : 0, legs.includes(3) ? 1 : 0],
    press: null,
    nudge: null,
    support: 1,
  };
}

/** How far a held key or fitting goes down, a touched one hops, and a refused one rattles, metres. */
const PRESS_DEPTH = 0.004;
const NUDGE_HOP = 0.005;
const NUDGE_RATTLE = 0.006;
/** The ticket rises this far out of its holder; the memo slides this far out from under its clip. */
const TICKET_RISE = 0.05;
const MEMO_SLIDE = 0.04;

const PIVOT_CHANNELS: readonly (readonly [string, keyof SetPose['channels']])[] = [
  ['GA_CoverPivot', 'cover'], ['GA_BracketPivot', 'bracket'], ['GA_ArmPivot', 'arm'],
  ['GA_LeatherFold', 'leather'], ['GA_RepairTagPivot', 'tag'], ['GA_SparePivot', 'spare'],
];

export function applyAtriumPose(root: Object3D, rig: AtriumRig, pose: AtriumBindPose, view: Pick<AtriumView, 'phase' | 'scene'>, set: SetPose = settledSetPose(rig, view)): void {
  restorePose(root, pose);
  const channels = set.channels;
  for (const [name, channel] of PIVOT_CHANNELS) {
    const value = channels[channel];
    if (value === 0) continue;
    const node = root.getObjectByName(name);
    const angle = PIVOT_ANGLES[name];
    if (!node || angle === undefined) continue;
    const axis = rig.pivots[name]?.axis ?? 'X';
    node.quaternion.multiply(new Quaternion().setFromAxisAngle(axisVector(axis), angle * value));
    node.matrixWorldNeedsUpdate = true;
  }
  const reveal = view.phase === 'returned';
  for (const [name, visible] of [
    ['GA_Felt', channels.cover > 0],
    ['GA_SupportSection', channels.cover > 0 || channels.bracket > 0],
    ['GA_BracketSheet', channels.bracket > 0],
    ['GA_ShimHighlight', reveal],
    ['GA_TicketSlip', channels.ticket > 0],
    ['GA_MemoSlip', true],
  ] as const) {
    const node = root.getObjectByName(name);
    if (node) node.visible = visible;
  }
  const ticket = root.getObjectByName('GA_TicketSlip');
  if (ticket) ticket.position.y -= TICKET_RISE * (1 - channels.ticket);
  const memo = root.getObjectByName('GA_MemoSlip');
  if (memo) memo.position.z += MEMO_SLIDE * channels.memo;
  const shoe = root.getObjectByName('GA_PencilShoe');
  const mark = routeGeometry(rig).lines[1][0];
  if (shoe && mark) {
    // Fabrication [x, y] on the sheet is the model's [x, -z].
    shoe.position.x += set.pencil[0] - mark[0];
    shoe.position.z -= set.pencil[1] - mark[1];
  }
  if (set.press) {
    const node = root.getObjectByName(set.press.node);
    if (node) {
      node.position.y -= PRESS_DEPTH * set.press.depth;
      node.userData['atriumContact'] = 'pressed';
    }
  }
  if (set.nudge) {
    const node = root.getObjectByName(set.nudge.node);
    if (node) {
      if (set.nudge.refused) node.position.x += NUDGE_RATTLE * set.nudge.amount;
      else node.position.y += NUDGE_HOP * set.nudge.amount;
      node.userData['atriumContact'] = set.nudge.refused ? 'stop' : 'released';
    }
  }
  markSelectedSquare(root, view.scene.square);
  root.updateMatrixWorld(true);
}

/** A steady tone for one plate, so the roof reads as many hung squares and not one sheet. */
function plateTone(index: number): number {
  const mixed = Math.imul(index + 1, 2654435761) >>> 0;
  return 0.8 + ((mixed % 1000) / 1000) * 0.3;
}

/**
 * Lays the roof out from the rig: each batch node receives one InstancedMesh of its prototype,
 * with the instance order the support map and the picking use. The prototypes themselves are
 * hidden. A model without batch data (a test fixture) is left as it is.
 */
export function buildInstanceBatches(root: Object3D, rig: AtriumRig): void {
  const batches = rig.instances.batches ?? [];
  const prototypes = rig.instances.prototypes ?? {};
  const gridPositions = new Map<string, Vector3[]>();
  for (const batch of batches) {
    if (batch.layout.shape !== 'grid' || !batch.layout.origin || !batch.layout.step) continue;
    const { origin, step } = batch.layout;
    const columns = batch.layout.columns ?? 1;
    gridPositions.set(batch.name, Array.from({ length: batch.count }, (_, id) => {
      const row = Math.floor(id / columns);
      const column = id % columns;
      return roomVector([origin[0] + column * step[0], origin[1] + row * step[1], origin[2]]);
    }));
  }
  for (const batch of batches) {
    const holder = root.getObjectByName(batch.name);
    const prototypeName = prototypes[batch.prototype]?.node;
    const prototype = prototypeName ? root.getObjectByName(prototypeName) : null;
    if (!holder || !(prototype instanceof Mesh) || Array.isArray(prototype.material)) continue;
    const positions = batch.layout.shape === 'grid'
      ? gridPositions.get(batch.name) ?? []
      : (batch.layout.baseBatches ?? []).flatMap((base) => (gridPositions.get(base) ?? []).flatMap((square) => (
        (batch.layout.offsets ?? []).map((offset) => square.clone().add(new Vector3(offset[0], offset[2], -offset[1])))
      )));
    if (positions.length !== batch.count) throw new Error(`Great Atrium batch ${batch.name} does not match its rig layout`);
    const instances = new InstancedMesh(prototype.geometry, prototype.material, batch.count);
    instances.name = `${batch.name}_Instances`;
    instances.userData['bake'] = 'dynamic';
    const matrix = new Matrix4();
    const tone = new Color();
    const squares = batch.name.startsWith('GA_Squares_');
    positions.forEach((position, id) => {
      instances.setMatrixAt(id, matrix.makeTranslation(position.x, position.y, position.z));
      if (squares) instances.setColorAt(id, tone.setScalar(plateTone(id)));
    });
    instances.instanceMatrix.needsUpdate = true;
    if (instances.instanceColor) instances.instanceColor.needsUpdate = true;
    instances.computeBoundingSphere();
    instances.computeBoundingBox();
    holder.add(instances);
    prototype.visible = false;
  }
}

/** Brightens the selected plate and returns the last one to its own tone. */
export function markSelectedSquare(root: Object3D, square: SquareRef | null | undefined): void {
  for (const batchName of ['GA_Squares_A', 'GA_Squares_B'] as const) {
    const instances = root.getObjectByName(`${batchName}_Instances`);
    if (!(instances instanceof InstancedMesh) || !instances.instanceColor) continue;
    const previous = instances.userData['atriumSelected'];
    const next = square?.batch === batchName ? square.instanceId : undefined;
    if (previous === next) continue;
    const tone = new Color();
    if (typeof previous === 'number') instances.setColorAt(previous, tone.setScalar(plateTone(previous)));
    if (next !== undefined) instances.setColorAt(next, tone.setRGB(2.6, 2.1, 1.3));
    instances.userData['atriumSelected'] = next;
    instances.instanceColor.needsUpdate = true;
  }
}

/** Validate rig bindings and capture model-space transforms before applying the visit pose. */
export function prepareRoomModel(root: Object3D, rig: AtriumRig, view: AtriumView): AtriumBindPose {
  for (const name of rig.modelNodes.required) {
    if (!root.getObjectByName(name)) throw new Error(`Great Atrium model node is missing: ${name}`);
  }
  root.updateMatrixWorld(true);
  buildInstanceBatches(root, rig);
  markUnbakedMeshes(root);
  mergeStaticMeshesByMaterial(root, rig);
  const pose = capturePose(root, rig);
  applyAtriumPose(root, rig, pose, view);
  return pose;
}

/**
 * The fittings a pointer answers, by the model node that carries them. The table, the sheet, the
 * floor, the walls, the bench seat and the iron frame are furniture and structure: a tap on them
 * does nothing in the scene, and they stay reachable from the Objects list.
 */
const OBJECT_BY_NODE: Readonly<Record<string, ObjectId>> = {
  GA_OfficeClip: 'office-inspection', GA_MemoSlip: 'office-inspection',
  GA_ExchangeCard: 'exchange-connection-card', GA_Plate: 'desk-plate',
  GA_TomorrowHolder: 'tomorrow-dispatch', GA_TicketSlip: 'tomorrow-dispatch',
  GA_CoverPivot: 'hinged-cover', GA_Catch: 'hinged-cover', GA_BracketPivot: 'bracket',
  GA_BracketSheet: 'bracket', GA_ArmPivot: 'low-arm', GA_LeatherFold: 'low-arm', GA_Ledger: 'low-arm',
  GA_RepairTagPivot: 'repair-tag', GA_BlueStitch: 'repair-tag', GA_SparePivot: 'repair-tag',
  GA_InstalledShim: 'repair-tag', GA_BenchClip: 'bench-note', GA_BenchPage: 'bench-note',
};

/** A part of a fitting that stands for one of its later verbs. */
const PREFERRED_VERB: Readonly<Record<string, VerbId>> = {
  GA_LeatherFold: 'rub-leather', GA_Ledger: 'read-ledger', GA_SparePivot: 'turn-spare',
  GA_BlueStitch: 'turn-spare', GA_BracketSheet: 'read-support-section', GA_InstalledShim: 'examine-packing-shim',
};

/** The nodes that take a fitting's outline, by the hotspot the scene reports for it. */
export const HOTSPOT_NODES: Readonly<Record<string, readonly string[]>> = {
  'trace-return': ['GA_PencilShoe'], 'trace-again': ['GA_PencilShoe'],
  'dest-exchange': ['GA_KeyExchange'], 'dest-tomorrow': ['GA_KeyTomorrow'], 'dest-office-return': ['GA_KeyOfficeReturn'],
  leave: ['GA_ExitLeaf_L', 'GA_ExitLeaf_R'],
  'office-inspection': ['GA_OfficeClip', 'GA_MemoSlip'], 'tomorrow-dispatch': ['GA_TomorrowHolder', 'GA_TicketSlip'],
  'desk-plate': ['GA_Plate'], 'exchange-connection-card': ['GA_ExchangeCard'], 'hinged-cover': ['GA_CoverPivot'],
  bracket: ['GA_BracketPivot'], 'low-arm': ['GA_ArmPivot'], 'repair-tag': ['GA_RepairTagPivot'],
  'bench-note': ['GA_BenchClip', 'GA_BenchPage'],
};

/** The name a hit goes by on the scene's host element and in its outline. */
export function hotspotId(binding: AtriumHitBinding): string {
  return binding.controlId ?? binding.objectId;
}

function destinationControl(name: string, view: Pick<AtriumView, 'phase'>): VerbId | 'leave' | undefined {
  if (name === 'GA_ExitDoor' || name === 'GA_ExitLeaf_L' || name === 'GA_ExitLeaf_R') return 'leave';
  if (name === 'GA_KeyExchange') return 'dest-exchange';
  if (name === 'GA_KeyTomorrow') return 'dest-tomorrow';
  if (name === 'GA_KeyOfficeReturn') return 'dest-office-return';
  if (name === 'GA_PencilShoe') return view.phase === 'returned' ? 'trace-again' : 'trace-return';
  return undefined;
}

export function hitBindingForObject(
  hit: Object3D,
  root: Object3D,
  view: Pick<AtriumView, 'phase'>,
  instanceId?: number,
): AtriumHitBinding | null {
  for (let node: Object3D | null = hit; node && node !== root.parent; node = node.parent) {
    if (node.userData['atriumControl'] && typeof node.userData['atriumControl'] === 'string') {
      const controlId = node.userData['atriumControl'] as VerbId;
      return { objectId: 'drawing', controlId };
    }
    if (node.name === 'GA_Squares_A' || node.name === 'GA_Squares_B') {
      if (instanceId === undefined) return null;
      return {
        objectId: 'square',
        square: { batch: node.name, instanceId },
      };
    }
    const controlId = destinationControl(node.name, view);
    if (controlId) return { objectId: controlId === 'leave' ? 'interior-door' : 'drawing', controlId };
    const objectId = OBJECT_BY_NODE[node.name];
    if (objectId) {
      const prefer = PREFERRED_VERB[node.name];
      return prefer ? { objectId, prefer } : { objectId };
    }
  }
  return null;
}

function shownThroughAncestors(node: Object3D): boolean {
  for (let current: Object3D | null = node; current; current = current.parent) if (!current.visible) return false;
  return true;
}

/**
 * The fitting under a ray, or none. The nearest surface decides: a wall, the floor or the table in
 * front of a fitting ends the ray, so nothing is tapped through furniture. Glass and drawn outlines
 * are seen through. `extra` holds scene objects outside the model, such as the drawn strokes.
 */
export function sceneHitForRay(raycaster: Raycaster, root: Object3D, extra: readonly Object3D[], view: Pick<AtriumView, 'phase'>): AtriumHitBinding | null {
  const targets: Object3D[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh && shownThroughAncestors(node) && !node.name.startsWith('GA_Rivets')) targets.push(node);
  });
  for (const object of extra) {
    object.traverse((node) => {
      if ((node instanceof Line || node instanceof Mesh) && shownThroughAncestors(node)) targets.push(node);
    });
  }
  // A drawn stroke answers within a hand's width of its ink, so it can be met before a key or the
  // pencil standing on it: the stroke is kept back, and a fitting met before the sheet wins.
  let stroke: AtriumHitBinding | null = null;
  for (const hit of raycaster.intersectObjects(targets, false)) {
    const binding = hitBindingForObject(hit.object, root, view, hit.instanceId);
    if (binding && hit.object instanceof Line) {
      stroke ??= binding;
      continue;
    }
    if (binding) return binding;
    const material = (hit.object as Mesh).material;
    const clear = !Array.isArray(material) && (material.transparent || material instanceof ShaderMaterial);
    if (!clear) return stroke;
  }
  return stroke;
}

/** Every mesh of a fitting's nodes that takes its outline: its solid parts, not its lettering. */
export function hotspotMeshes(root: Object3D, nodeNames: readonly string[]): Mesh[] {
  const meshes: Mesh[] = [];
  for (const name of nodeNames) {
    root.getObjectByName(name)?.traverse((part) => {
      if (!(part instanceof Mesh) || Array.isArray(part.material) || part instanceof InstancedMesh) return;
      if (part.material instanceof ShaderMaterial || UNBAKED_MATERIALS.has(part.material.name) || !shownThroughAncestors(part)) return;
      meshes.push(part);
    });
  }
  return meshes;
}

export function supportPathBounds(root: Object3D, path: ReturnType<typeof supportForSquare>): Box3 | null {
  if (!path) return null;
  const points = supportPathPoints(root, path);
  if (points.length === 0) return null;
  return new Box3().setFromPoints(points);
}

export function supportPathPoints(root: Object3D, path: ReturnType<typeof supportForSquare>): Vector3[] {
  if (!path) return [];
  const points: Vector3[] = [];
  for (const name of [path.beam, path.column, path.foot]) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    const bounds = new Box3().setFromObject(node);
    if (!bounds.isEmpty()) points.push(bounds.getCenter(new Vector3()));
  }
  return points;
}

export function applyCameraPose(
  camera: { position: Vector3; fov: number; lookAt(target: Vector3): void; updateProjectionMatrix(): void },
  rig: AtriumRig,
  view: AtriumView,
  phone: boolean,
  band?: { readonly width: number; readonly height: number },
): void {
  const frame = runtimeCameraForView(rig, view, phone);
  camera.position.copy(frame.position);
  camera.fov = frame.fov;
  camera.lookAt(frame.target);
  if (band && camera instanceof PerspectiveCamera) applyFrameLift(camera, band.width, band.height);
  camera.updateProjectionMatrix();
}

export function frameObjectId(view: AtriumView): ObjectId {
  return OBJECTS.find((object) => object.id === view.scene.frame.object)?.id ?? view.selectedObject;
}

export function cameraBasisFromRig(pose: { readonly position: Vec3; readonly target: Vec3 }): { readonly forward: Vector3; readonly yaw: number; readonly pitch: number } {
  const direction = rigVector(pose.target).sub(rigVector(pose.position)).normalize();
  return {
    forward: direction,
    yaw: Math.atan2(direction.x, direction.z),
    pitch: Math.asin(Math.max(-1, Math.min(1, direction.y))),
  };
}
