import { Canvas, useFrame, useThree, type RootState } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode, type RefObject } from 'react';
import {
  ACESFilmicToneMapping, BackSide, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Line, LineBasicMaterial, Material, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Object3D, PerspectiveCamera, Raycaster, ShaderMaterial, SpotLight, SRGBColorSpace, Texture, TextureLoader, Vector2, Vector3, type Camera, type WebGLRenderer,
} from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import dracoDecoderSource from 'three/addons/libs/draco/gltf/draco_decoder.js?raw';
import { bytesFromDataUrl, createGlbLoader } from '../../../assets/gltf.ts';
import { BakedSpace } from '../../../baked/BakedSpace.tsx';
import { LookStack } from '../../../look/index.ts';
import { gazeTarget, LEVEL_GAZE, type Gaze } from '../../gaze.ts';
import type { ControlId, SquareRef } from '../contract.ts';
import type { AtriumView } from '../model.ts';
import { ATRIUM_AMBIENCE, ATRIUM_LOOK, createAtriumLight } from './lighting.ts';
import { LookControl } from './look.ts';
import { createSetDirector, type SetPose } from './pose.ts';
import type { AtlasId, AtriumHitBinding, AtriumBindPose } from './scene-model.ts';
import {
  HOTSPOT_NODES, PHONE_FRAME_MAX_WIDTH, adoptAtlasCharts, applyAtriumPose, applyFrameLift, bindAtlas, directorInput, hotspotId, hotspotMeshes, prepareRoomModel, roomVector,
  routeGeometry, runtimeCameraForView, sceneHitForRay, supportForSquare, supportPathPoints, viewIdFor,
} from './scene-model.ts';
import { picturesFor } from './pictures.ts';
import { StationPanorama } from './StationPanorama.tsx';
import { ATRIUM_VIEW_MS, travelPose, type CameraPose } from './stage.ts';
import { readAtriumRig, type AtriumRig, type Vec3 } from './rig-types.ts';
import atriumModelDataUrl from '../assets/great-atrium-runtime.glb.gz?url&inline';
import fittingsBaseUrl from '../assets/atlas-fittings-base.webp?url';
import fittingsOrmUrl from '../assets/atlas-fittings-orm.webp?url';
import hallBaseUrl from '../assets/atlas-hall-base.webp?url';

export interface GreatAtriumSceneProps {
  readonly view: AtriumView;
  readonly activeControl?: ControlId | undefined;
  /** The control the last contact came from, so the fitting it touched can answer. */
  readonly lastControl?: ControlId | null | undefined;
  /** A fitting whose control holds keyboard focus: it takes the outline a hover gives. */
  readonly focused?: string | null | undefined;
  /**
   * Changes when a control laid over the level picture takes keyboard focus: the view levels, so the
   * control stands on its fitting again. A turned view never keeps such a control out of reach.
   */
  readonly levelRequest?: number | undefined;
  readonly reducedMotion: boolean;
  onPressDown(binding: AtriumHitBinding): void;
  /** A press that became a drag: it taps nothing. */
  readonly onPressCancel?: (() => void) | undefined;
  onHit(binding: AtriumHitBinding): void;
  onReady(): void;
  readonly onRigReady?: ((rig: AtriumRig) => void) | undefined;
  onContextLost(): void;
  onError(): void;
  /** A data: URL of the model, gzip-packed or plain. Defaults to the room's own. */
  readonly modelUrl?: string;
  readonly rigSource?: AtriumRig;
}

const TAP_SLOP_PIXELS = 10;
/** A fingertip covers more than a pixel: a touch that misses every fitting takes the nearest one on these rings. */
const TOUCH_REACH_PIXELS = [12, 24] as const;
const TOUCH_REACH_STEPS = 8;
const OUTLINE_PIXELS = 1.6;
const OUTLINE_COLOUR = '#F2C27A';
const BACKGROUND = '#020201';

function createRoomDracoLoader(): DRACOLoader {
  const draco = new DRACOLoader();
  draco.setDecoderConfig({ type: 'js' });
  draco.setDecoderPath('/embedded/');
  const loader = draco as DRACOLoader & { _loadLibrary(url: string, responseType: XMLHttpRequestResponseType): Promise<string> };
  const loadLibrary = loader._loadLibrary.bind(draco);
  loader._loadLibrary = (url, responseType) => url.endsWith('/draco_decoder.js') && responseType === 'text'
    ? Promise.resolve(dracoDecoderSource)
    : loadLibrary(url, responseType);
  return draco;
}

/**
 * The gzip-packed model arrives inline with the room's chunk and is unpacked in memory. The site's
 * policy is `connect-src 'none'`, so a fetch of the model, even from this origin, fails in production.
 */
async function modelBuffer(dataUrl: string): Promise<ArrayBuffer> {
  const packed = bytesFromDataUrl(dataUrl);
  const magic = new Uint8Array(packed, 0, Math.min(2, packed.byteLength));
  const bytes = magic[0] === 0x1f && magic[1] === 0x8b
    ? await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : packed;
  const header = new DataView(bytes);
  if (bytes.byteLength < 28 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength) {
    throw new Error('Great Atrium model is not a valid glTF binary');
  }
  return bytes;
}

