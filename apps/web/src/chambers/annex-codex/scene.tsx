import { Canvas, useThree } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { BufferGeometry, Color, Group, type Camera, InstancedMesh, Material, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, Raycaster, SphereGeometry, SpotLight, Texture, Vector2 } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { BakedSpace } from '../../baked/BakedSpace.tsx';
import { EXCHANGE_LOOK, LookStack, type AtmosphereLamp } from '../../look/index.ts';
import { usesLightmaps } from '../../baked/runtime.ts';
import { chooseQuality, rendererName } from '../../corridor/world/quality.ts';
import type { FittingPose, HitBinding, SceneMark, SceneMaterial, SceneRendererProps, SceneShape, Vector3 } from './contract.ts';
import { applyAnchoredFittingPose, applyFittingPose, applyModelFittingPoses, applyModelNodeVisibility, createRoomDracoLoader, fittingDrawingState, hitBindingForRay, parseRoomModel, prepareRoomModel, proceduralMarksForModel, ROOM_LIGHTING, ROOM_MODEL_PLACEMENT, SCENE_FOV, sceneDollyFor, sceneFovFor, sceneLiftFor } from './scene-model.ts';
import type { ModelBindPose } from './scene-model.ts';

export { applyAnchoredFittingPose, applyFittingPose, applyModelFittingPoses, applyModelNodeVisibility, fittingDrawingState, hitBindingForRay, mergeStaticMeshesByMaterial, modelPointToRoom, prepareRoomModel, proceduralMarksForModel, ROOM_MODEL_PLACEMENT } from './scene-model.ts';

const MATERIALS: Record<SceneMaterial, { colour: string; roughness: number; metalness: number }> = {
  wood: { colour: '#776247', roughness: 0.8, metalness: 0.04 },
  brass: { colour: '#b3935b', roughness: 0.36, metalness: 0.72 },
  glass: { colour: '#aabfc1', roughness: 0.2, metalness: 0.05 },
  paper: { colour: '#d8d3c5', roughness: 0.94, metalness: 0 },
  neutral: { colour: '#888782', roughness: 0.7, metalness: 0.08 },
};

const TAP_SLOP_PIXELS = 8;
/** A fingertip covers more than a pixel: a touch that misses every fitting takes the nearest one on these rings. */
const TOUCH_REACH_PIXELS = [12, 24] as const;
const TOUCH_REACH_STEPS = 8;

function Shape({ shape }: { shape: SceneShape }) {
  if (shape === 'sphere') return <sphereGeometry args={[0.5, 16, 12]} />;
  if (shape === 'cylinder') return <cylinderGeometry args={[0.45, 0.45, 1, 16]} />;
  return <boxGeometry args={[1, 1, 1]} />;
}

function Fitting({ pose, modelLoaded, modelRoot, modelBindPose, modelNodeByFitting, modelProxyFittingIds }: {
  readonly pose: FittingPose;
  readonly modelLoaded: boolean;
  readonly modelRoot: Object3D | null;
  readonly modelBindPose: ModelBindPose | null;
  readonly modelNodeByFitting: Readonly<Record<string, string>>;
  readonly modelProxyFittingIds?: readonly string[] | undefined;
}) {
  const material = MATERIALS[pose.material];
  const drawing = fittingDrawingState(pose.id, modelLoaded, modelNodeByFitting, modelProxyFittingIds);
  const group = useRef<Group>(null);
  const { invalidate } = useThree();

  useLayoutEffect(() => {
    if (!group.current) return;
    const anchorName = modelProxyFittingIds?.includes(pose.id) ? undefined : modelNodeByFitting[pose.id];
    if (modelLoaded && modelRoot && modelBindPose && anchorName) {
      applyAnchoredFittingPose(group.current, pose, modelRoot, anchorName, modelBindPose);
    } else {
      applyFittingPose(group.current, pose);
    }
    invalidate();
  }, [invalidate, modelBindPose, modelLoaded, modelNodeByFitting, modelProxyFittingIds, modelRoot, pose]);

  return (
    <group ref={group} name={pose.id} userData={{ fittingId: pose.id, bake: 'dynamic' }}>
      <mesh>
        <Shape shape={pose.shape} />
        <meshStandardMaterial
          color={material.colour}
          roughness={material.roughness}
          metalness={material.metalness}
          transparent={pose.opacity !== undefined && pose.opacity < 1}
          opacity={pose.opacity ?? 1}
          colorWrite={drawing.colorWrite}
          depthWrite={drawing.depthWrite}
        />
      </mesh>
    </group>
  );
}

