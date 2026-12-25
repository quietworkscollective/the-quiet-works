import { Canvas, useFrame, useThree, type RootState, type ThreeEvent } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type MouseEvent as ReactMouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ACESFilmicToneMapping, Box3, Color, Mesh, MeshStandardMaterial, Object3D, OrthographicCamera, PerspectiveCamera,
  Quaternion, Raycaster, SRGBColorSpace, Texture, TextureLoader, Vector2, Vector3, type BufferGeometry, type Camera, type WebGLRenderer,
} from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import dracoDecoderSource from 'three/addons/libs/draco/gltf/draco_decoder.js?raw';
import { bytesFromPackedDataUrl, createGlbLoader } from '../../../assets/gltf.ts';
import { coverageSampleBounds, normalizePixelRect } from './measurements.ts';
import { withoutWorldBoxTriangles } from './diagnostic-geometry.ts';
import { useCodexBakeCallbacks } from './bake-lifecycle.ts';
import { BakedSpace } from '../../../baked/BakedSpace.tsx';
import { updateMovingLight } from '../../../baked/moving.ts';
import { LookStack } from '../../../look/index.ts';
import { CODEX_ROOM_LOOK } from './look.ts';
import { CODEX_ROOM_LIGHTING, assertCodexLightingContract } from './lighting.ts';
import { codexIdleAt, CODEX_MOTION_MS, createCodexPoseDirector, presentationSerialToSettle } from './pose.ts';
import { cameraFrameForFeedback, cameraPoseFor, easedCameraPose, screenForWidth, type CodexCameraPose } from './stage.ts';
import { adoptAtlasCharts, applyCodexPose, captureMovingPoses, CODEX_MATERIAL_ATLASES, codexAtlasForPath, bindCodexAtlas, codexCamera, hitBindingForIntersection, hitBindingForName, prepareCodexModel, projectAnchor, projectAuthorityFields, releaseCodexModel, type CodexBindPose } from './scene-model.ts';
import { codexRoomBakeReady } from './bake-ready.ts';
import { createCodexPrintTexture, loadCodexPrintFonts, normalizePhysicalPrintFields } from './lettering.ts';
import type { CodexPrintData } from '../sealed.ts';
import type { HitBinding, StationId } from '../contract.ts';
import type { CodexRoomState } from '../model.ts';
import type { CodexRoomRig, RigAnchor } from './rig-types.ts';

export interface CodexRoomCoverageSample {
  readonly station: StationId;
  readonly yawDegrees: number;
  readonly sampledPixels: number;
  readonly exposedPixels: number;
  readonly cornerRaySamples: number;
  readonly uncoveredCornerRays: number;
  readonly removedShellTriangles: number;
  readonly firstHitMeshCounts: Readonly<Record<string, number>>;
}

export interface CodexRoomVisualHook {
  version: 1;
  viewYawDegrees: number;
  masks: {
    floor: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
    offPool: readonly ({ readonly name: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number })[];
  };
  authorityFields: Readonly<Record<string, { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly visible: boolean } | null>>;
  renderer: { readonly drawCalls: number; readonly triangles: number; readonly drawCallsPeak: number; readonly trianglesPeak: number };
  coverage: CodexRoomCoverageSample;
  /** The named surface first seen through each cell of a grid over the view, row by row; empty for any other. */
  visibleSurfaces(columns: number, rows: number): readonly string[];
  setDiagnosticCoverageMode(mode: 'magenta' | 'missing-edge-return' | 'off'): void;
  setDiagnosticYaw(yaw: number): void;
}

export interface CodexRoomSceneProps {
  readonly state: CodexRoomState;
  readonly bindings: readonly HitBinding[];
  readonly reducedMotion: boolean;
  readonly physicalFields: Readonly<Partial<Record<keyof CodexPrintData, string>>>;
  readonly sceneBand?: MutableRefObject<HTMLElement | null>;
  readonly rigSource?: CodexRoomRig;
  readonly modelUrl?: string;
  onPressDown(binding: HitBinding): void;
  onPressCancel(): void;
  onHit(binding: HitBinding): void;
  onDragLook(dx: number, dy: number): void;
  onDiagnosticYaw(yaw: number): void;
  onPresentationSettled(serial: number): void;
  onReady(): void;
  onContextLost(): void;
  onError(): void;
}

const BACKGROUND = '#0F0C09';
const OFF_POOL_SURFACES = ['CR_Shell', 'CR_Bench', 'CR_Window', 'CR_Shelf', 'CR_DoorFrame'];
const MEASURED_SURFACES = ['CR_Floor', ...OFF_POOL_SURFACES];
const CODEX_RIGS = import.meta.glob<{ default: CodexRoomRig }>('../rig.json', { eager: true });
const CODEX_MODELS = import.meta.glob<string>('../assets/codex-room-runtime.glb.gz', { eager: true, query: '?url&inline', import: 'default' });
const CODEX_TEXTURES = import.meta.glob<string>('../assets/codex-room-*.webp', { eager: true, query: '?url', import: 'default' });
const bundledRig = Object.values(CODEX_RIGS)[0]?.default;
const bundledModelUrl = Object.values(CODEX_MODELS)[0];