const ATLAS_FILES: readonly { readonly atlas: AtlasId; readonly map: 'base' | 'orm'; readonly url: string }[] = [
  { atlas: 'fittings', map: 'base', url: fittingsBaseUrl },
  { atlas: 'fittings', map: 'orm', url: fittingsOrmUrl },
  { atlas: 'hall', map: 'base', url: hallBaseUrl },
];
/** The room waits this long for its atlases before it shows its flat greys and binds them as they come. */
const ATLAS_WAIT_MS = 6000;

/**
 * Binds the baked atlases to the model. Each map is an image file of this origin, loaded through
 * an image element: the site's policy allows that and refuses a fetch. The charts keep Blender's
 * orientation, which is the loader's own (the image's lower left is the origin). Resolves when
 * every map is on its material or the wait is over; a map that fails leaves a flat grey.
 */
function loadAtlases(root: Object3D, cancelled: () => boolean): Promise<void> {
  const loader = new TextureLoader();
  const loads = ATLAS_FILES.map(async ({ atlas, map, url }) => {
    try {
      const texture = await loader.loadAsync(url);
      if (cancelled()) {
        texture.dispose();
        return;
      }
      if (map === 'base') texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      bindAtlas(root, atlas, { [map]: texture });
    } catch {
      // The flat grey stands in; the room stays whole.
    }
  });
  return Promise.race([
    Promise.all(loads).then(() => undefined),
    new Promise<void>((resolve) => { setTimeout(resolve, ATLAS_WAIT_MS); }),
  ]);
}

