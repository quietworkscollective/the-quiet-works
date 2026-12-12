import { BufferGeometry, Color, DataTexture, DoubleSide, Material, Mesh, MeshStandardMaterial, Object3D, Quaternion, Raycaster, ShaderMaterial, Vector3 as ThreeVector3 } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import dracoDecoderSource from 'three/addons/libs/draco/gltf/draco_decoder.js?raw';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlbLoader } from '../../assets/gltf.ts';
import { transformGeometry } from '../../baked/contract.ts';
import { OUTLINE_LIVE_BOUNCE } from './lighting.ts';
import { GLOW_NODES, hotspotForNode, isLiveOutlineNode, MOVING_NODES } from './nodes.ts';
import { armPose, boatPose, CLOTH_LIFT_RADIANS, leafX, LID_OPEN_RADIANS, shoeOffset, type LinePose, type SetPose } from './pose.ts';
import { STAGE_DATA } from './stage.ts';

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
 * map through a blob: URL, which production refuses, leaving every atlas texture bare white. The
 * shared loader decodes them through an <img> instead (see assets/gltf.ts).
 */
export function parseRoomModel(buffer: ArrayBuffer, draco: DRACOLoader): Promise<GLTF> {
  return createGlbLoader().setDRACOLoader(draco).parseAsync(buffer, '');
}

function attributeLayout(geometry: BufferGeometry): string {
  const attributes = Object.keys(geometry.attributes).sort().map((name) => {
    const attribute = geometry.getAttribute(name);
    return `${name}:${attribute.itemSize}:${attribute.normalized}`;
  });
  return `${attributes.join('|')}|index:${geometry.index !== null}`;
}

function underLiveNode(node: Object3D, root: Object3D): boolean {
  for (let current: Object3D | null = node; current && current !== root.parent; current = current.parent) {
    if (current.userData['bake'] === 'dynamic') return true;
  }
  return false;
}

/**
 * The loader swaps a node's spaces for underscores; the authored name is kept beside it. Restores
 * the authored names, and marks every live node so the static merge and the light bake leave it.
 */
export function nameRoomNodes(root: Object3D): void {
  root.traverse((node) => {
    const authored: unknown = node.userData['name'];
    if (typeof authored === 'string') node.name = authored;
    if (isLiveOutlineNode(node.name)) node.userData['bake'] = 'dynamic';
  });
}