function keyFor(binding: HitBinding): string { return `${binding.object}:${binding.part}`; }

function createDracoLoader(): DRACOLoader {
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

function releaseTextures(textures: readonly Texture[]): void { textures.forEach((texture) => texture.dispose()); }

async function loadAtlases(root: Object3D, cancelled: () => boolean): Promise<readonly Texture[]> {
  const loader = new TextureLoader();
  const loaded: Texture[] = [];
  await Promise.all(Object.entries(CODEX_TEXTURES).map(async ([path, url]) => {
    try {
      const texture = await loader.loadAsync(url);
      if (cancelled()) { texture.dispose(); return; }
      texture.anisotropy = 4;
      const group = codexAtlasForPath(path);
      const orm = path.includes('-orm.');
      if (!orm) texture.colorSpace = SRGBColorSpace;
      texture.userData = { ...texture.userData, codexGroup: group, codexOrm: orm };
      loaded.push(texture);
    } catch { /* An unavailable atlas is reported by the bake binding, then the room opens in text mode. */ }
  }));
  for (const group of CODEX_MATERIAL_ATLASES) {
    const textures = loaded.filter((texture) => texture.userData['codexGroup'] === group);
    bindCodexAtlas(root, group, textures.find((texture) => !texture.userData['codexOrm']), textures.find((texture) => texture.userData['codexOrm']));
  }
  return loaded;
}

function applyPrintAtlas(root: Object3D, fields: Readonly<Partial<Record<keyof CodexPrintData, string>>>): Texture {
  const print = createCodexPrintTexture(normalizePhysicalPrintFields(fields));
  bindCodexAtlas(root, 'prints', print.texture);
  return print.texture;
}

function hiddenByOcclusion(root: Object3D, rig: CodexRoomRig, camera: Camera, raycaster: Raycaster, point: { readonly x: number; readonly y: number }, width: number, height: number, target: HitBinding): boolean {
  const ndc = new Vector2(point.x / width * 2 - 1, 1 - point.y / height * 2);
  raycaster.setFromCamera(ndc, camera);
  const nearest = raycaster.intersectObject(root, true).find((hit) => hit.object.userData['codexNonOccluding'] !== true);
  if (!nearest) return true;
  const nearestBinding = hitBindingForIntersection(rig, root, [nearest]);
  return !nearestBinding || nearestBinding.object !== target.object || nearestBinding.part !== target.part;
}

function projectObjectBounds(root: Object3D, name: string, camera: Camera, width: number, height: number) {
  const object = root.getObjectByName(name);
  if (!object || !(width > 0) || !(height > 0)) return null;
  root.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const box = new Box3().setFromObject(object);
  if (box.isEmpty()) return null;
  const points = [
    new Vector3(box.min.x, box.min.y, box.min.z), new Vector3(box.min.x, box.min.y, box.max.z),
    new Vector3(box.min.x, box.max.y, box.min.z), new Vector3(box.min.x, box.max.y, box.max.z),
    new Vector3(box.max.x, box.min.y, box.min.z), new Vector3(box.max.x, box.min.y, box.max.z),
    new Vector3(box.max.x, box.max.y, box.min.z), new Vector3(box.max.x, box.max.y, box.max.z),
  ].map((point) => point.project(camera));
  const left = Math.max(0, Math.min(...points.map((point) => (point.x + 1) * width / 2)));
  const top = Math.max(0, Math.min(...points.map((point) => (1 - point.y) * height / 2)));
  const right = Math.min(width, Math.max(...points.map((point) => (point.x + 1) * width / 2)));
  const bottom = Math.min(height, Math.max(...points.map((point) => (1 - point.y) * height / 2)));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

function boundsFromAnchors(root: Object3D, rig: CodexRoomRig, anchorNames: readonly string[], camera: Camera, width: number, height: number) {
  const corners = anchorNames.flatMap((name) => {
    const anchor = rig.anchors[name] as RigAnchor | undefined;
    const parent = anchor ? root.getObjectByName(anchor.parent) : null;
    if (!anchor || !parent) return [];
    return [projectAnchor(root, rig, name, camera, width, height)].filter((point): point is NonNullable<typeof point> => point !== null);
  });
  if (!corners.length) return null;
  const left = Math.max(0, Math.min(...corners.map((point) => point.x)));
  const top = Math.max(0, Math.min(...corners.map((point) => point.y)));
  const right = Math.min(width, Math.max(...corners.map((point) => point.x)));
  const bottom = Math.min(height, Math.max(...corners.map((point) => point.y)));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

function activeAuthorityFields(state: CodexRoomState, fields: ReturnType<typeof projectAuthorityFields>): Readonly<Record<string, ReturnType<typeof projectAuthorityFields>[string]>> {
  const exposed: string[] = [];
  if (state.snapshot.indexRaised) exposed.push('indexBoard');
  if (state.snapshot.registerOpen) {
    if (state.snapshot.leaf === 'front') exposed.push('leaf1');
    if (state.snapshot.leaf === 'middle') exposed.push('leaf2');
    if (state.snapshot.leaf === 'back') exposed.push(state.snapshot.duplicateDown ? 'duplicate' : 'leaf3');
  }
  return Object.fromEntries(exposed.map((key) => [key, fields[key] ?? null]));
}

function CodexLighting({ onBound, onFailure }: { readonly onBound: () => void; readonly onFailure: () => void }) {
  const { gl, invalidate } = useThree();
  const handleReady = useCallback(() => {
    if (codexRoomBakeReady(gl.domElement.dataset['baked'], import.meta.env.DEV, location.search)) { invalidate(); onBound(); }
    else onFailure();
  }, [gl, invalidate, onBound, onFailure]);
  return <BakedSpace space="codex-room" onReady={handleReady} onFailure={onFailure} />;
}

function CodexMotion({ props, rig, root, bind, sceneBand, onFields }: {
  readonly props: CodexRoomSceneProps;
  readonly rig: CodexRoomRig;
  readonly root: Object3D;
  readonly bind: CodexBindPose;
  readonly sceneBand?: MutableRefObject<HTMLElement | null>;
  onFields(fields: CodexRoomVisualHook['authorityFields']): void;
}) {
  const { camera, size, set, scene } = useThree();
  const director = useMemo(() => createCodexPoseDirector(rig), [rig]);
  const currentCamera = useRef<Camera>(camera);
  const perspective = useRef(camera instanceof PerspectiveCamera ? camera : new PerspectiveCamera(40, size.width / Math.max(1, size.height), 0.01, 60));
  // Marked manual so the canvas never replaces the metric frustum with its pixel size on resize.
  const orthographic = useMemo(() => Object.assign(new OrthographicCamera(-0.3, 0.3, 0.3, -0.3, 0.01, 60), { manual: true }), []);
  const currentCameraPose = useRef<CodexCameraPose | null>(null);
  const cameraMotion = useRef<{ readonly serial: number; readonly start: number; readonly duration: number; readonly from: CodexCameraPose; readonly to: CodexCameraPose } | null>(null);
  const handledSerial = useRef(0);
  const elapsed = useRef(0);
  const lastAuthorityFields = useRef<CodexRoomVisualHook['authorityFields']>({});
  const emittedSettled = useRef(new Set<number>());
  const diffuseLevels = useRef(new Map<MeshStandardMaterial, number>());

  const cameraFor = useCallback((pose: CodexCameraPose) => {
    const next = pose.projection === 'orthographic' ? orthographic : perspective.current;
    if (currentCamera.current !== next) {
      currentCamera.current = next;
      set({ camera: next });
    }
    codexCamera(next, pose, size);
    currentCameraPose.current = pose;
    return next;
  }, [orthographic, set, size]);

  useEffect(() => () => {
    director.dispose();
    sceneBand?.current?.setAttribute('data-motion', 'false');
  }, [director, sceneBand, scene]);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    // The lighting workbench reads each moving node's pose samples from the live model.
    scene.userData['bakeMovingPoses'] = () => captureMovingPoses(root, rig, bind);
    return () => { delete scene.userData['bakeMovingPoses']; };
  }, [scene, root, rig, bind]);

  useLayoutEffect(() => {
    director.update(props.state, performance.now(), props.reducedMotion);
  }, [director, props.reducedMotion, props.state]);

  useLayoutEffect(() => {
    const feedback = props.state.feedback;
    const nextScreen = screenForWidth(size.width);
    const pose = cameraPoseFor(rig, props.state, nextScreen, { yaw: props.state.yaw, pitch: 0 }, cameraFrameForFeedback(props.state));
    if (feedback && feedback.serial !== handledSerial.current) {
      handledSerial.current = feedback.serial;
      const duration = CODEX_MOTION_MS[feedback.motionRecipeId];
      if (duration > 0 && !props.reducedMotion) {
        const from = cameraMotion.current?.to ?? currentCameraPose.current ?? pose;
        cameraMotion.current = { serial: feedback.serial, start: performance.now(), duration, from, to: pose };
      } else {
        cameraMotion.current = null;
        cameraFor(pose);
      }
    } else if (!currentCameraPose.current) {
      cameraMotion.current = null;
      cameraFor(pose);
    } else if (currentCameraPose.current.projection !== pose.projection || size.width > 0) {
      const motion = cameraMotion.current;
      if (!motion) cameraFor(pose);
    }
  }, [cameraFor, props.reducedMotion, props.state, rig, size.width]);

  useFrame((_state, delta) => {
    const now = performance.now();
    const sample = director.sample(now);
    const feedback = props.state.feedback;
    sceneBand?.current?.setAttribute('data-motion', sample.moving && feedback?.serial === sample.serial ? feedback.motionRecipeId : 'false');
    applyCodexPose(root, rig, bind, sample.values);
    updateMovingLight(root, sample.values);
    const motion = cameraMotion.current;
    if (motion) {
      const progress = Math.min(1, Math.max(0, (now - motion.start) / motion.duration));
      cameraFor(easedCameraPose(motion.from, motion.to, progress));
      if (progress >= 1) cameraMotion.current = null;
    }

    const settledMotionSerial = presentationSerialToSettle(props.state, sample);
    if (settledMotionSerial !== null && !emittedSettled.current.has(settledMotionSerial)) {
      emittedSettled.current.add(settledMotionSerial);
      props.onPresentationSettled(settledMotionSerial);
    }

    if (document.visibilityState !== 'hidden') {
      elapsed.current += delta;
      const idle = codexIdleAt(elapsed.current, props.reducedMotion);
      for (const [name, degrees] of [['lampShade', idle.shadeDegrees], ['lampCord', idle.cordDegrees]] as const) {
        const node = root.getObjectByName(name);
        const base = bind.nodes.get(name);
        const joint = rig.joints[name];
        if (!node || !base || !joint) continue;
        node.quaternion.copy(base.quaternion).multiply(new Quaternion().setFromAxisAngle(new Vector3(...joint.axis).normalize(), degrees * Math.PI / 180));
      }
      const diffuser = root.getObjectByName('CR_Diffuser__geometry');
      if (diffuser instanceof Mesh) {
        for (const material of (Array.isArray(diffuser.material) ? diffuser.material : [diffuser.material])) {
          if (!(material instanceof MeshStandardMaterial)) continue;
          const base = diffuseLevels.current.get(material) ?? material.emissiveIntensity;
          diffuseLevels.current.set(material, base);
          material.emissiveIntensity = base * idle.diffuser;
        }
      }
    }

    const activeCamera = currentCamera.current;
    const projected = projectAuthorityFields(root, rig, activeCamera, size.width, size.height);
    const exposed = activeAuthorityFields(props.state, projected);
    if (JSON.stringify(exposed) !== JSON.stringify(lastAuthorityFields.current)) {
      lastAuthorityFields.current = exposed;
      onFields(exposed);
    }
  });

  const bindingForEvent = (event: ThreeEvent<PointerEvent>) => {
    const binding = hitBindingForIntersection(rig, root, event.intersections);
    return binding && props.bindings.find((entry) => entry.part === binding.part && entry.object === binding.object) ? binding : null;
  };
  const pointerDown = (event: ThreeEvent<PointerEvent>) => {
    const binding = bindingForEvent(event);
    if (!binding || props.state.sheet) return;
    event.stopPropagation();
    props.onPressDown(binding);
  };
  const click = (event: ThreeEvent<MouseEvent>) => {
    const binding = bindingForEvent(event as unknown as ThreeEvent<PointerEvent>);
    if (!binding || props.state.sheet) return;
    event.stopPropagation();
    props.onHit(binding);
  };

  return <primitive object={root} dispose={null} onPointerDown={pointerDown} onClick={click} />;
}

function CodexHitProjection({ props, rig, root, nodes, fields }: {
  readonly props: CodexRoomSceneProps;
  readonly rig: CodexRoomRig;
  readonly root: Object3D;
  readonly nodes: MutableRefObject<Map<string, HTMLButtonElement>>;
  readonly fields: CodexRoomVisualHook['authorityFields'];
}) {
  const { camera, raycaster, size } = useThree();
  useFrame(() => {
    const centers: { readonly x: number; readonly y: number }[] = [];
    const ordered = props.bindings.slice().sort((a, b) => Number(a.part === 'binder-assembly') - Number(b.part === 'binder-assembly'));
    for (const binding of ordered) {
      const node = nodes.current.get(keyFor(binding));
      if (!node) continue;
      const point = projectAnchor(root, rig, binding.anchor, camera, size.width, size.height);
      const reason = !point ? 'unprojectable'
        : point.x < 22 || point.x > size.width - 22 || point.y < 58 || point.y > size.height - 22 ? 'outside-canvas'
          : hiddenByOcclusion(root, rig, camera, raycaster, point, size.width, size.height, binding) ? 'occluded'
            : null;
      if (reason || !point) {
        node.hidden = true;
        continue;
      }
      const tooClose = binding.part !== 'binder-assembly' && centers.some((center) => Math.hypot(center.x - point.x, center.y - point.y) < 48);
      if (tooClose) { node.hidden = true; continue; }
      node.style.left = `${point.x}px`;
      node.style.top = `${point.y}px`;
      node.hidden = false;
      centers.push({ x: point.x, y: point.y });
    }
    const physicalKeys = [
      ['indexBoard', 'indexBoard'], ['leaf3', 'leaf3'], ['duplicate', 'duplicate'],
    ] as const;
    for (const [physicalKey, projectedKey] of physicalKeys) {
      const node = nodes.current.get(`field:${physicalKey}`);
      const bounds = fields[projectedKey];
      if (!node) continue;
      if (!bounds?.visible) { node.hidden = true; continue; }
      node.style.left = `${bounds.x}px`; node.style.top = `${bounds.y}px`;
      node.style.width = `${bounds.width}px`; node.style.height = `${bounds.height}px`;
      node.hidden = false;
    }
  });
  return null;
}

function DevBakeHooks({ props, rig, root }: {
  readonly props: CodexRoomSceneProps;
  readonly rig: CodexRoomRig;
  readonly root: Object3D;
}) {
  const camera = useThree((state) => state.camera);
  const { scene, gl, setFrameloop, raycaster, size } = useThree();
  const peaks = useRef({ drawCalls: 0, triangles: 0 });
  const hookRef = useRef<CodexRoomVisualHook | null>(null);
  const callbackRef = useRef(props.onDiagnosticYaw);
  const propsRef = useRef(props);
  const viewRef = useRef(camera);
  const removedShellTriangles = useRef(0);
  useLayoutEffect(() => {
    callbackRef.current = props.onDiagnosticYaw;
    propsRef.current = props;
    viewRef.current = camera;
  });

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const originalBackground = scene.background?.clone() ?? new Color(BACKGROUND);
    const shellGeometry = new Map<Mesh, BufferGeometry>();
    const diagnosticShellGeometry = new Map<Mesh, BufferGeometry>();
    const doorReturn = new Box3(new Vector3(-1.412, -0.012, -0.792), new Vector3(-1.248, 2.662, 0.032));
    const dev = window as Window & { __tqwScene?: typeof scene; __tqwGl?: typeof gl; __tqwFreeze?: () => void; __codexRoomVisual?: CodexRoomVisualHook };
    dev.__tqwScene = scene;
    dev.__tqwGl = gl;
    dev.__tqwFreeze = () => setFrameloop('never');
    const hook: CodexRoomVisualHook = {
      version: 1, viewYawDegrees: propsRef.current.state.yaw * 180 / Math.PI,
      masks: { floor: null, offPool: [] }, authorityFields: {},
      renderer: { drawCalls: 0, triangles: 0, drawCallsPeak: 0, trianglesPeak: 0 },
      coverage: { station: propsRef.current.state.station, yawDegrees: propsRef.current.state.yaw * 180 / Math.PI, sampledPixels: 0, exposedPixels: 0, cornerRaySamples: 0, uncoveredCornerRays: 0, removedShellTriangles: 0, firstHitMeshCounts: {} },
      setDiagnosticCoverageMode(next) {
        scene.background = next === 'off' ? originalBackground.clone() : new Color('#ff00ff');
        if (next === 'missing-edge-return') scene.traverse((object) => {
          if (object instanceof Mesh && object.name === 'CR_Shell__geometry') {
            if (!shellGeometry.has(object)) shellGeometry.set(object, object.geometry);
          }
        });
        if (next === 'missing-edge-return' && shellGeometry.size === 0) {
          throw new Error('The diagnostic edge-return cutout requires the Codex Room shell mesh.');
        }
        removedShellTriangles.current = 0;
        for (const [mesh, original] of shellGeometry) {
          if (next === 'missing-edge-return') {
            let cut = diagnosticShellGeometry.get(mesh);
            if (!cut) {
              cut = withoutWorldBoxTriangles(mesh, doorReturn);
              diagnosticShellGeometry.set(mesh, cut);
            }
            removedShellTriangles.current += Math.floor((original.getIndex()?.count ?? original.getAttribute('position')?.count ?? 0) / 3)
              - Math.floor((cut.getIndex()?.count ?? 0) / 3);
            mesh.geometry = cut;
          } else {
            mesh.geometry = original;
            removedShellTriangles.current = 0;
          }
        }
        gl.renderLists.dispose();
      },
      visibleSurfaces(columns, rows) {
        const view = viewRef.current;
        const caster = new Raycaster();
        root.updateMatrixWorld(true);
        return Array.from({ length: columns * rows }, (_, index) => {
          const x = (index % columns + 0.5) / columns;
          const y = (Math.floor(index / columns) + 0.5) / rows;
          caster.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), view);
          const hit = caster.intersectObject(root, true).find((entry) => entry.object.userData['codexNonOccluding'] !== true);
          for (let node = hit?.object ?? null; node; node = node.parent) if (MEASURED_SURFACES.includes(node.name)) return node.name;
          return '';
        });
      },
      setDiagnosticYaw(yaw) { if (Number.isFinite(yaw)) callbackRef.current(yaw * Math.PI / 180); },
    };
    hookRef.current = hook;
    dev.__codexRoomVisual = hook;
    return () => {
      if (dev.__tqwScene === scene) delete dev.__tqwScene;
      if (dev.__tqwGl === gl) delete dev.__tqwGl;
      if (dev.__codexRoomVisual === hook) delete dev.__codexRoomVisual;
      delete dev.__tqwFreeze;
      for (const [mesh, original] of shellGeometry) mesh.geometry = original;
      for (const geometry of diagnosticShellGeometry.values()) geometry.dispose();
      scene.background = originalBackground.clone();
    };
  }, [gl, root, scene, setFrameloop]);

  useFrame(() => {
    if (!import.meta.env.DEV) return;
    const hook = hookRef.current;
    if (!hook) return;
    const width = size.width; const height = size.height;
    const floorPixels = projectObjectBounds(root, 'CR_Floor', camera, width, height);
    const offPool = OFF_POOL_SURFACES.flatMap((name) => {
      const bounds = projectObjectBounds(root, name, camera, width, height);
      return bounds ? [{ name, ...normalizePixelRect(bounds, { width, height }) }] : [];
    });
    const fieldBounds = projectAuthorityFields(root, rig, camera, width, height);
    const renderer = gl.info.render;
    peaks.current.drawCalls = Math.max(peaks.current.drawCalls, renderer.calls);
    peaks.current.triangles = Math.max(peaks.current.triangles, renderer.triangles);
    const span = coverageSampleBounds(
      boundsFromAnchors(root, rig, ['A_BinderAssembly', 'A_IndexBoard', 'A_FrameRim', 'A_DoorLever'], camera, width, height),
      { width, height },
    );
    const sampleCols = 12; const sampleRows = 8;
    let sampledPixels = 0; let exposedPixels = 0;
    const firstHitMeshCounts: Record<string, number> = {};
    if (span) {
      for (let row = 0; row < sampleRows; row += 1) for (let column = 0; column < sampleCols; column += 1) {
        const x = span.x + (column + 0.5) * span.width / sampleCols;
        const y = span.y + (row + 0.5) * span.height / sampleRows;
        raycaster.setFromCamera(new Vector2(x / width * 2 - 1, 1 - y / height * 2), camera);
        sampledPixels += 1;
        const firstHit = raycaster.intersectObject(root, true).find((hit) => hit.object.userData['codexNonOccluding'] !== true);
        if (!firstHit) exposedPixels += 1;
        else firstHitMeshCounts[firstHit.object.name] = (firstHitMeshCounts[firstHit.object.name] ?? 0) + 1;
      }
    }
    const cornerPoints = span ? [
      [span.x, span.y], [span.x + span.width, span.y], [span.x, span.y + span.height], [span.x + span.width, span.y + span.height],
    ] : [];
    const uncoveredCornerRays = cornerPoints.filter(([x, y]) => {
      raycaster.setFromCamera(new Vector2((x ?? 0) / width * 2 - 1, 1 - (y ?? 0) / height * 2), camera);
      return !raycaster.intersectObject(root, true).some((hit) => hit.object.userData['codexNonOccluding'] !== true);
    }).length;
    const state = propsRef.current.state;
    hook.viewYawDegrees = state.yaw * 180 / Math.PI;
    hook.masks = {
      floor: floorPixels ? normalizePixelRect(floorPixels, { width, height }) : null,
      offPool,
    };
    hook.authorityFields = fieldBounds;
    hook.renderer = { drawCalls: renderer.calls, triangles: renderer.triangles, drawCallsPeak: peaks.current.drawCalls, trianglesPeak: peaks.current.triangles };
    hook.coverage = {
      station: state.station, yawDegrees: state.yaw * 180 / Math.PI,
      sampledPixels, exposedPixels, cornerRaySamples: cornerPoints.length, uncoveredCornerRays,
      removedShellTriangles: removedShellTriangles.current, firstHitMeshCounts,
    };
  });
  return null;
}