function releaseModel(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (value instanceof Texture) textures.add(value);
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

/** Publishes scene state on the host element, where a test or a stylesheet can read it. */
function mark(element: HTMLElement | null, values: Readonly<Record<string, string>>): void {
  if (element) Object.assign(element.dataset, values);
}

/** The room's fixed lights (see lighting.ts). All are static, so they stay in the bake's hash. */
function AtriumLights({ rig }: { readonly rig: AtriumRig }) {
  const { scene } = useThree();
  useEffect(() => {
    const lights = rig.runtimeLights.map(createAtriumLight);
    for (const light of lights) {
      scene.add(light);
      if (light instanceof SpotLight) scene.add(light.target);
    }
    return () => {
      for (const light of lights) {
        scene.remove(light);
        if (light instanceof SpotLight) scene.remove(light.target);
        light.dispose();
      }
    };
  }, [rig, scene]);
  return null;
}

function poseOf(rig: AtriumRig, view: AtriumView, phone: boolean): CameraPose {
  const frame = runtimeCameraForView(rig, view, phone);
  return { position: frame.position.toArray(), target: frame.target.toArray(), fov: frame.fov };
}

/** Places the camera at a pose, turned by the gaze. A phone's band raises the picture clear of its tray. */
export function placeCamera(camera: Camera, pose: CameraPose, width: number, height: number, gaze: Gaze = LEVEL_GAZE): void {
  camera.position.set(...pose.position);
  camera.up.set(0, 1, 0);
  camera.lookAt(...gazeTarget(pose.position, pose.target, gaze));
  if (camera instanceof PerspectiveCamera) {
    camera.aspect = height > 0 ? width / height : 1;
    camera.fov = pose.fov;
    applyFrameLift(camera, width, height);
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld(true);
}

interface Travel {
  readonly start: number;
  readonly ms: number;
  at(t: number): CameraPose;
}

/**
 * Carries the camera between views: stations and close views alike, each held until the visitor
 * leaves it. With reduced motion the same views are shown as cuts. Every drawn frame places the
 * camera, so a drag or a held key that only asks for a frame turns the view.
 */
function CameraRig({ rig, view, reducedMotion, host, look, motionRef }: {
  readonly rig: AtriumRig;
  readonly view: AtriumView;
  readonly reducedMotion: boolean;
  readonly host: RefObject<HTMLDivElement | null>;
  readonly look: RefObject<LookControl>;
  readonly motionRef: { current: boolean };
}) {
  const { camera, invalidate, size } = useThree();
  const phone = size.width <= PHONE_FRAME_MAX_WIDTH;
  const id = viewIdFor(view);
  const goal = useMemo(() => poseOf(rig, view, phone), [phone, rig, view]);
  const shown = useRef<CameraPose>(goal);
  const move = useRef<Travel | null>(null);
  const previous = useRef({ id, phone });
  const aspect = size.width / Math.max(1, size.height);

  useLayoutEffect(() => {
    const last = previous.current;
    if (last.id !== id) {
      look.current.level();
      const from = shown.current;
      // An interrupted travel starts again from the pose on screen.
      move.current = { start: performance.now(), ms: reducedMotion ? 0 : ATRIUM_VIEW_MS, at: (t) => travelPose(from, goal, t) };
    } else if (last.phone !== phone || move.current === null) {
      // The same view on a band of another shape is the same place: no travel.
      move.current = null;
      shown.current = goal;
    }
    previous.current = { id, phone };
    invalidate();
  }, [goal, id, invalidate, look, phone, reducedMotion]);

  useFrame((_, delta) => {
    const active = move.current;
    if (active) {
      motionRef.current = true;
      const progress = active.ms > 0 ? Math.min(1, Math.max(0, (performance.now() - active.start) / active.ms)) : 1;
      shown.current = active.at(progress);
      if (progress >= 1) move.current = null;
      else invalidate();
    }
    const control = look.current;
    const settled = move.current === null;
    control.rest(id, settled, shown.current.fov, aspect);
    if (control.step(delta)) {
      motionRef.current = true;
      invalidate();
    }
    placeCamera(camera, shown.current, size.width, size.height, control.gaze);
    mark(host.current, {
      view: id,
      travelling: String(!settled),
      gaze: `${control.gaze.yaw.toFixed(3)},${control.gaze.pitch.toFixed(3)}`,
      yawLimit: control.limit.yaw.toFixed(3),
      // Lettering laid over the picture belongs to the level frame: it hides while the view is turned or travelling.
      level: String(settled && control.isLevel),
    });
  });
  return null;
}

/** Broad enough to read as a drawn line from the arrival view, three or four metres off. */
const STROKE_WIDTH = 0.028;
/** Pieces a drawn leg is cut into, so the stroke grows smoothly behind the pencil. */
const STROKE_PIECES = 48;

function strokePoints(points: readonly Vector3[]): Vector3[] {
  const spans: { from: Vector3; to: Vector3; length: number }[] = [];
  let before = points[0];
  for (const point of points.slice(1)) {
    if (before) spans.push({ from: before, to: point, length: point.distanceTo(before) });
    before = point;
  }
  const total = spans.reduce((sum, span) => sum + span.length, 0);
  const cut: Vector3[] = [];
  for (let piece = 0; piece <= STROKE_PIECES; piece += 1) {
    let wanted = (piece / STROKE_PIECES) * total;
    for (const [index, span] of spans.entries()) {
      if (wanted <= span.length || index === spans.length - 1) {
        cut.push(span.from.clone().lerp(span.to, span.length > 0 ? Math.min(1, wanted / span.length) : 0));
        break;
      }
      wanted -= span.length;
    }
  }
  return cut;
}

/** A flat graphite ribbon along a stroke, lying on the sheet: one quad to a piece. */
function strokeRibbon(points: readonly Vector3[]): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  let from = points[0];
  for (const to of points.slice(1)) {
    if (!from) break;
    const along = to.clone().sub(from).setY(0).normalize();
    const across = new Vector3(-along.z, 0, along.x).multiplyScalar(STROKE_WIDTH / 2);
    const a = from.clone().add(across);
    const b = from.clone().sub(across);
    const c = to.clone().sub(across);
    const d = to.clone().add(across);
    for (const corner of [a, c, b, a, d, c]) {
      positions.push(corner.x, corner.y, corner.z);
      normals.push(0, 1, 0);
    }
    from = to;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return geometry;
}

interface Stroke {
  readonly leg: 1 | 2 | 3;
  readonly line: Line;
  readonly ribbon: Mesh;
}

/** Shows this share of a stroke, from its start. */
function drawStroke(stroke: Stroke, share: number): void {
  const pieces = Math.round(Math.min(1, Math.max(0, share)) * STROKE_PIECES);
  stroke.line.visible = pieces > 0;
  stroke.line.geometry.setDrawRange(0, pieces + 1);
  stroke.ribbon.geometry.setDrawRange(0, pieces * 6);
}

/** The three legs of the route as scene objects, drawn on the sheet and answering the pointer. */
function useStrokes(rig: AtriumRig, view: AtriumView, activeControl: ControlId | undefined): readonly Stroke[] {
  const built = useMemo(() => ([1, 2, 3] as const).flatMap((leg): Stroke[] => {
    const path = rig.strokePaths[`line${leg}`];
    if (!path) return [];
    // The strokes are drawn on the sheet: they lie a hair above its face, under the brass keys.
    const sheet = rig.supportGeometry?.leftSheet;
    const height = sheet ? sheet.center[2] + sheet.size[2] / 2 + 0.0015 : undefined;
    const points = strokePoints(path.points.map((point) => roomVector(height === undefined ? point : [point[0], point[1], height] as Vec3)));
    const line = new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: '#2b2824' }));
    line.name = `GA_Line${leg}`;
    line.userData['atriumControl'] = `read-line-${leg}`;
    line.userData['bake'] = 'dynamic';
    line.raycast = (raycaster, intersections) => {
      const previous = raycaster.params.Line?.threshold;
      if (raycaster.params.Line) raycaster.params.Line.threshold = 0.11;
      Line.prototype.raycast.call(line, raycaster, intersections);
      if (raycaster.params.Line && previous !== undefined) raycaster.params.Line.threshold = previous;
    };
    const ribbon = new Mesh(strokeRibbon(points), new MeshStandardMaterial({ color: '#2b2824', roughness: 0.7, metalness: 0.1 }));
    ribbon.name = `GA_Line${leg}_Ribbon`;
    ribbon.userData['bake'] = 'dynamic';
    ribbon.receiveShadow = true;
    ribbon.raycast = () => undefined;
    line.add(ribbon);
    line.visible = false;
    return [{ leg, line, ribbon }];
  }), [rig]);
  useEffect(() => () => {
    for (const { line, ribbon } of built) {
      for (const part of [line, ribbon]) {
        part.geometry.dispose();
        if (part.material instanceof Material) part.material.dispose();
      }
    }
  }, [built]);
  // Graphite on the pale sheet; the stroke being read turns sienna.
  const contact = view.scene.contact;
  useEffect(() => {
    for (const { leg, line, ribbon } of built) {
      const destination = leg === 1 ? 'THE EXCHANGE' : leg === 2 ? 'TOMORROW ENGINE' : 'CERTIFICATION OFFICE - ROUTING TRAY';
      const read = activeControl === `read-line-${leg}` || (contact?.contact === 'released' && contact.caption === `Source shown for ${destination}.`);
      for (const part of [line, ribbon]) (part.material as LineBasicMaterial | MeshStandardMaterial).color.set(read ? '#8a3410' : '#2b2824');
    }
  }, [activeControl, built, contact]);
  return built;
}