/** Joins the opaque static meshes that share a material into one draw each. Live nodes stay as they are. */
export function mergeStaticMeshesByMaterial(root: Object3D): void {
  root.updateMatrixWorld(true);
  const inverseRoot = root.matrixWorld.clone().invert();
  const groups = new Map<Material, Map<string, { material: Material; sources: Mesh[]; parts: BufferGeometry[] }>>();

  root.traverse((node) => {
    if (!(node instanceof Mesh) || underLiveNode(node, root)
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
      const merged = group.parts.length < 2 ? null : mergeGeometries(group.parts, false);
      const firstSource = group.sources.at(0);
      if (!merged || !firstSource) {
        for (const part of group.parts) part.dispose();
        merged?.dispose();
        continue;
      }
      const mesh = new Mesh(merged, group.material);
      mesh.name = `annex-static-${mergedMeshes.length}`;
      mergedMeshes.push(mesh);
      for (const source of group.sources) {
        // A static mesh that carries live children stays as their parent, without its own geometry.
        if (source.children.length > 0) {
          const holder = new Object3D();
          holder.name = source.name;
          holder.position.copy(source.position);
          holder.quaternion.copy(source.quaternion);
          holder.scale.copy(source.scale);
          for (const child of [...source.children]) holder.add(child);
          source.parent?.add(holder);
        }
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

const WAX_VERTEX = `
  varying vec2 vPath;
  varying vec3 vLocal;
  void main() {
    vPath = uv;
    vLocal = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** A wax stroke: shown up to `draw` along its path, and gone where the wiper has passed. */
const WAX_FRAGMENT = `
  uniform vec3 colour;
  uniform float draw;
  uniform float wipeAt;
  uniform float wipeSide;
  uniform float wiping;
  uniform float haze;
  varying vec2 vPath;
  varying vec3 vLocal;
  float grain(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    if (haze < 0.5 && vPath.x > draw) discard;
    if (wiping > 0.5 && wipeSide * vLocal.x < wipeSide * wipeAt) discard;
    if (haze > 0.5) {
      // Wax dust left by the pencil: a thin uneven bloom on the glass, heaviest near the middle.
      vec2 cell = floor(vPath * 90.0);
      float speck = mix(grain(cell), grain(cell * 0.37 + 4.0), 0.5);
      float edge = smoothstep(0.0, 0.22, vPath.x) * smoothstep(1.0, 0.78, vPath.x) * smoothstep(0.0, 0.22, vPath.y) * smoothstep(1.0, 0.78, vPath.y);
      gl_FragColor = vec4(colour, draw * edge * (0.05 + 0.10 * speck));
    } else {
      gl_FragColor = vec4(colour, 1.0);
    }
  }`;

export interface WaxUniforms {
  readonly draw: { value: number };
  readonly wipeAt: { value: number };
  readonly wipeSide: { value: number };
  readonly wiping: { value: number };
}

export function createWaxMaterial(haze: boolean): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: WAX_VERTEX,
    fragmentShader: WAX_FRAGMENT,
    transparent: haze,
    depthWrite: !haze,
    side: DoubleSide,
    uniforms: {
      // A pale grease pencil: the glass is dark, so the stroke reads light on it, short of glowing.
      colour: { value: new Color(haze ? '#8f897b' : '#6d685d') },
      draw: { value: 0 }, wipeAt: { value: 0 }, wipeSide: { value: 1 }, wiping: { value: 0 }, haze: { value: haze ? 1 : 0 },
    },
  });
}

interface Rest { readonly position: ThreeVector3; readonly quaternion: Quaternion }

export interface RoomSet {
  readonly root: Object3D;
  readonly nodes: ReadonlyMap<string, Object3D>;
  readonly rest: ReadonlyMap<string, Rest>;
  readonly wax: ReadonlyMap<string, ShaderMaterial>;
  /** Materials and textures this set made for itself and must release. */
  readonly owned: readonly { dispose(): void }[];
}

const WAX_NODES: readonly string[] = ['WaxLine_TinA', 'WaxLine_Wingnut', 'WaxLine_TinB', 'WaxLine_Service', 'GlassHaze_Left', 'GlassHaze_Right'];

/** Names the loaded model's nodes, joins its static meshes, and readies the nodes the scene moves. */
export function prepareRoomSet(root: Object3D): RoomSet {
  nameRoomNodes(root);
  mergeStaticMeshesByMaterial(root);
  const nodes = new Map<string, Object3D>();
  const rest = new Map<string, Rest>();
  const wax = new Map<string, ShaderMaterial>();
  for (const name of [...MOVING_NODES, ...GLOW_NODES]) {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`The room model has no node named ${name}`);
    nodes.set(name, node);
    rest.set(name, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  // Live fittings take an even share of the room's bounced light in place of the bake's lightmap:
  // one texel holding the bounce's colour, read through the first texture coordinates.
  const tint = new Color(OUTLINE_LIVE_BOUNCE.colour);
  const bounce = new DataTexture(new Uint8Array([Math.round(tint.r * 255), Math.round(tint.g * 255), Math.round(tint.b * 255), 255]), 1, 1);
  bounce.channel = 0;
  bounce.needsUpdate = true;
  const lit = new Map<Material, Material>();
  root.traverse((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || part.material.transparent || !underLiveNode(part, root)) return;
    if (part.material.emissiveIntensity > 0 && part.material.emissive.getHex() !== 0) return;
    let own = lit.get(part.material);
    if (!own) {
      const copy = part.material.clone();
      copy.lightMap = bounce;
      copy.lightMapIntensity = OUTLINE_LIVE_BOUNCE.intensity;
      own = copy;
      lit.set(part.material, own);
    }
    part.material = own;
  });
  for (const name of WAX_NODES) {
    const material = createWaxMaterial(name.startsWith('GlassHaze'));
    nodes.get(name)?.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      for (const old of Array.isArray(part.material) ? part.material : [part.material]) old.dispose();
      part.material = material;
      part.renderOrder = 2;
    });
    wax.set(name, material);
  }
  return { root, nodes, rest, wax, owned: [bounce, ...lit.values()] };
}

export function releaseRoomSet(set: RoomSet): void {
  for (const material of set.wax.values()) material.dispose();
  for (const item of set.owned) item.dispose();
}

const AXIS_X = new ThreeVector3(1, 0, 0);
const AXIS_Z = new ThreeVector3(0, 0, 1);
const turn = new Quaternion();
const data = STAGE_DATA;

function offset(set: RoomSet, name: string, x: number, height: number, depth: number): Object3D | undefined {
  const node = set.nodes.get(name);
  const rest = set.rest.get(name);
  if (!node || !rest) return undefined;
  node.position.set(rest.position.x + x, rest.position.y + height, rest.position.z + depth);
  return node;
}

function rotate(set: RoomSet, name: string, axis: ThreeVector3, angle: number): void {
  const node = set.nodes.get(name);
  const rest = set.rest.get(name);
  if (!node || !rest) return;
  node.quaternion.copy(rest.quaternion).multiply(turn.setFromAxisAngle(axis, angle));
}

function drawLine(set: RoomSet, name: string, shown: boolean, line: LinePose, side: number): void {
  const node = set.nodes.get(name);
  const uniforms = set.wax.get(name)?.uniforms as unknown as WaxUniforms | undefined;
  if (!node || !uniforms) return;
  node.visible = shown && line.draw > 0;
  uniforms.draw.value = line.draw;
  uniforms.wiping.value = line.wipe === null ? 0 : 1;
  uniforms.wipeAt.value = line.wipe ?? 0;
  uniforms.wipeSide.value = side;
}

/**
 * Puts every moving node where a pose says. Positions and turns are offsets from the model's own
 * rest, in the model's frame: x to the visitor's left, y up, z away from the entry.
 */
export function applySetPose(set: RoomSet, pose: SetPose): void {
  const { channels, nudge } = pose;
  const rattle = (target: string) => nudge?.target === target ? nudge.amount : 0;

  const lids = LID_OPEN_RADIANS * channels.lids + 0.05 * rattle('lids');
  for (const name of ['TinA_Lid', 'TinB_Lid', 'LidHandle']) rotate(set, name, AXIS_X, lids);
  offset(set, 'LidCatch', 0, data.catch.lift * channels.catch, 0);

  offset(set, 'ServiceDrawer', 0, 0, -data.drawer.travel * channels.drawer - 0.012 * rattle('drawer'));
  const shoe = shoeOffset(channels.shoe);
  offset(set, 'GuideShoe', shoe[0], shoe[2], shoe[1]);

  const jiggle = 0.008 * rattle('panes');
  for (const [name, side] of [['Left ground-glass leaf', 'left'], ['Right ground-glass leaf', 'right']] as const) {
    offset(set, name, leafX(side, channels.panes) - data.leaves[side].x + jiggle, 0, 0);
  }
  drawLine(set, 'WaxLine_TinA', pose.left.shape === 'a', pose.left, 1);
  drawLine(set, 'WaxLine_Wingnut', pose.left.shape === 'wing', pose.left, 1);
  drawLine(set, 'WaxLine_TinB', pose.right.shape === 'b', pose.right, -1);
  drawLine(set, 'GlassHaze_Left', pose.left.shape !== null, pose.left, 1);
  drawLine(set, 'GlassHaze_Right', pose.right.shape !== null, pose.right, -1);
  drawLine(set, 'WaxLine_Service', pose.service > 0, { shape: null, draw: pose.service, wipe: null }, 1);

  const pencil: readonly [number, number] = [pose.pencil[0], pose.pencil[1] + 0.02 * rattle('pencil')];
  const arm = armPose(pencil);
  const depth = data.pantograph.shoulder[1] ?? 0;
  const upper = set.nodes.get('PantographArmUpper');
  if (upper) upper.quaternion.setFromAxisAngle(AXIS_Z, arm.upper);
  const fore = set.nodes.get('PantographArmFore');
  if (fore) {
    fore.position.set(arm.elbow[0], arm.elbow[1], depth + data.pantograph.foreOffset);
    fore.quaternion.setFromAxisAngle(AXIS_Z, arm.fore);
  }
  // The right leaf runs in the further track: the pencil reaches that much deeper over it.
  const deeper = data.pantograph.rightReach * Math.min(1, Math.max(0, -pencil[0] / 0.2));
  set.nodes.get('PantographFollower')?.position.set(pencil[0], pencil[1], depth + deeper);

  offset(set, 'StylusCarriage', pose.stylus.x - data.stylus.park, 0, 0);
  offset(set, 'StylusArm', 0, 0, pose.stylus.reach);
  offset(set, 'EraserSled', pose.sled - data.sled.park + 0.01 * rattle('sled'), 0, 0);

  const boat = boatPose(channels.boat);
  offset(set, 'WoodenBoat', boat.offset[0], boat.offset[2] + 0.012 * rattle('boat'), boat.offset[1]);
  rotate(set, 'WoodenBoat', AXIS_X, boat.roll);
  rotate(set, 'BoatMast', AXIS_X, (Math.PI / 2) * (1 - channels.mast));
  rotate(set, 'Liftable cloth edge', AXIS_X, -CLOTH_LIFT_RADIANS * channels.cloth);
}

function shownThroughAncestors(object: Object3D): boolean {
  for (let current: Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

/**
 * The fitting under a ray: the first visible surface it meets decides. A wall or the bench in
 * front of a fitting hides it, and a fitting that does not answer now is passed through.
 */
export function hotspotForRay(raycaster: Raycaster, root: Object3D, enabled: readonly string[]): string | null {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if (node instanceof Mesh && shownThroughAncestors(node)) meshes.push(node);
  });
  for (const hit of raycaster.intersectObjects(meshes, false)) {
    let found: string | undefined;
    for (let current: Object3D | null = hit.object; current && current !== root.parent && !found; current = current.parent) {
      found = hotspotForNode(current.name);
    }
    if (!found) {
      // Wax, haze and glass are seen through; anything else solid ends the ray.
      const material = (hit.object as Mesh).material;
      const clear = !Array.isArray(material) && (material.transparent || material instanceof ShaderMaterial);
      if (clear) continue;
      return null;
    }
    if (enabled.includes(found)) return found;
  }
  return null;
}

/** Every mesh of a fitting's nodes, for its outline. */
export function hotspotMeshes(root: Object3D, nodeNames: readonly string[]): Mesh[] {
  const meshes: Mesh[] = [];
  for (const name of nodeNames) {
    root.getObjectByName(name)?.traverse((part) => {
      if (part instanceof Mesh && !(part.material instanceof ShaderMaterial)) meshes.push(part);
    });
  }
  return meshes;
}