interface HitInteractionOptions {
  readonly surface: HTMLCanvasElement;
  readonly camera: Camera;
  readonly scene: Object3D;
  getBindings(): readonly HitBinding[];
  getModel?(): {
    readonly root: Object3D | null;
    readonly nodeByFitting: Readonly<Record<string, string>>;
    readonly proxyFittingIds?: readonly string[] | undefined;
  };
  onHit(binding: HitBinding): void;
  invalidate(): void;
}

export function attachHitInteractions({ surface, camera, scene, getBindings, getModel, onHit, invalidate }: HitInteractionOptions): () => void {
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  let held: { readonly pointerId: number; readonly x: number; readonly y: number; readonly binding: HitBinding } | null = null;

  function bindingAtPoint(clientX: number, clientY: number): HitBinding | null {
    const bounds = surface.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return null;
    pointer.set(
      ((clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((clientY - bounds.top) / bounds.height) * 2,
    );
    raycaster.setFromCamera(pointer, camera);
    const model = getModel?.();
    return hitBindingForRay(raycaster, scene, getBindings(), model?.root ?? null, model?.nodeByFitting, model?.proxyFittingIds);
  }

  function bindingAt(event: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>): HitBinding | null {
    const direct = bindingAtPoint(event.clientX, event.clientY);
    if (direct || event.pointerType !== 'touch') return direct;
    for (const reach of TOUCH_REACH_PIXELS) {
      for (let step = 0; step < TOUCH_REACH_STEPS; step += 1) {
        const angle = (step / TOUCH_REACH_STEPS) * Math.PI * 2;
        const near = bindingAtPoint(event.clientX + Math.cos(angle) * reach, event.clientY + Math.sin(angle) * reach);
        if (near) return near;
      }
    }
    return null;
  }

  function clearHeld(): void {
    held = null;
  }

  function pointerMove(event: PointerEvent): void {
    if (held !== null || event.pointerType !== 'mouse') return;
    surface.style.cursor = bindingAt(event) ? 'pointer' : 'default';
  }

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const binding = bindingAt(event);
    if (!binding) return;
    held = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, binding };
    surface.setPointerCapture?.(event.pointerId);
  }

  function pointerUp(event: PointerEvent): void {
    if (held === null || held.pointerId !== event.pointerId) return;
    const original = held;
    clearHeld();
    const dx = event.clientX - original.x;
    const dy = event.clientY - original.y;
    const binding = bindingAt(event);
    if (Math.hypot(dx, dy) <= TAP_SLOP_PIXELS
      && binding?.fittingId === original.binding.fittingId
      && binding.objectId === original.binding.objectId
      && binding.controlId === original.binding.controlId) {
      onHit(original.binding);
      invalidate();
    }
    if (event.pointerType === 'mouse') surface.style.cursor = bindingAt(event) ? 'pointer' : 'default';
  }

  function pointerCancel(): void {
    clearHeld();
  }

  function pointerLeave(): void {
    if (held === null) surface.style.cursor = 'default';
  }

  surface.addEventListener('pointermove', pointerMove);
  surface.addEventListener('pointerdown', pointerDown);
  surface.addEventListener('pointerup', pointerUp);
  surface.addEventListener('pointercancel', pointerCancel);
  surface.addEventListener('pointerleave', pointerLeave);
  return () => {
    clearHeld();
    surface.style.cursor = '';
    surface.removeEventListener('pointermove', pointerMove);
    surface.removeEventListener('pointerdown', pointerDown);
    surface.removeEventListener('pointerup', pointerUp);
    surface.removeEventListener('pointercancel', pointerCancel);
    surface.removeEventListener('pointerleave', pointerLeave);
  };
}