interface SupportLine {
  readonly line: Line;
  readonly points: number;
}

/** The selected square's path to the floor: beam, column, foot. It is drawn out from the roof. */
function useSupportPath(root: Object3D | null, rig: AtriumRig, view: AtriumView): SupportLine | null {
  const square = view.scene.square;
  const path = useMemo(() => (square ? supportForSquare(rig, square) : null), [rig, square]);
  const support = useMemo(() => {
    if (!root) return null;
    const ends = supportPathPoints(root, path);
    if (ends.length < 2) return null;
    const points = strokePoints(ends);
    const line = new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: '#e8d7a9', transparent: true, opacity: 0.88 }));
    line.name = 'GA_SupportPath';
    line.userData['bake'] = 'dynamic';
    line.raycast = () => undefined;
    return { line, points: points.length };
  }, [path, root]);
  useEffect(() => () => {
    support?.line.geometry.dispose();
    (support?.line.material as Material | undefined)?.dispose();
  }, [support]);
  return support;
}

/** Eases the set toward the room's truth and applies the pose on every drawn frame. */
function SetMotion({ root, rig, bindPose, view, control, reducedMotion, host, strokes, support, motionRef }: {
  readonly root: Object3D;
  readonly rig: AtriumRig;
  readonly bindPose: RefObject<AtriumBindPose | null>;
  readonly view: AtriumView;
  readonly control: ControlId | null | undefined;
  readonly reducedMotion: boolean;
  readonly host: RefObject<HTMLDivElement | null>;
  readonly strokes: readonly Stroke[];
  readonly support: SupportLine | null;
  readonly motionRef: { current: boolean };
}) {
  const invalidate = useThree((state) => state.invalidate);
  const director = useMemo(() => createSetDirector(routeGeometry(rig)), [rig]);
  const started = useRef(false);
  const apply = useRef<(pose: SetPose) => void>(() => undefined);

  useLayoutEffect(() => {
    apply.current = (pose) => {
      const bind = bindPose.current;
      if (bind) applyAtriumPose(root, rig, bind, view, pose);
      for (const stroke of strokes) drawStroke(stroke, pose.drawn[stroke.leg - 1] ?? 0);
      if (support) support.line.geometry.setDrawRange(0, Math.max(2, Math.round(pose.support * support.points)));
    };
    director.update(directorInput(view, control), performance.now(), reducedMotion);
    started.current = true;
    apply.current(director.sample(performance.now()).pose);
    invalidate();
  }, [bindPose, control, director, invalidate, reducedMotion, rig, root, strokes, support, view]);

  useFrame(() => {
    if (!started.current) return;
    const { pose, moving } = director.sample(performance.now());
    apply.current(pose);
    mark(host.current, { motion: String(moving) });
    if (moving) {
      motionRef.current = true;
      invalidate();
    }
  });
  return null;
}

const OUTLINE_VERTEX = `
  uniform vec2 resolution;
  uniform float pixels;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec3 facing = normalize(normalMatrix * normal);
    vec2 away = length(facing.xy) > 0.0001 ? normalize(facing.xy) : vec2(0.0);
    clip.xy += away * pixels * 2.0 / resolution * clip.w;
    gl_Position = clip;
  }`;
const OUTLINE_FRAGMENT = `
  uniform vec3 colour;
  void main() { gl_FragColor = vec4(colour, 1.0); }`;

