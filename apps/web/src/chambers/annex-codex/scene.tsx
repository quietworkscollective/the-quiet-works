import { Canvas, useFrame, useThree, type RootState } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode, type RefObject } from 'react';
import {
  ACESFilmicToneMapping, BackSide, BufferGeometry, Color, Group, InstancedMesh, Material, Mesh, Object3D, PerspectiveCamera, Raycaster,
  ShaderMaterial, SpotLight, SRGBColorSpace, Texture, Vector2, type Camera, type WebGLRenderer,
} from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BakedSpace } from '../../baked/BakedSpace.tsx';
import { usesLightmaps } from '../../baked/runtime.ts';
import { chooseQuality, rendererName } from '../../corridor/world/quality.ts';
import { kelvinToLinear } from '../../look/colour.ts';
import { LookStack } from '../../look/index.ts';
import { gazeTarget, LEVEL_GAZE, type Gaze } from '../gaze.ts';
import type { OutlineViewId, SceneRendererProps } from './contract.ts';
import { ROOM_MODEL_PLACEMENT } from './contract.ts';
import { LookControl } from './look.ts';
import { OUTLINE_AMBIENCE, OUTLINE_LIGHTING, OUTLINE_ROOM_LOOK } from './lighting.ts';
import { HOTSPOT_NODES } from './nodes.ts';
import { createSetDirector } from './pose.ts';
import { applySetPose, createRoomDracoLoader, hotspotForRay, hotspotMeshes, parseRoomModel, prepareRoomSet, releaseRoomSet, type RoomSet } from './scene-model.ts';
import { bindHouseSurfaces, type BoundSurfaces } from './surfaces.ts';
import {
  OUTLINE_VIEW_MS, OUTLINE_VIEWS, SCENE_FOV, sceneDollyFor, sceneFovFor, sceneLiftFor, travelPose, type CameraPose,
} from './stage.ts';

const TAP_SLOP_PIXELS = 10;
/** A fingertip covers more than a pixel: a touch that misses every fitting takes the nearest one on these rings. */
const TOUCH_REACH_PIXELS = [12, 24] as const;
const TOUCH_REACH_STEPS = 8;
const OUTLINE_PIXELS = 1.6;
const OUTLINE_COLOUR = '#F2C27A';
const BACKGROUND = '#020201';
const lightColour = (kelvin: number) => new Color(...kelvinToLinear(kelvin));

function poseOf(view: OutlineViewId): CameraPose {
  const { position, target } = OUTLINE_VIEWS[view];
  return { position, target };
}