function SceneHitTesting({
  bindings,
  onHit,
  modelRoot,
  modelNodeByFitting,
  modelProxyFittingIds,
}: Pick<SceneRendererProps, 'onHit'> & {
  readonly bindings: readonly HitBinding[];
  readonly modelRoot: Object3D | null;
  readonly modelNodeByFitting: Readonly<Record<string, string>>;
  readonly modelProxyFittingIds?: readonly string[] | undefined;
}) {
  const { camera, gl, invalidate, scene } = useThree();
  const latest = useRef({ bindings, onHit, modelRoot, modelNodeByFitting, modelProxyFittingIds });
  useEffect(() => { latest.current = { bindings, onHit, modelRoot, modelNodeByFitting, modelProxyFittingIds }; }, [bindings, modelNodeByFitting, modelProxyFittingIds, modelRoot, onHit]);
  useEffect(() => attachHitInteractions({
    surface: gl.domElement,
    camera,
    scene,
    getBindings: () => latest.current.bindings,
    getModel: () => ({
      root: latest.current.modelRoot,
      nodeByFitting: latest.current.modelNodeByFitting,
      proxyFittingIds: latest.current.modelProxyFittingIds,
    }),
    onHit: (binding) => latest.current.onHit(binding),
    invalidate,
  }), [camera, gl, invalidate, scene]);
  return null;
}

function frameCamera(camera: Camera, position: Vector3, target: Vector3, width: number, height: number): void {
  const reach = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]);
  const dolly = height > 0 ? sceneDollyFor(width / height, reach) : 0;
  camera.position.set(
    position[0] + (target[0] - position[0]) * dolly,
    position[1] + (target[1] - position[1]) * dolly,
    position[2] + (target[2] - position[2]) * dolly,
  );
  camera.lookAt(...target);
  if (camera instanceof PerspectiveCamera) {
    if (height > 0) {
      camera.fov = sceneFovFor(width / height);
      const lift = sceneLiftFor(width / height);
      if (lift > 0) camera.setViewOffset(width, height, 0, Math.round(height * lift), width, height);
      else camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
  }
}