function followSource(hull: Object3D): void {
  const source = hull.userData['source'] as Object3D;
  hull.visible = source.visible;
  hull.matrix.copy(source.matrixWorld);
  hull.matrixWorldNeedsUpdate = true;
}

/** How wide a roof square's outline is on the plate, metres: about two pixels from the floor. */
const SQUARE_FRAME_WIDTH = 0.014;

/** A flat frame round the lower face of a plate, a hair below it, in the plate's own space. */
function squareFrame(plate: BufferGeometry): BufferGeometry {
  if (!plate.boundingBox) plate.computeBoundingBox();
  const { min, max } = plate.boundingBox ?? { min: new Vector3(), max: new Vector3() };
  const y = min.y - 0.002;
  const w = SQUARE_FRAME_WIDTH;
  const corners = (inset: number): (readonly [number, number])[] => [
    [min.x + inset, min.z + inset], [max.x - inset, min.z + inset], [max.x - inset, max.z - inset], [min.x + inset, max.z - inset],
  ];
  const outer = corners(0);
  const inner = corners(w);
  const positions: number[] = [];
  outer.forEach((from, side) => {
    const to = outer[(side + 1) % 4] ?? from;
    const innerFrom = inner[side] ?? from;
    const innerTo = inner[(side + 1) % 4] ?? to;
    for (const [x, z] of [from, to, innerTo, from, innerTo, innerFrom]) positions.push(x, y, z);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return geometry;
}

/** A thin hull behind the fitting, a constant width on screen, and nothing else about it changes. */
function Outline({ root, nodes, square }: { readonly root: Object3D | null; readonly nodes: readonly string[]; readonly square: SquareRef | null }) {
  const { gl, invalidate, size } = useThree();
  const group = useRef<Group>(null);
  const material = useMemo(() => new ShaderMaterial({
    side: BackSide,
    toneMapped: false,
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    uniforms: { resolution: { value: new Vector2(1, 1) }, pixels: { value: OUTLINE_PIXELS }, colour: { value: new Color(OUTLINE_COLOUR) } },
  }), []);
  const frameMaterial = useMemo(() => new MeshBasicMaterial({ color: OUTLINE_COLOUR, toneMapped: false, side: DoubleSide }), []);
  useEffect(() => () => {
    material.dispose();
    frameMaterial.dispose();
  }, [frameMaterial, material]);

  useEffect(() => {
    const resolution = material.uniforms['resolution'];
    if (resolution) gl.getDrawingBufferSize(resolution.value as Vector2);
    invalidate();
  }, [gl, invalidate, material, size]);

  useEffect(() => {
    const holder = group.current;
    if (!holder) return;
    for (const child of holder.children) if (child.userData['ownGeometry'] && child instanceof Mesh) (child.geometry as BufferGeometry).dispose();
    holder.clear();
    if (root) {
      for (const source of hotspotMeshes(root, nodes)) {
        const hull = new Mesh(source.geometry as BufferGeometry, material);
        hull.matrixAutoUpdate = false;
        hull.userData['source'] = source;
        hull.raycast = () => undefined;
        holder.add(hull);
      }
      // A roof square is one instance of its batch, set edge to edge with its neighbours and seen from
      // below: a hull pushed out along its normals would hide behind them. Its outline is a thin frame
      // round the plate's lower face, in the same colour.
      const plates = square ? root.getObjectByName(`${square.batch}_Instances`) : null;
      if (square && plates instanceof InstancedMesh && square.instanceId < plates.count) {
        const place = new Object3D();
        plates.updateWorldMatrix(true, false);
        plates.getMatrixAt(square.instanceId, place.matrixWorld);
        place.matrixWorld.premultiply(plates.matrixWorld);
        const frame = new Mesh(squareFrame(plates.geometry as BufferGeometry), frameMaterial);
        frame.matrixAutoUpdate = false;
        frame.userData['source'] = place;
        frame.userData['ownGeometry'] = true;
        frame.raycast = () => undefined;
        holder.add(frame);
      }
    }
    invalidate();
  }, [frameMaterial, invalidate, material, nodes, root, square]);

  useFrame(() => {
    for (const hull of group.current?.children ?? []) followSource(hull);
  });
  return <group ref={group} userData={{ bake: 'dynamic' }} />;
}

interface PointerOptions {
  readonly surface: HTMLElement;
  readonly camera: Camera;
  /** The fitting under a ray, or none. */
  pick(raycaster: Raycaster): AtriumHitBinding | null;
  /** The pointer is over, or has left, a fitting. */
  onLight(binding: AtriumHitBinding | null): void;
  onPressDown(binding: AtriumHitBinding): void;
  onPressCancel(): void;
  onHit(binding: AtriumHitBinding): void;
  /** A drag past the tap slop: the pixels moved since the last report. */
  onLook(dx: number, dy: number): void;
}

/**
 * One pointer on the scene. A press that lifts where it went down is a tap on what lay under it; a
 * press that travels looks around and taps nothing. A mouse with no button down only hovers.
 */
export function attachScenePointer({ surface, camera, pick, onLight, onPressDown, onPressCancel, onHit, onLook }: PointerOptions): () => void {
  const raycaster = new Raycaster();
  const point = new Vector2();
  let held: { pointer: number; x: number; y: number; lastX: number; lastY: number; binding: AtriumHitBinding | null; looking: boolean } | null = null;

  function at(clientX: number, clientY: number): AtriumHitBinding | null {
    const bounds = surface.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    point.set(((clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((clientY - bounds.top) / bounds.height) * 2);
    raycaster.setFromCamera(point, camera);
    return pick(raycaster);
  }

  function under(event: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>): AtriumHitBinding | null {
    const direct = at(event.clientX, event.clientY);
    if (direct || event.pointerType !== 'touch') return direct;
    for (const reach of TOUCH_REACH_PIXELS) {
      for (let step = 0; step < TOUCH_REACH_STEPS; step += 1) {
        const angle = (step / TOUCH_REACH_STEPS) * Math.PI * 2;
        const near = at(event.clientX + Math.cos(angle) * reach, event.clientY + Math.sin(angle) * reach);
        if (near) return near;
      }
    }
    return null;
  }

  function light(binding: AtriumHitBinding | null): void {
    surface.style.cursor = binding === null ? (held?.looking ? 'grabbing' : 'grab') : 'pointer';
    onLight(binding);
  }

  function pointerMove(event: PointerEvent): void {
    if (held === null) {
      if (event.pointerType === 'mouse') light(under(event));
      return;
    }
    if (held.pointer !== event.pointerId) return;
    if (!held.looking && Math.hypot(event.clientX - held.x, event.clientY - held.y) <= TAP_SLOP_PIXELS) return;
    if (!held.looking) {
      held.looking = true;
      if (held.binding) onPressCancel();
      light(null);
    }
    onLook(event.clientX - held.lastX, event.clientY - held.lastY);
    held.lastX = event.clientX;
    held.lastY = event.clientY;
  }

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    held = { pointer: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, binding: under(event), looking: false };
    surface.setPointerCapture?.(event.pointerId);
    light(held.binding);
    if (held.binding) onPressDown(held.binding);
  }

  function pointerUp(event: PointerEvent): void {
    if (held === null || held.pointer !== event.pointerId) return;
    const tapped = !held.looking && Math.hypot(event.clientX - held.x, event.clientY - held.y) <= TAP_SLOP_PIXELS ? held.binding : null;
    const cancelled = held.binding !== null && tapped === null && !held.looking;
    held = null;
    light(event.pointerType === 'mouse' ? under(event) : null);
    if (tapped !== null) onHit(tapped);
    else if (cancelled) onPressCancel();
  }

  function drop(): void {
    const pressed = held !== null && held.binding !== null && !held.looking;
    held = null;
    light(null);
    if (pressed) onPressCancel();
  }

  const wiring = new AbortController();
  const listen = (type: string, handler: (event: PointerEvent) => void) => surface.addEventListener(type, handler as EventListener, { signal: wiring.signal });
  listen('pointermove', pointerMove);
  listen('pointerdown', pointerDown);
  listen('pointerup', pointerUp);
  listen('pointercancel', drop);
  listen('pointerleave', drop);
  return () => {
    wiring.abort();
    surface.style.cursor = '';
  };
}

const LOOK_KEYS: Readonly<Record<string, readonly [yaw: number, pitch: number]>> = {
  ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
};

/** True when an arrow key belongs to what holds focus: a field, or a paper or list that scrolls. */
function keyBelongsToFocus(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('.ga-panel, [role="dialog"]') !== null);
}

function Pointer({ scene: props, root, strokes, host, look, motionRef }: {
  readonly scene: GreatAtriumSceneProps;
  readonly root: Object3D | null;
  readonly strokes: readonly Stroke[];
  readonly host: RefObject<HTMLDivElement | null>;
  readonly look: RefObject<LookControl>;
  readonly motionRef: { current: boolean };
}) {
  const { camera, gl, invalidate } = useThree();
  const [lit, setLit] = useState<string | null>(null);
  const [litSquare, setLitSquare] = useState<SquareRef | null>(null);
  const latest = useRef({ props, root, strokes });
  useEffect(() => { latest.current = { props, root, strokes }; });

  useEffect(() => attachScenePointer({
    surface: gl.domElement,
    camera,
    pick: (raycaster) => {
      const current = latest.current;
      return current.root ? sceneHitForRay(raycaster, current.root, current.strokes.map((stroke) => stroke.line), current.props.view) : null;
    },
    onLight: (binding) => {
      const id = binding ? hotspotId(binding) : null;
      mark(host.current, { hotspot: id ?? '' });
      setLit(id);
      const next = binding?.square ?? null;
      setLitSquare((last) => (last?.batch === next?.batch && last?.instanceId === next?.instanceId ? last : next));
    },
    onPressDown: (binding) => latest.current.props.onPressDown(binding),
    onPressCancel: () => latest.current.props.onPressCancel?.(),
    onHit: (binding) => latest.current.props.onHit(binding),
    onLook: (dx, dy) => {
      look.current.drag(dx, dy);
      motionRef.current = true;
      invalidate();
    },
  }), [camera, gl, host, invalidate, look]);

  // Keyboard look: the arrow keys turn the view while no field, paper or list holds them.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const turn = LOOK_KEYS[event.key];
      if (!turn || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || keyBelongsToFocus(event.target)) return;
      event.preventDefault();
      look.current.key(turn[0], turn[1], true);
      invalidate();
    };
    const up = (event: KeyboardEvent) => {
      const turn = LOOK_KEYS[event.key];
      if (turn) look.current.key(turn[0], turn[1], false);
    };
    const release = () => look.current.releaseKeys();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
    };
  }, [invalidate, look]);

  // A control over the level picture took keyboard focus: the view levels under it.
  const levelRequest = props.levelRequest;
  useEffect(() => {
    if (levelRequest === undefined) return;
    look.current.releaseKeys();
    look.current.level();
    invalidate();
  }, [invalidate, levelRequest, look]);

  const outlined = lit ?? props.focused ?? null;
  const nodes = useMemo(() => (outlined ? HOTSPOT_NODES[outlined] ?? [] : []), [outlined]);
  // The square under the pointer, or the selected square while keyboard focus rests on its verbs.
  const selected = props.view.scene.square ?? null;
  const square = litSquare ?? (lit === null && props.focused === 'square' ? selected : null);
  useEffect(() => { invalidate(); }, [invalidate, nodes, square]);
  return <Outline root={root} nodes={nodes} square={square} />;
}