/** Places the camera at a pose, turned by the gaze. A tall canvas steps in, widens and lifts the picture. */
export function placeCamera(camera: Camera, pose: CameraPose, width: number, height: number, gaze: Gaze = LEVEL_GAZE): void {
  const { position, target } = pose;
  const reach = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]);
  const aspect = height > 0 ? width / height : 1;
  const dolly = sceneDollyFor(aspect, reach);
  const eye: readonly [number, number, number] = [
    position[0] + (target[0] - position[0]) * dolly,
    position[1] + (target[1] - position[1]) * dolly,
    position[2] + (target[2] - position[2]) * dolly,
  ];
  camera.position.set(...eye);
  camera.up.set(0, 1, 0);
  camera.lookAt(...gazeTarget(eye, target, gaze));
  if (camera instanceof PerspectiveCamera) {
    camera.aspect = aspect;
    camera.fov = sceneFovFor(aspect);
    const lift = sceneLiftFor(aspect);
    if (lift > 0) camera.setViewOffset(width, height, 0, Math.round(height * lift), width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld(true);
}

/** Publishes scene state on the host element, where a test or a stylesheet can read it. */
function mark(element: HTMLElement | null, values: Readonly<Record<string, string>>): void {
  if (element) Object.assign(element.dataset, values);
}

function followSource(hull: Object3D): void {
  const source = hull.userData['source'] as Object3D;
  hull.visible = source.visible;
  hull.matrix.copy(source.matrixWorld);
  hull.matrixWorldNeedsUpdate = true;
}

interface Travel {
  readonly start: number;
  readonly ms: number;
  at(t: number): CameraPose;
}

/**
 * Carries the camera between views: stations, close views and inspections alike, each held until
 * the visitor leaves it. With reduced motion the same views are shown as cuts. Every drawn frame
 * places the camera, so a drag or a held key that only asks for a frame turns the view.
 */
function CameraRig({ view, reducedMotion, host, look }: {
  readonly view: OutlineViewId;
  readonly reducedMotion: boolean;
  readonly host: RefObject<HTMLDivElement | null>;
  readonly look: RefObject<LookControl>;
}) {
  const { camera, invalidate, size } = useThree();
  const shown = useRef<CameraPose>(poseOf(view));
  const move = useRef<Travel | null>(null);
  const previousView = useRef(view);
  const aspect = size.width / Math.max(1, size.height);

  useLayoutEffect(() => {
    if (previousView.current !== view) {
      previousView.current = view;
      look.current.level();
      const from = shown.current;
      const goal = poseOf(view);
      // An interrupted travel starts again from the pose on screen.
      move.current = { start: performance.now(), ms: reducedMotion ? 0 : OUTLINE_VIEW_MS, at: (t) => travelPose(from, goal, t) };
    }
    invalidate();
  }, [invalidate, look, reducedMotion, view]);

  useFrame((_, delta) => {
    const active = move.current;
    if (active) {
      const progress = active.ms > 0 ? Math.min(1, Math.max(0, (performance.now() - active.start) / active.ms)) : 1;
      shown.current = active.at(progress);
      if (progress >= 1) move.current = null;
      else invalidate();
    }
    const control = look.current;
    const settled = move.current === null;
    control.rest(view, settled, aspect);
    if (control.step(delta)) invalidate();
    placeCamera(camera, shown.current, size.width, size.height, control.gaze);
    mark(host.current, {
      view,
      travelling: String(!settled),
      gaze: `${control.gaze.yaw.toFixed(3)},${control.gaze.pitch.toFixed(3)}`,
      yawLimit: control.limit.yaw.toFixed(3),
    });
  });
  return null;
}

/** Eases the set toward the room's truth and applies the pose on every drawn frame. */
function SetMotion({ set, pose, reducedMotion, host }: {
  readonly set: RoomSet | null;
  readonly pose: SceneRendererProps['pose'];
  readonly reducedMotion: boolean;
  readonly host: RefObject<HTMLDivElement | null>;
}) {
  const invalidate = useThree((root) => root.invalidate);
  const director = useMemo(() => createSetDirector(), []);
  const started = useRef(false);

  useLayoutEffect(() => {
    director.update(pose.set, pose.cue, performance.now(), reducedMotion);
    started.current = true;
    if (set) applySetPose(set, director.sample(performance.now()).pose);
    invalidate();
  }, [director, invalidate, pose.cue, pose.set, reducedMotion, set]);

  useFrame(() => {
    if (!set || !started.current) return;
    const { pose: current, moving } = director.sample(performance.now());
    applySetPose(set, current);
    mark(host.current, { motion: String(moving) });
    if (moving) invalidate();
  });
  return null;
}

function readModelDataUrl(value: string): Uint8Array {
  const separator = value.indexOf(',');
  if (separator < 0 || !value.slice(0, separator).endsWith(';base64')) throw new Error('The room model must be an inline base64 asset');
  const binary = atob(value.slice(separator + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function modelBuffer(value: string): Promise<ArrayBuffer> {
  const compressed = readModelDataUrl(value);
  const header = new DataView(compressed.buffer, compressed.byteOffset, compressed.byteLength);
  const isGzip = compressed.byteLength > 2 && header.getUint8(0) === 0x1f && header.getUint8(1) === 0x8b;
  const compressedBuffer = new ArrayBuffer(compressed.byteLength);
  new Uint8Array(compressedBuffer).set(compressed);
  const bytes = isGzip
    ? await new Response(new Blob([compressedBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : compressedBuffer;
  const view = new DataView(bytes);
  if (bytes.byteLength < 28 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength) {
    throw new Error('The room model is not a valid glTF binary');
  }
  return bytes;
}

function releaseModel(gltf: GLTF): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material as unknown as Record<string, unknown>)) if (value instanceof Texture) textures.add(value);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

function RoomModel({ dataUrl, onLoaded, onFailed }: {
  readonly dataUrl: string;
  onLoaded(set: RoomSet): void;
  onFailed(): void;
}) {
  const gl = useThree((root) => root.gl);
  const [gltf, setGltf] = useState<GLTF | null>(null);
  const latest = useRef({ onLoaded, onFailed });
  useLayoutEffect(() => { latest.current = { onLoaded, onFailed }; }, [onFailed, onLoaded]);
  useEffect(() => {
    let cancelled = false;
    let loaded: { gltf: GLTF; set: RoomSet; surfaces: BoundSurfaces } | null = null;
    const draco = createRoomDracoLoader();
    void modelBuffer(dataUrl).then((buffer) => parseRoomModel(buffer, draco)).then(async (result) => {
      draco.dispose();
      if (cancelled) {
        releaseModel(result);
        return;
      }
      // The scans go on before the static meshes are joined, and before the first frame is drawn.
      const surfaces = bindHouseSurfaces(result.scene, chooseQuality(rendererName(gl.getContext())) === 'lite');
      const set = prepareRoomSet(result.scene);
      loaded = { gltf: result, set, surfaces };
      await surfaces.ready;
      if (cancelled) return;
      setGltf(result);
      latest.current.onLoaded(set);
    }).catch(() => { draco.dispose(); if (!cancelled) latest.current.onFailed(); });
    return () => {
      cancelled = true;
      draco.dispose();
      if (loaded) { loaded.surfaces.release(); releaseRoomSet(loaded.set); releaseModel(loaded.gltf); }
    };
  }, [dataUrl, gl]);

  if (!gltf) return null;
  return (
    <group
      name="annex-codex-room-model"
      position={ROOM_MODEL_PLACEMENT.position}
      rotation={ROOM_MODEL_PLACEMENT.rotation}
      scale={ROOM_MODEL_PLACEMENT.scale}
    >
      <primitive object={gltf.scene} dispose={null} />
    </group>
  );
}

type SpotSpec = typeof OUTLINE_LIGHTING.task | typeof OUTLINE_LIGHTING.window;

function createSpot(spec: SpotSpec): SpotLight {
  const light = new SpotLight(lightColour(spec.kelvin), spec.intensity, spec.distance, spec.angle, spec.penumbra, 2);
  light.position.fromArray(spec.position);
  light.target.position.fromArray(spec.target);
  // The task lamp alone casts: the arms shade the bed. The window's glow is soft and casts nothing.
  light.castShadow = spec.shadow;
  light.shadow.mapSize.set(spec.shadowMap, spec.shadowMap);
  light.shadow.camera.near = 0.3;
  light.shadow.camera.far = 9;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.02;
  light.shadow.radius = 4;
  return light;
}

/** The room's fixed lights (see OUTLINE_LIGHTING). All are static, so they stay in the bake's hash. */
function RoomLights() {
  const { points } = OUTLINE_LIGHTING;
  const spots = useMemo(() => [createSpot(OUTLINE_LIGHTING.task), createSpot(OUTLINE_LIGHTING.window)], []);
  useEffect(() => () => { for (const spot of spots) spot.dispose(); }, [spots]);
  const colours = useMemo(() => points.map((light) => lightColour(light.kelvin)), [points]);
  return (
    <>
      {spots.map((spot, index) => (
        <group key={index}>
          <primitive object={spot} dispose={null} />
          <primitive object={spot.target} dispose={null} />
        </group>
      ))}
      {points.map((light, index) => (
        <pointLight key={light.id} color={colours[index] ?? '#ffffff'} position={light.position} intensity={light.intensity} distance={light.distance} decay={2} />
      ))}
    </>
  );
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

/** A thin hull behind the fitting, a constant width on screen, and nothing else about it changes. */
function Outline({ set, nodes }: { set: RoomSet | null; nodes: readonly string[] }) {
  const { gl, invalidate, size } = useThree();
  const group = useRef<Group>(null);
  const material = useMemo(() => new ShaderMaterial({
    side: BackSide,
    toneMapped: false,
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    uniforms: { resolution: { value: new Vector2(1, 1) }, pixels: { value: OUTLINE_PIXELS }, colour: { value: new Color(OUTLINE_COLOUR) } },
  }), []);
  useEffect(() => () => material.dispose(), [material]);

  useEffect(() => {
    const resolution = material.uniforms['resolution'];
    if (resolution) gl.getDrawingBufferSize(resolution.value as Vector2);
    invalidate();
  }, [gl, invalidate, material, size]);

  useEffect(() => {
    const holder = group.current;
    if (!holder) return;
    holder.clear();
    if (set) {
      for (const source of hotspotMeshes(set.root, nodes)) {
        const hull = new Mesh(source.geometry as BufferGeometry, material);
        hull.matrixAutoUpdate = false;
        hull.userData['source'] = source;
        holder.add(hull);
      }
    }
    invalidate();
  }, [invalidate, material, nodes, set]);

  useFrame(() => {
    for (const hull of group.current?.children ?? []) followSource(hull);
  });
  return <group ref={group} userData={{ bake: 'dynamic' }} />;
}

interface PointerOptions {
  readonly surface: HTMLElement;
  readonly camera: Camera;
  /** The fitting under a ray, or none. */
  pick(raycaster: Raycaster): string | null;
  /** The pointer is over, or has left, a fitting. */
  onLight(hotspot: string | null): void;
  onHotspot(hotspot: string): void;
  /** A drag past the tap slop: the pixels moved since the last report. */
  onLook(dx: number, dy: number): void;
}

/**
 * One pointer on the scene. A press that lifts where it went down is a tap on what lay under it; a
 * press that travels looks around and taps nothing. A mouse with no button down only hovers.
 */
export function attachScenePointer({ surface, camera, pick, onLight, onHotspot, onLook }: PointerOptions): () => void {
  const raycaster = new Raycaster();
  const point = new Vector2();
  let held: { pointer: number; x: number; y: number; lastX: number; lastY: number; hotspot: string | null; looking: boolean } | null = null;

  function at(clientX: number, clientY: number): string | null {
    const bounds = surface.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    point.set(((clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((clientY - bounds.top) / bounds.height) * 2);
    raycaster.setFromCamera(point, camera);
    return pick(raycaster);
  }

  function under(event: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>): string | null {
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

  function light(hotspot: string | null): void {
    surface.style.cursor = hotspot === null ? (held?.looking ? 'grabbing' : 'grab') : 'pointer';
    onLight(hotspot);
  }

  function pointerMove(event: PointerEvent): void {
    if (held === null) {
      if (event.pointerType === 'mouse') light(under(event));
      return;
    }
    if (held.pointer !== event.pointerId) return;
    if (!held.looking && Math.hypot(event.clientX - held.x, event.clientY - held.y) <= TAP_SLOP_PIXELS) return;
    if (!held.looking) { held.looking = true; light(null); }
    onLook(event.clientX - held.lastX, event.clientY - held.lastY);
    held.lastX = event.clientX;
    held.lastY = event.clientY;
  }

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    held = { pointer: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, hotspot: under(event), looking: false };
    surface.setPointerCapture?.(event.pointerId);
    light(held.hotspot);
  }

  function pointerUp(event: PointerEvent): void {
    if (held === null || held.pointer !== event.pointerId) return;
    const tapped = !held.looking && Math.hypot(event.clientX - held.x, event.clientY - held.y) <= TAP_SLOP_PIXELS ? held.hotspot : null;
    held = null;
    light(event.pointerType === 'mouse' ? under(event) : null);
    if (tapped !== null) onHotspot(tapped);
  }

  function drop(): void {
    held = null;
    light(null);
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
    && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('.annex-codex-detail, [role="dialog"]') !== null);
}

function Pointer({ scene: props, set, host, look }: {
  readonly scene: SceneRendererProps;
  readonly set: RoomSet | null;
  readonly host: RefObject<HTMLDivElement | null>;
  readonly look: RefObject<LookControl>;
}) {
  const { camera, gl, invalidate } = useThree();
  const [lit, setLit] = useState<string | null>(null);
  const latest = useRef({ props, set });
  useEffect(() => { latest.current = { props, set }; });

  useEffect(() => attachScenePointer({
    surface: gl.domElement,
    camera,
    pick: (raycaster) => {
      const current = latest.current;
      return current.set ? hotspotForRay(raycaster, current.set.root, current.props.pose.hotspots) : null;
    },
    onLight: (hotspot) => {
      mark(host.current, { hotspot: hotspot ?? '' });
      setLit(hotspot);
    },
    onHotspot: (hotspot) => latest.current.props.onHotspot(hotspot),
    onLook: (dx, dy) => {
      look.current.drag(dx, dy);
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

  const outlined = lit ?? props.focused ?? null;
  const nodes = useMemo(() => outlined ? HOTSPOT_NODES[outlined] ?? [] : [], [outlined]);
  useEffect(() => { invalidate(); }, [invalidate, nodes]);
  return <Outline set={set} nodes={nodes} />;
}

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

function AnnexCodexLighting({ loadAssets, onReady, onError }: {
  readonly loadAssets?: SceneRendererProps['loadBakedAssets'];
  onReady(): void;
  onError(): void;
}) {
  const { gl, scene } = useThree();
  const latest = useRef({ onReady, onError });
  useLayoutEffect(() => { latest.current = { onReady, onError }; }, [onError, onReady]);
  const bakedReady = useCallback(() => {
    const bakeDisabled = import.meta.env.DEV && new URLSearchParams(location.search).get('bake') === 'off';
    const expected = usesLightmaps(chooseQuality(rendererName(gl.getContext()))) && !bakeDisabled;
    // The lightmapped copies arrive with the bake; every opaque mesh then casts and takes the lamp's shadow.
    scene.traverse((node) => {
      if (!(node instanceof Mesh) || node instanceof InstancedMesh) return;
      const material = Array.isArray(node.material) ? node.material[0] : node.material;
      const solid = material !== undefined && !material.transparent && material.opacity >= 1 && !(material instanceof ShaderMaterial);
      node.castShadow = solid;
      node.receiveShadow = solid;
    });
    if (expected && gl.domElement.dataset['baked'] !== 'annex-codex') latest.current.onError();
    else latest.current.onReady();
  }, [gl, loadAssets, scene]);
  return <BakedSpace space="annex-codex" {...(loadAssets ? { loadAssets } : {})} onReady={bakedReady} />;
}

class SceneErrorBoundary extends Component<{ onError(): void; readonly children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onError();
  }

  override render(): ReactNode {
    return this.state.failed ? <div role="img" aria-label="3D view unavailable" /> : this.props.children;
  }
}

/** The direct render's output; the look stack takes over tone mapping while it runs and hands it back. */
const OUTPUT = { toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1, outputColorSpace: SRGBColorSpace } as const;

function finishRenderer(gl: WebGLRenderer, onLost: () => void): void {
  Object.assign(gl, OUTPUT);
  gl.domElement.addEventListener('webglcontextlost', (lost) => { lost.preventDefault(); onLost(); });
}

/** Data-only scene renderer. It holds no room labels, object order or interaction rules. */
export function AnnexCodexScene(props: SceneRendererProps) {
  const { pose, reducedMotion, onReady, onError, modelDataUrl, loadBakedAssets } = props;
  const [set, setSet] = useState<RoomSet | null>(null);
  const [rendererCreated, setRendererCreated] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const [control] = useState(() => new LookControl(pose.view));
  const look = useRef(control);
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  useEffect(() => {
    if (rendererCreated) return;
    const timeout = window.setTimeout(() => latest.current.onError(), 5000);
    return () => window.clearTimeout(timeout);
  }, [rendererCreated]);
  const modelFailed = useCallback(() => { setSet(null); latest.current.onError(); }, []);
  const created = useCallback(({ gl, scene }: RootState) => {
    finishRenderer(gl, () => latest.current.onContextLost());
    scene.background = new Color(BACKGROUND);
    setRendererCreated(true);
    const current = latest.current;
    if (!current.modelDataUrl && !current.loadBakedAssets) current.onReady();
  }, []);
  return (
    <SceneErrorBoundary onError={onError}>
      <div ref={host} className="annex-codex-scene" aria-hidden="true" data-ready={set !== null}>
        <Canvas
          frameloop="demand"
          shadows
          dpr={[1, 1.5]}
          gl={{ antialias: true, powerPreference: 'high-performance' }}
          camera={{ position: [...OUTLINE_VIEWS[pose.view].position], fov: SCENE_FOV, near: 0.05, far: 40 }}
          onCreated={created}
          fallback={<div role="img" aria-label="3D view unavailable" />}
        >
          <RoomLights />
          <CameraRig view={pose.view} reducedMotion={reducedMotion} host={host} look={look} />
          <DevBakeHooks />
          {modelDataUrl ? <RoomModel dataUrl={modelDataUrl} onLoaded={setSet} onFailed={modelFailed} /> : null}
          <SetMotion set={set} pose={pose} reducedMotion={reducedMotion} host={host} />
          <Pointer scene={props} set={set} host={host} look={look} />
          {set || !modelDataUrl ? <AnnexCodexLighting loadAssets={loadBakedAssets} onReady={onReady} onError={onError} /> : null}
          <LookStack profile={OUTLINE_ROOM_LOOK} reducedMotion={reducedMotion} lamps={OUTLINE_AMBIENCE} />
        </Canvas>
      </div>
    </SceneErrorBoundary>
  );
}