function SceneCamera({ position, target }: { position: Vector3; target: Vector3 }) {
  const { camera, invalidate, size } = useThree();
  useEffect(() => {
    frameCamera(camera, position, target, size.width, size.height);
    invalidate();
  }, [camera, invalidate, position, size.height, size.width, target]);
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

function RoomModel({ dataUrl, pose, restFittings, onLoaded, onFailed }: {
  readonly dataUrl: string;
  readonly pose: SceneRendererProps['pose'];
  readonly restFittings: readonly FittingPose[];
  onLoaded(modelRoot: Object3D, bindPose: ModelBindPose): void;
  onFailed(): void;
}) {
  const [gltf, setGltf] = useState<GLTF | null>(null);
  const bindPose = useRef<ModelBindPose | null>(null);
  const latest = useRef({ onLoaded, onFailed, pose, restFittings });
  useLayoutEffect(() => {
    latest.current = { onLoaded, onFailed, pose, restFittings };
  }, [onFailed, onLoaded, pose, restFittings]);
  useLayoutEffect(() => {
    if (!gltf || !bindPose.current) return;
    const current = latest.current;
    applyModelFittingPoses(
      gltf.scene,
      current.pose.fittings,
      current.pose.modelNodeByFitting ?? {},
      current.pose.modelPoseFittingIds ?? [],
      current.restFittings,
      bindPose.current,
    );
    applyModelNodeVisibility(gltf.scene, current.pose.modelNodeVisibilityByName ?? {});
  }, [gltf, pose, restFittings]);
  useEffect(() => {
    let cancelled = false;
    let loaded: GLTF | null = null;
    const draco = createRoomDracoLoader();
    void modelBuffer(dataUrl).then((buffer) => parseRoomModel(buffer, draco)).then((result) => {
      draco.dispose();
      if (cancelled) {
        releaseModel(result);
        return;
      }
      const current = latest.current;
      const capturedBindPose = prepareRoomModel(result.scene, current.pose, current.restFittings);
      bindPose.current = capturedBindPose;
      loaded = result;
      setGltf(result);
      current.onLoaded(result.scene, capturedBindPose);
    }).catch(() => { draco.dispose(); if (!cancelled) latest.current.onFailed(); });
    return () => {
      cancelled = true;
      draco.dispose();
      if (loaded) releaseModel(loaded);
      bindPose.current = null;
    };
  }, [dataUrl]);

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

function createWaxInstanceMesh(count: number, colour: SceneMark['colour']): InstancedMesh | null {
  if (count === 0) return null;
  const mesh = new InstancedMesh(
    new SphereGeometry(1, 6, 4),
    new MeshBasicMaterial({ color: colour === 'dark' ? '#393833' : '#e8e4d8' }),
    count,
  );
  mesh.name = `wax-${colour}`;
  return mesh;
}

function updateWaxInstanceMesh(mesh: InstancedMesh, points: readonly Vector3[]): void {
  const marker = new Object3D();
  points.forEach((point, index) => {
    marker.position.fromArray(point);
    marker.scale.setScalar(0.025);
    marker.updateMatrix();
    mesh.setMatrixAt(index, marker.matrix);
  });
  mesh.count = points.length;
  mesh.instanceMatrix.needsUpdate = true;
}

export function waxInstancesFor(points: readonly Vector3[], colour: SceneMark['colour']): InstancedMesh | null {
  const mesh = createWaxInstanceMesh(points.length, colour);
  if (!mesh) return null;
  const marker = new Object3D();
  points.forEach((point, index) => {
    marker.position.fromArray(point);
    marker.scale.setScalar(0.025);
    marker.updateMatrix();
    mesh.setMatrixAt(index, marker.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function WaxInstances({ marks, colour }: { marks: readonly SceneMark[]; colour: SceneMark['colour'] }) {
  const points = useMemo(() => marks.filter((mark) => mark.colour === colour).flatMap((mark) => mark.points), [colour, marks]);
  const instances = useMemo(() => createWaxInstanceMesh(points.length, colour), [colour, points.length]);
  const { invalidate } = useThree();
  useEffect(() => () => {
    instances?.geometry.dispose();
    const materials = instances ? (Array.isArray(instances.material) ? instances.material : [instances.material]) : [];
    for (const material of materials) material.dispose();
  }, [instances]);
  useLayoutEffect(() => {
    if (!instances) return;
    updateWaxInstanceMesh(instances, points);
    invalidate();
  }, [instances, invalidate, points]);
  return instances ? <primitive object={instances} dispose={null} /> : null;
}

/** The room's fixed lights (see ROOM_LIGHTING). All are static, so they stay in the bake's hash. */
function RoomLights() {
  const lamp = useMemo(() => {
    const light = new SpotLight(ROOM_LIGHTING.lamp.colour, ROOM_LIGHTING.lamp.intensity, 0, ROOM_LIGHTING.lamp.angle, 1, 2);
    light.position.fromArray(ROOM_LIGHTING.lamp.position);
    light.target.position.fromArray(ROOM_LIGHTING.lamp.target);
    // The lamp alone casts: the bench top shades its drawers, its foot shelf and the floor below.
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.camera.near = 0.4;
    light.shadow.camera.far = 6;
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.02;
    light.shadow.radius = 4;
    return light;
  }, []);
  useEffect(() => () => lamp.dispose(), [lamp]);
  return (
    <>
      <hemisphereLight args={[ROOM_LIGHTING.fill.sky, ROOM_LIGHTING.fill.ground, ROOM_LIGHTING.fill.intensity]} />
      <primitive object={lamp} dispose={null} />
      <primitive object={lamp.target} dispose={null} />
      {([ROOM_LIGHTING.hood, ROOM_LIGHTING.shelf, ROOM_LIGHTING.entry] as const).map((light) => (
        <pointLight key={light.position.join(',')} color={light.colour} position={light.position} intensity={light.intensity} distance={light.distance} decay={2} />
      ))}
    </>
  );
}

/** The shared finishing stack with the room's own numbers: a warm lamp pool, light air, brass that answers. */
const OUTLINE_ROOM_LOOK = {
  ...EXCHANGE_LOOK,
  ao: { ...EXCHANGE_LOOK.ao, radius: 0.24, intensity: 0.34 },
  bloom: { ...EXCHANGE_LOOK.bloom, strength: 0.12, threshold: 1.25 },
  environment: { ...EXCHANGE_LOOK.environment, intensity: 0.16 },
};

const OUTLINE_ROOM_AMBIENCE: readonly AtmosphereLamp[] = [
  { id: 'task-lamp', kind: 'desk-lamp', position: ROOM_LIGHTING.lamp.position, direction: [0, -1, 0] },
];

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

function ContextSignals({ onContextLost }: { onContextLost(): void }) {
  const { gl } = useThree();
  useEffect(() => {
    const lost = (event: Event) => {
      event.preventDefault();
      onContextLost();
    };
    gl.domElement.addEventListener('webglcontextlost', lost);
    return () => gl.domElement.removeEventListener('webglcontextlost', lost);
  }, [gl, onContextLost]);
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
      const solid = material !== undefined && !material.transparent && material.opacity >= 1;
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

/** Data-only scene renderer. It contains no room labels, object order, or interaction rules. */
export function AnnexCodexScene({ pose, reducedMotion, onHit, onReady, onContextLost, onError, modelDataUrl, loadBakedAssets }: SceneRendererProps) {
  const [modelReady, setModelReady] = useState(modelDataUrl === undefined);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [modelRoot, setModelRoot] = useState<Object3D | null>(null);
  const [modelBindPose, setModelBindPose] = useState<ModelBindPose | null>(null);
  const [rendererCreated, setRendererCreated] = useState(false);
  const latestOnError = useRef(onError);
  const restFittings = pose.restFittings ?? pose.fittings;
  const marks = useMemo(
    () => proceduralMarksForModel(pose.marks, modelLoaded, pose.modelNodeByMark ?? {}),
    [modelLoaded, pose.marks, pose.modelNodeByMark],
  );
  useLayoutEffect(() => { latestOnError.current = onError; }, [onError]);
  useEffect(() => {
    if (rendererCreated) return;
    const timeout = window.setTimeout(() => latestOnError.current(), 5000);
    return () => window.clearTimeout(timeout);
  }, [rendererCreated]);
  const markModelReady = useCallback((root: Object3D, bindPose: ModelBindPose) => { setModelRoot(root); setModelBindPose(bindPose); setModelLoaded(true); setModelReady(true); }, []);
  const markModelFailed = useCallback(() => { setModelRoot(null); setModelBindPose(null); setModelLoaded(false); onError(); }, [onError]);
  return (
    <SceneErrorBoundary onError={onError}>
      <div className="annex-codex-scene" aria-hidden="true">
        <Canvas
          frameloop="demand"
          shadows
          dpr={[1, 1.5]}
          camera={{ position: pose.camera.position, fov: SCENE_FOV, near: 0.1, far: 50 }}
          onCreated={() => {
            setRendererCreated(true);
            if (!modelDataUrl && !loadBakedAssets) onReady();
          }}
          fallback={<div role="img" aria-label="3D view unavailable" />}
        >
          <color attach="background" args={[new Color('#0b0907')]} />
          <RoomLights />
          <SceneCamera position={pose.camera.position} target={pose.camera.target} />
          <ContextSignals onContextLost={onContextLost} />
          <DevBakeHooks />
          <SceneHitTesting
            bindings={pose.hitBindings}
            onHit={onHit}
            modelRoot={modelRoot}
            modelNodeByFitting={pose.modelNodeByFitting ?? {}}
            modelProxyFittingIds={pose.modelProxyFittingIds}
          />
          {modelDataUrl ? <RoomModel
            dataUrl={modelDataUrl}
            pose={pose}
            restFittings={restFittings}
            onLoaded={markModelReady}
            onFailed={markModelFailed}
          /> : null}
          {modelReady ? <AnnexCodexLighting loadAssets={loadBakedAssets} onReady={onReady} onError={onError} /> : null}
          {pose.fittings.map((fitting) => <Fitting
            key={fitting.id}
            pose={fitting}
            modelLoaded={modelLoaded}
            modelRoot={modelRoot}
            modelBindPose={modelBindPose}
            modelNodeByFitting={pose.modelNodeByFitting ?? {}}
            modelProxyFittingIds={pose.modelProxyFittingIds}
          />)}
          <WaxInstances marks={marks} colour="dark" />
          <WaxInstances marks={marks} colour="light" />
          <LookStack profile={OUTLINE_ROOM_LOOK} reducedMotion={reducedMotion} lamps={OUTLINE_ROOM_AMBIENCE} />
        </Canvas>
      </div>
    </SceneErrorBoundary>
  );
}