class SceneErrorBoundary extends Component<{ onError(): void; readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onError();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** Exposes the live scene to the bake workbench in development builds only (as the Outline Room does). */
function DevBakeHooks() {
  const { scene, gl, setFrameloop } = useThree();
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const dev = window as Window & { __tqwScene?: typeof scene; __tqwGl?: typeof gl; __tqwFreeze?: () => void };
    dev.__tqwScene = scene;
    dev.__tqwGl = gl;
    dev.__tqwFreeze = () => setFrameloop('never');
    return () => {
      if (dev.__tqwScene === scene) delete dev.__tqwScene;
      if (dev.__tqwGl === gl) delete dev.__tqwGl;
      delete dev.__tqwFreeze;
    };
  }, [gl, scene, setFrameloop]);
  return null;
}

/** Every solid mesh takes the lamp's shadow; glowing glass and the hung roof do not throw one. */
function applyShadowRoles(scene: Object3D): void {
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const material = Array.isArray(node.material) ? node.material[0] : node.material;
    const solid = material !== undefined && !material.transparent && material.opacity >= 1 && !(material instanceof ShaderMaterial);
    const glowing = material instanceof MeshStandardMaterial && material.emissiveIntensity > 0 && material.emissive.getHex() !== 0;
    node.receiveShadow = solid;
    node.castShadow = solid && !glowing && !(node instanceof InstancedMesh);
  });
}