class SceneBoundary extends Component<{ readonly children: ReactNode; onError(): void }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(_error: Error, _info: ErrorInfo) { this.props.onError(); }
  override render(): ReactNode { return this.state.failed ? null : this.props.children; }
}

export function CodexRoomScene(props: CodexRoomSceneProps) {
  const rig = props.rigSource ?? bundledRig ?? null;
  const modelUrl = props.modelUrl ?? bundledModelUrl;
  const [root, setRoot] = useState<Object3D | null>(null);
  const [bind, setBind] = useState<CodexBindPose | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [bakeBound, setBakeBound] = useState(false);
  const [authorityFields, setAuthorityFields] = useState<CodexRoomVisualHook['authorityFields']>({});
  const readyCalled = useRef(false);
  const latest = useRef(props);
  const contextCleanup = useRef<(() => void) | null>(null);
  const gesture = useRef<{ readonly id: number; readonly x: number; readonly y: number; lastX: number; lastY: number; maxDistance: number; dragged: boolean; horizontal: boolean } | null>(null);
  const hotspotNodes = useRef(new Map<string, HTMLButtonElement>());
  const motionHost = useRef<HTMLDivElement | null>(null);
  const loadedTextures = useRef<readonly Texture[]>([]);
  const printTexture = useRef<Texture | null>(null);
  const appliedPhysicalFields = useRef<string | null>(null);
  const onError = props.onError;
  const physicalFields = props.physicalFields;
  const bakeCallbacks = useCodexBakeCallbacks(setBakeBound, () => latest.current.onError());
  useLayoutEffect(() => { latest.current = props; }, [props]);

  useEffect(() => {
    if (!rig || !modelUrl) { onError(); return; }
    const controller = new AbortController();
    const draco = createDracoLoader();
    let loadedRoot: Object3D | null = null;
    let textures: readonly Texture[] = [];
    let print: Texture | null = null;
    void bytesFromPackedDataUrl(modelUrl).then((bytes) => createGlbLoader().setDRACOLoader(draco).parseAsync(bytes, '')).then(async (gltf) => {
      if (controller.signal.aborted) { releaseCodexModel(gltf.scene); return; }
      adoptAtlasCharts(gltf.scene);
      assertCodexLightingContract(rig);
      const modelBind = prepareCodexModel(gltf.scene, rig, latest.current.state.snapshot);
      loadedRoot = gltf.scene;
      await loadCodexPrintFonts();
      print = applyPrintAtlas(gltf.scene, latest.current.physicalFields);
      appliedPhysicalFields.current = JSON.stringify(latest.current.physicalFields);
      const atlasPromise = loadAtlases(gltf.scene, () => controller.signal.aborted).then((loaded) => { textures = loaded; });
      await atlasPromise;
      if (controller.signal.aborted) { releaseCodexModel(gltf.scene); releaseTextures(textures); print?.dispose(); return; }
      loadedTextures.current = textures;
      printTexture.current = print;
      setBind(modelBind);
      setRoot(gltf.scene);
    }).catch(() => { if (!controller.signal.aborted) latest.current.onError(); }).finally(() => draco.dispose());
    return () => {
      controller.abort();
      if (loadedRoot) releaseCodexModel(loadedRoot);
      releaseTextures(textures);
      print?.dispose();
      loadedTextures.current = [];
      printTexture.current = null;
      setRoot(null); setBind(null); setBakeBound(false); setRendererReady(false); readyCalled.current = false;
    };
  }, [modelUrl, onError, rig]);

  useEffect(() => {
    if (!root || appliedPhysicalFields.current === JSON.stringify(physicalFields)) return;
    let cancelled = false;
    let next: Texture | null = null;
    void loadCodexPrintFonts().then(() => {
      if (cancelled) return;
      next = applyPrintAtlas(root, physicalFields);
      const previous = printTexture.current;
      printTexture.current = next;
      appliedPhysicalFields.current = JSON.stringify(physicalFields);
      previous?.dispose();
    }).catch(() => { if (!cancelled) onError(); });
    return () => { cancelled = true; };
  }, [onError, physicalFields, root]);

  useEffect(() => {
    if (!rendererReady || !root || !bind || !bakeBound || readyCalled.current) return;
    readyCalled.current = true;
    latest.current.onReady();
  }, [bakeBound, bind, rendererReady, root]);

  useEffect(() => () => { contextCleanup.current?.(); contextCleanup.current = null; }, []);

  const onCanvasCreated = useCallback(({ gl, scene }: RootState) => {
    const renderer = gl as WebGLRenderer;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = CODEX_ROOM_LIGHTING.exposure;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.info.autoReset = true;
    scene.background = new Color(BACKGROUND);
    setRendererReady(true);
    const lost = (event: Event) => { event.preventDefault(); latest.current.onContextLost(); };
    renderer.domElement.addEventListener('webglcontextlost', lost, false);
    contextCleanup.current?.();
    contextCleanup.current = () => renderer.domElement.removeEventListener('webglcontextlost', lost, false);
  }, []);

  const gestureStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (props.state.sheet || !(event.target instanceof HTMLCanvasElement || (event.target instanceof Element && event.target.closest('.cr-hotspot')))) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, maxDistance: 0, dragged: false, horizontal: false };
  };
  const gestureMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.x; const dy = event.clientY - active.y;
    active.maxDistance = Math.max(active.maxDistance, Math.hypot(dx, dy));
    if (!active.dragged && active.maxDistance >= 8) {
      active.dragged = true;
      active.horizontal = Math.abs(dx) >= Math.abs(dy);
      props.onPressCancel();
    }
    if (active.dragged && active.horizontal) props.onDragLook(event.clientX - active.lastX, 0);
    active.lastX = event.clientX; active.lastY = event.clientY;
  };
  const gestureUp = (event: ReactPointerEvent<HTMLDivElement>) => { if (gesture.current?.id === event.pointerId && !gesture.current.dragged) gesture.current = null; };
  const gestureCancel = () => { gesture.current = null; props.onPressCancel(); };
  const suppressDragClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!gesture.current?.dragged) return;
    event.preventDefault(); event.stopPropagation(); gesture.current = null;
  };

  if (!rig) return null;
  const visibleBindings = props.state.sheet ? [] : props.bindings.filter((binding) => binding.station === 'all' || binding.station === props.state.station);
  const fieldKeys = ['indexBoard', 'leaf3', 'duplicate'] as const;
  return <SceneBoundary onError={props.onError}>
    <div ref={motionHost} className="cr-canvas" data-testid="cr-canvas" data-frame={props.state.frame} data-frame-ready={rendererReady && root !== null && bakeBound ? 'true' : 'false'} data-motion="false"
      onPointerDownCapture={gestureStart} onPointerMoveCapture={gestureMove} onPointerUpCapture={gestureUp}
      onPointerCancelCapture={gestureCancel} onClickCapture={suppressDragClick}>
      <Canvas aria-hidden="true" frameloop="always" dpr={[1, 1.5]} camera={{ position: [-0.387, 1.05, 1.152], fov: 40, near: 0.01, far: 60 }} onCreated={onCanvasCreated}>
        {root && bind ? <CodexMotion key={root.uuid} props={props} rig={rig} root={root} bind={bind}
          sceneBand={motionHost as MutableRefObject<HTMLElement | null>} onFields={setAuthorityFields} /> : null}
        {root ? <CodexHitProjection props={props} rig={rig} root={root} nodes={hotspotNodes} fields={authorityFields} /> : null}
        {root ? <CodexLighting onBound={bakeCallbacks.onBound} onFailure={bakeCallbacks.onFailure} /> : null}
        {root ? <LookStack profile={CODEX_ROOM_LOOK} reducedMotion={props.reducedMotion} /> : null}
        {root ? <CodexDevMount props={props} rig={rig} root={root} /> : null}
      </Canvas>
      <div className="cr-hotspots" aria-label="Visible Codex Room fittings">
        {root ? visibleBindings.map((binding) => <button key={keyFor(binding)} ref={(node) => {
          if (node) hotspotNodes.current.set(keyFor(binding), node); else hotspotNodes.current.delete(keyFor(binding));
        }} className="cr-hotspot" type="button" data-testid={`cr-hit-${binding.part}`} data-object={binding.object} data-part={binding.part}
          data-contact={props.state.press?.part === binding.part && props.state.contact === 'pressed' ? 'pressed' : props.state.feedback?.nodeIds.some((nodeName) => hitBindingForName(rig, nodeName)?.part === binding.part) ? props.state.contact : 'rest'}
          aria-label={`${binding.object}, ${binding.part}`} onPointerDown={(event) => { event.stopPropagation(); props.onPressDown(binding); }}
          onPointerCancel={props.onPressCancel} onBlur={props.onPressCancel} onClick={(event) => { event.stopPropagation(); if (!props.state.sheet) props.onHit(binding); }} />) : null}
        {root ? fieldKeys.map((key) => <span key={`field:${key}`} ref={(node) => {
          const mapKey = `field:${key}`; if (node) hotspotNodes.current.set(mapKey, node as unknown as HTMLButtonElement); else hotspotNodes.current.delete(mapKey);
        }} className="cr-field" data-testid={`cr-field-${key}`} aria-hidden="true" />) : null}
      </div>
    </div>
  </SceneBoundary>;
}

function CodexDevMount({ props, rig, root }: { readonly props: CodexRoomSceneProps; readonly rig: CodexRoomRig; readonly root: Object3D }) {
  return <DevBakeHooks props={props} rig={rig} root={root} />;
}

export { createDracoLoader, projectObjectBounds };