/** Binds the baked indirect light, then reports once the first lit frame is drawn. */
function AtriumLighting({ onSettled }: { onSettled(): void }) {
  const { scene, invalidate } = useThree();
  const settled = useCallback(() => {
    applyShadowRoles(scene);
    invalidate();
    onSettled();
  }, [invalidate, onSettled, scene]);
  return <BakedSpace space="great-atrium" onReady={settled} />;
}

/** The set once the model is in: its strokes and support path in the scene, its motion and its pointer. */
function RoomSet({ scene: props, rig, root, bindPose, host, look, motionRef, onLit }: {
  readonly scene: GreatAtriumSceneProps;
  readonly rig: AtriumRig;
  readonly root: Object3D;
  readonly bindPose: RefObject<AtriumBindPose | null>;
  readonly host: RefObject<HTMLDivElement | null>;
  readonly look: RefObject<LookControl>;
  readonly motionRef: { current: boolean };
  onLit(): void;
}) {
  const strokes = useStrokes(rig, props.view, props.activeControl);
  const support = useSupportPath(root, rig, props.view);
  const phone = useThree((state) => state.size.width <= PHONE_FRAME_MAX_WIDTH);
  const pictures = picturesFor(phone, import.meta.env.DEV, window.location.search);
  const [settled, setSettled] = useState(false);
  const lit = useCallback(() => { setSettled(true); onLit(); }, [onLit]);
  return <>
    <primitive object={root} dispose={null} />
    {strokes.map((stroke) => <primitive key={stroke.line.name} object={stroke.line} dispose={null} />)}
    {support ? <primitive object={support.line} dispose={null} /> : null}
    <SetMotion
      root={root} rig={rig} bindPose={bindPose} view={props.view} control={props.activeControl ?? props.lastControl}
      reducedMotion={props.reducedMotion} host={host} strokes={strokes} support={support}
      motionRef={motionRef}
    />
    <Pointer scene={props} root={root} strokes={strokes} host={host} look={look} motionRef={motionRef} />
    <AtriumLighting onSettled={lit} />
    {settled && pictures.length > 0 ? <StationPanorama root={root} pictures={pictures} /> : null}
    <DevBakeHooks />
  </>;
}

/** The direct render's output; the look stack takes over tone mapping while it runs and hands it back. */
const OUTPUT = { toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1, outputColorSpace: SRGBColorSpace } as const;

function finishRenderer(gl: WebGLRenderer): void {
  Object.assign(gl, OUTPUT);
}

export function GreatAtriumScene(props: GreatAtriumSceneProps) {
  const { rigSource, modelUrl: configuredModelUrl } = props;
  const [rig, setRig] = useState<AtriumRig | null>(props.rigSource ?? null);
  const [root, setRoot] = useState<Object3D | null>(null);
  const bindPose = useRef<AtriumBindPose | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [control] = useState(() => new LookControl(viewIdFor(props.view)));
  const look = useRef(control);
  const motionRef = useRef(false);
  const [rendererReady, setRendererReady] = useState(false);
  const [lit, setLit] = useState(false);
  const markLit = useCallback(() => setLit(true), []);
  const latest = useRef(props);
  const contextCleanup = useRef<(() => void) | null>(null);
  const sceneReady = rendererReady && root !== null && rig !== null && lit;
  const modelUrl = configuredModelUrl ?? atriumModelDataUrl;

  useEffect(() => {
    latest.current = props;
  }, [props]);

  // Reports once per transition to ready. The callback is read through the ref so that a caller
  // passing a new function on each render is not told again, which would loop if it sets state.
  useEffect(() => {
    if (sceneReady) latest.current.onReady();
  }, [sceneReady]);

  useEffect(() => {
    const controller = new AbortController();
    let loadedRoot: Object3D | null = null;
    const draco = createRoomDracoLoader();
    const rigPromise = rigSource ? Promise.resolve(rigSource) : readAtriumRig(controller.signal);
    void Promise.all([
      rigPromise,
      modelBuffer(modelUrl),
    ]).then(async ([loadedRig, bytes]) => {
      const gltf = await createGlbLoader().setDRACOLoader(draco).parseAsync(bytes, '');
      if (controller.signal.aborted) {
        releaseModel(gltf.scene);
        return;
      }
      adoptAtlasCharts(gltf.scene);
      await loadAtlases(gltf.scene, () => controller.signal.aborted);
      if (controller.signal.aborted) {
        releaseModel(gltf.scene);
        return;
      }
      bindPose.current = prepareRoomModel(gltf.scene, loadedRig, latest.current.view);
      applyShadowRoles(gltf.scene);
      loadedRoot = gltf.scene;
      setRig(loadedRig);
      latest.current.onRigReady?.(loadedRig);
      setRoot(gltf.scene);
    }).catch(() => {
      if (!controller.signal.aborted) latest.current.onError();
    }).finally(() => draco.dispose());
    return () => {
      controller.abort();
      if (loadedRoot) releaseModel(loadedRoot);
      bindPose.current = null;
      setLit(false);
    };
  }, [modelUrl, rigSource]);

  useEffect(() => () => {
    contextCleanup.current?.();
    contextCleanup.current = null;
  }, []);

  const onCanvasCreated = useCallback(({ gl, scene }: RootState) => {
    finishRenderer(gl);
    scene.background = new Color(BACKGROUND);
    setRendererReady(true);
    const element = gl.domElement;
    const lost = (event: Event) => {
      event.preventDefault();
      latest.current.onContextLost();
    };
    element.addEventListener('webglcontextlost', lost, false);
    contextCleanup.current?.();
    contextCleanup.current = () => element.removeEventListener('webglcontextlost', lost, false);
  }, []);

  return (
    <SceneErrorBoundary onError={props.onError}>
      <div ref={host} className="ga-canvas" aria-hidden="true" data-ready={root !== null}>
        <Canvas
          frameloop="demand"
          shadows
          dpr={[1, 1.5]}
          camera={{ position: [0, 1.6, 1], fov: 48, near: 0.1, far: 60 }}
          onCreated={onCanvasCreated}
        >
          {rig ? <>
            <AtriumLights rig={rig} />
            <CameraRig rig={rig} view={props.view} reducedMotion={props.reducedMotion} host={host} look={look} motionRef={motionRef} />
            {root ? <RoomSet scene={props} rig={rig} root={root} bindPose={bindPose} host={host} look={look} motionRef={motionRef} onLit={markLit} /> : null}
            <LookStack profile={ATRIUM_LOOK} reducedMotion={props.reducedMotion} lamps={ATRIUM_AMBIENCE} motionRef={motionRef} />
          </> : null}
        </Canvas>
      </div>
    </SceneErrorBoundary>
  );
}

export { hitBindingForObject, mergeStaticMeshesByMaterial, modelPointToRoom, prepareRoomModel, representativeSquare, runtimeCameraForView, supportForSquare, supportPathBounds, supportPathPoints } from './scene-model.ts';
