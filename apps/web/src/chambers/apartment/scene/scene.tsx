import { Canvas, useFrame, useThree, type RootState, type ThreeEvent } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ErrorInfo, type MouseEvent as ReactMouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ACESFilmicToneMapping, Color, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera,
  Quaternion, SRGBColorSpace, Texture, TextureLoader, Vector2, Vector3, type WebGLRenderer,
} from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import dracoDecoderUrl from 'three/addons/libs/draco/gltf/draco_decoder.js?url&inline';
import { bytesFromDataUrl, createGlbLoader } from '../../../assets/gltf.ts';
import { BakedSpace } from '../../../baked/BakedSpace.tsx';
import { LookStack, renderWithLook } from '../../../look/index.ts';
import { objectLabel, type ApartmentState } from '../model.ts';
import type { HitBinding, VerbId } from '../contract.ts';
import { COPY } from '../copy.ts';
import { APARTMENT_AMBIENCE, APARTMENT_RENDER_LOOK, applyApartmentBulbLook, applyApartmentFloorLook, createApartmentRuntimeLights, setApartmentSofaBounceActive, setApartmentTableBounceActive, setApartmentTransmitterRevealActive } from './lighting.ts';
import { APARTMENT_TEST_CAMERA_MS, cameraPoseFor, easedCameraPose, fovForProjectedBounds, type ApartmentCameraPose, type ProjectedBounds } from './stage.ts';
import { MOBILE_SHORT_SIDE } from '../../../look/tier.ts';
import { applyApartmentPose, adoptApartmentAtlasCharts, bindApartmentAtlas, hitBindingForIntersection, isUnobstructedTargetSurface, prepareApartmentModel, projectApartmentAnchor, projectApartmentAnchorBounds, releaseApartmentModel, screenForWidth, type ApartmentBindPose } from './scene-model.ts';
import { apartmentIdleAt, createApartmentPoseDirector } from './pose.ts';
import type { ApartmentRig } from './rig-types.ts';

export interface ApartmentSceneProps {
  readonly state: ApartmentState;
  readonly bindings: readonly (HitBinding & { readonly command: string | null })[];
  readonly reducedMotion: boolean;
  readonly sceneBand?: MutableRefObject<HTMLElement | null>;
  readonly rigSource?: ApartmentRig;
  readonly modelUrl?: string;
  onPressDown(binding: HitBinding): void;
  onPressCancel(): void;
  onHit(binding: HitBinding): void;
  onDragLook(dx: number, dy: number): void;
  onReady(): void;
  onContextLost(): void;
  onError(): void;
}

const BACKGROUND = '#000000';
const SETTLED_RENDER_FRAME_COUNT = 3;
const dracoDecoderSource = new TextDecoder().decode(bytesFromDataUrl(dracoDecoderUrl));
const RECESS_ANCHORS = ['A_RecessTL', 'A_RecessTR', 'A_RecessBL', 'A_RecessBR'] as const;
const RECESS_SAMPLE_POINTS = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;
const APARTMENT_RIGS = import.meta.glob<{ default: ApartmentRig }>('../rig.json', { eager: true });
const APARTMENT_MODELS = import.meta.glob<string>('../assets/apartment-runtime.glb.gz', { eager: true, query: '?url&inline', import: 'default' });
const APARTMENT_TEXTURES = import.meta.glob<string>('../assets/atlas-apartment-*.webp', { eager: true, query: '?url', import: 'default' });
const LETTERING_TEXTURES = import.meta.glob<string>('../assets/apartment-lettering.png', { eager: true, query: '?url', import: 'default' });
const bundledRig = Object.values(APARTMENT_RIGS)[0]?.default;
const bundledModelUrl = Object.values(APARTMENT_MODELS)[0];

function bindingKey(binding: HitBinding): string { return `${binding.object}:${binding.part}`; }

function calloutBindingFor(props: ApartmentSceneProps, rig: ApartmentRig): (HitBinding & { readonly command: string | null }) | null {
  const { state } = props;
  if (!state.callout || state.sheet || state.feedback?.verbId === 'test' || state.feedback?.verbId === 'leave') return null;
  const candidates = props.bindings.filter((binding) => binding.object === state.object);
  if (state.feedback) {
    const activeNodes = new Set<string>(state.feedback.nodeIds);
    const parts = rig.assemblies[state.object].hitParts;
    return candidates.find((binding) => (parts[binding.part] ?? []).some((node) => activeNodes.has(node))) ?? candidates[0] ?? null;
  }
  return candidates[0] ?? null;
}

function targetLabel(binding: HitBinding & { readonly command: string | null }, state: ApartmentState): string {
  const verb = binding.command ? COPY.verb[binding.command as VerbId] : null;
  return `${objectLabel(binding.object, state.snapshot)}, ${binding.part}${verb ? `, ${verb}` : ''}`;
}

function belongsTo(node: Object3D, root: Object3D | null): boolean {
  let current: Object3D | null = node;
  while (current) {
    if (current === root) return true;
    current = current.parent;
  }
  return false;
}

function ApartmentHitProjection({ props, rig, root, nodes, callout }: {
  readonly props: ApartmentSceneProps;
  readonly rig: ApartmentRig;
  readonly root: Object3D;
  readonly nodes: MutableRefObject<Map<string, HTMLButtonElement>>;
  readonly callout: MutableRefObject<HTMLParagraphElement | null>;
}) {
  const { camera, raycaster, size } = useThree();
  const anchorBinding = calloutBindingFor(props, rig);
  useFrame(() => {
    const calloutNode = callout.current;
    const visibleCenters: { readonly x: number; readonly y: number }[] = [];
    const ordered = props.bindings.filter((binding) => binding.command !== null).slice().sort((left, right) => {
      const rank = (binding: HitBinding) => binding.object === 'bent-key' ? 0
        : binding.object === 'transmitter' && binding.part === 'button' ? 1
          : binding.object === 'transmitter' && binding.part === 'wheel' && props.state.frame === 'transmitter-reveal' ? 2
            : binding.object === 'repair-cover' && binding.part === 'cover-tab' ? 3 : 4;
      return rank(left) - rank(right);
    });
    for (const binding of ordered) {
      const node = nodes.current.get(bindingKey(binding));
      if (!node) continue;
      const point = projectApartmentAnchor(root, rig, binding.anchor, camera, size.width, size.height);
      const topSafeY = screenForWidth(size.width) === 'phone' ? 22 : 78;
      if (!point || point.x < 22 || point.x > size.width - 22 || point.y < topSafeY || point.y > size.height - 22) {
        node.hidden = true;
        continue;
      }
      const ndc = new Vector2(point.x / size.width * 2 - 1, 1 - point.y / size.height * 2);
      raycaster.setFromCamera(ndc, camera);
      const nearest = raycaster.intersectObject(root, true)[0];
      const nearestBinding = nearest ? hitBindingForIntersection(rig, [nearest]) : null;
      const assemblyRoot = root.getObjectByName(rig.assemblies[binding.object].root) ?? null;
      if (nearest && nearestBinding?.object !== binding.object && !belongsTo(nearest.object, assemblyRoot)) {
        node.hidden = true;
        continue;
      }
      const requiredTarget = binding.object === 'bent-key'
        || (binding.object === 'transmitter' && binding.part === 'button')
        || (binding.object === 'transmitter' && binding.part === 'wheel' && props.state.frame === 'transmitter-reveal')
        || (binding.object === 'repair-cover' && binding.part === 'cover-tab');
      const overlaps = visibleCenters.some((center) => Math.hypot(center.x - point.x, center.y - point.y) < 44);
      if (overlaps && !requiredTarget) {
        node.hidden = true;
        continue;
      }
      node.style.left = `${point.x}px`;
      node.style.top = `${point.y}px`;
      node.hidden = false;
      visibleCenters.push({ x: point.x, y: point.y });
    }
    if (!calloutNode || !anchorBinding) {
      if (calloutNode) calloutNode.hidden = true;
      return;
    }
    const point = projectApartmentAnchor(root, rig, anchorBinding.anchor, camera, size.width, size.height);
    if (!point) { calloutNode.hidden = true; return; }
    const width = calloutNode.offsetWidth;
    const height = calloutNode.offsetHeight;
    const left = Math.max(8, Math.min(size.width - width - 8, point.x + 22));
    const preferredTop = point.y - height - 10;
    const top = Math.max(76, Math.min(size.height - height - 8, preferredTop < 76 ? point.y + 20 : preferredTop));
    calloutNode.style.left = `${left}px`;
    calloutNode.style.top = `${top}px`;
    calloutNode.hidden = false;
  });
  return null;
}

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

async function modelBuffer(dataUrl: string): Promise<ArrayBuffer> {
  const packed = bytesFromDataUrl(dataUrl);
  const compressed = packed.byteLength >= 2 && new Uint8Array(packed, 0, 2)[0] === 0x1f && new Uint8Array(packed, 0, 2)[1] === 0x8b;
  const bytes = compressed ? await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : packed;
  const header = new DataView(bytes);
  if (bytes.byteLength < 28 || header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength) {
    throw new Error('Apartment model is not a valid glTF binary');
  }
  return bytes;
}

function releaseTextures(textures: readonly Texture[]): void { textures.forEach((texture) => texture.dispose()); }

function loadRoomTextures(root: Object3D, cancelled: () => boolean): Promise<readonly Texture[]> {
  const urls = Object.entries(APARTMENT_TEXTURES);
  const loader = new TextureLoader();
  const loaded: Texture[] = [];
  return Promise.all(urls.map(async ([path, url]) => {
    try {
      const texture = await loader.loadAsync(url);
      if (cancelled()) { texture.dispose(); return; }
      texture.anisotropy = 4;
      const group = path.includes('-room-') ? 'room' : 'fittings';
      const map = path.endsWith('-base.webp') ? 'base' : 'orm';
      if (map === 'base') texture.colorSpace = SRGBColorSpace;
      const prior = loaded.find((entry) => entry.userData['group'] === group && entry.userData['map'] === map);
      if (prior) prior.dispose();
      texture.userData = { ...texture.userData, group, map };
      loaded.push(texture);
      const maps = loaded.filter((entry) => entry.userData['group'] === group);
      bindApartmentAtlas(root, group, maps.find((entry) => entry.userData['map'] === 'base'), maps.find((entry) => entry.userData['map'] === 'orm'));
    } catch { /* Missing atlases leave the model's authored flat material visible. */ }
  })).then(() => loaded);
}

async function loadLettering(root: Object3D, cancelled: () => boolean): Promise<Texture | null> {
  const url = Object.values(LETTERING_TEXTURES)[0];
  if (!url) return null;
  try {
    const texture = await new TextureLoader().loadAsync(url);
    if (cancelled()) { texture.dispose(); return null; }
    texture.colorSpace = SRGBColorSpace;
    root.traverse((node) => {
      if (!(node instanceof Mesh) || node.userData['atlasGroup'] !== 'lettering' || !(node.material instanceof MeshStandardMaterial)) return;
      node.material.map = texture;
      node.material.transparent = true;
      node.material.alphaTest = 0.08;
      node.material.needsUpdate = true;
    });
    return texture;
  } catch { return null; }
}

function cameraSet(camera: PerspectiveCamera, pose: ApartmentCameraPose): void {
  camera.position.set(...pose.position);
  camera.fov = pose.fov;
  camera.lookAt(new Vector3(...pose.target));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

function fitDesktopTransmitterReveal(root: Object3D, rig: ApartmentRig, pose: ApartmentCameraPose, width: number, height: number): ApartmentCameraPose {
  if (!(width > 0 && height > 0)) return pose;
  root.updateMatrixWorld(true);
  const envelope = rig.reveals['transmitter-reveal'].desktop.envelope;
  const meshes = new Set<Mesh>();
  for (const name of envelope) {
    const node = root.getObjectByName(name);
    node?.traverse((part) => { if (part instanceof Mesh && part.visible) meshes.add(part); });
  }
  if (meshes.size === 0) return pose;

  const camera = new PerspectiveCamera(pose.fov, width / height, 0.01, 60);
  camera.position.set(...pose.position);
  camera.lookAt(new Vector3(...pose.target));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const corners: Vector3[] = [];
  for (const mesh of meshes) {
    mesh.geometry.computeBoundingBox();
    const localBounds = mesh.geometry.boundingBox;
    if (!localBounds) continue;
    const bounds = localBounds.clone().applyMatrix4(mesh.matrixWorld);
    for (let index = 0; index < 8; index += 1) {
      corners.push(new Vector3(
        index & 1 ? bounds.max.x : bounds.min.x,
        index & 2 ? bounds.max.y : bounds.min.y,
        index & 4 ? bounds.max.z : bounds.min.z,
      ));
    }
  }
  if (corners.length === 0) return pose;
  const projectedBounds = (): ProjectedBounds | null => {
    const points = corners.map((corner) => {
      const viewZ = corner.clone().applyMatrix4(camera.matrixWorldInverse).z;
      if (viewZ >= -camera.near) return null;
      const point = corner.clone().project(camera);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2 };
    });
    if (points.some((point) => point === null)) return null;
    const visible = points.filter((point): point is NonNullable<typeof point> => point !== null);
    return {
      left: Math.min(...visible.map((point) => point.x)),
      right: Math.max(...visible.map((point) => point.x)),
      top: Math.min(...visible.map((point) => point.y)),
      bottom: Math.max(...visible.map((point) => point.y)),
    };
  };

  const initialBounds = projectedBounds();
  if (!initialBounds) return pose;
  camera.fov = fovForProjectedBounds(pose.fov, initialBounds, width, height, 0.08);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return { ...pose, fov: camera.fov };
}

function RigLights({ rig, tableBounceActive, sofaBounceActive, transmitterRevealActive, compactViewport }: { readonly rig: ApartmentRig; readonly tableBounceActive: boolean; readonly sofaBounceActive: boolean; readonly transmitterRevealActive: boolean; readonly compactViewport: boolean }) {
  // Lights are rebuilt only for a new rig or viewport class, and start in the current frame's state.
  const create = () => ({ rig, compactViewport, lights: createApartmentRuntimeLights(rig, tableBounceActive, transmitterRevealActive, compactViewport) });
  const [mounted, setMounted] = useState(create);
  let current = mounted;
  if (mounted.rig !== rig || mounted.compactViewport !== compactViewport) {
    current = create();
    setMounted(current);
  }
  const lights = current.lights;
  useLayoutEffect(() => {
    setApartmentTableBounceActive(lights, tableBounceActive);
    setApartmentTransmitterRevealActive(lights, transmitterRevealActive);
    setApartmentSofaBounceActive(lights, sofaBounceActive);
  }, [lights, sofaBounceActive, tableBounceActive, transmitterRevealActive]);
  return <>{lights.map((light) => <group key={light.name}>
    <primitive object={light} />
    {light.type === 'SpotLight' ? <primitive object={(light as import('three').SpotLight).target} /> : null}
  </group>)}</>;
}

function ApartmentLighting({ onReady }: { onReady(status: 'baked' | 'fallback'): void }) {
  const { gl, invalidate } = useThree();
  const settled = useCallback(() => {
    invalidate();
    onReady(gl.domElement.dataset['baked'] === 'apartment' ? 'baked' : 'fallback');
  }, [gl, invalidate, onReady]);
  return <BakedSpace space="apartment" onReady={settled} />;
}

function ApartmentRecessMeasurement({ rig, root, output }: {
  readonly rig: ApartmentRig;
  readonly root: Object3D;
  readonly output: MutableRefObject<HTMLOutputElement | null>;
}) {
  const { camera, size, gl, raycaster } = useThree();
  const peak = useRef({ drawCalls: 0, triangles: 0 });
  useFrame(() => {
    const node = output.current;
    if (!node) return;
    const bounds = projectApartmentAnchorBounds(root, rig, RECESS_ANCHORS, camera, size.width, size.height);
    const inViewport = bounds !== null && bounds.left >= 0 && bounds.top >= 0
      && bounds.right <= size.width && bounds.bottom <= size.height;
    const recessBack = root.getObjectByName('AP_RecessBack');
    let unobstructed = false;
    if (inViewport && recessBack instanceof Mesh && bounds) {
      unobstructed = RECESS_SAMPLE_POINTS.every(([xFraction, yFraction]) => {
        const point = new Vector2(
          ((bounds.left + bounds.width * xFraction) / size.width) * 2 - 1,
          1 - ((bounds.top + bounds.height * yFraction) / size.height) * 2,
        );
        raycaster.setFromCamera(point, camera);
        const target = raycaster.intersectObject(recessBack, false)[0];
        return target !== undefined && isUnobstructedTargetSurface(target.distance, raycaster.intersectObject(root, true));
      });
    }
    const drawCalls = gl.info.render.calls;
    const triangles = gl.info.render.triangles;
    peak.current.drawCalls = Math.max(peak.current.drawCalls, drawCalls);
    peak.current.triangles = Math.max(peak.current.triangles, triangles);
    node.dataset['recessVisible'] = String(inViewport && unobstructed);
    node.dataset['recessWidth'] = bounds?.width.toFixed(2) ?? '';
    node.dataset['recessHeight'] = bounds?.height.toFixed(2) ?? '';
    node.dataset['drawCalls'] = String(drawCalls);
    node.dataset['triangles'] = String(triangles);
    node.dataset['peakDrawCalls'] = String(peak.current.drawCalls);
    node.dataset['peakTriangles'] = String(peak.current.triangles);
  });
  return null;
}

function ApartmentMotion({
  props, rig, root, bind, sceneBand,
}: {
  readonly props: ApartmentSceneProps;
  readonly rig: ApartmentRig;
  readonly root: Object3D;
  readonly bind: ApartmentBindPose;
  readonly sceneBand?: MutableRefObject<HTMLElement | null>;
}) {
  const { camera, size, invalidate } = useThree();
  const director = useMemo(() => createApartmentPoseDirector(rig), [rig]);
  const cameraTarget = useRef(new Vector3());
  const settledPose = useRef<ApartmentCameraPose | null>(null);
  const cameraMotion = useRef<{ readonly serial: number; readonly start: number; readonly from: ApartmentCameraPose; readonly to: ApartmentCameraPose } | null>(null);
  const handledSerial = useRef(0);
  const appliedFrame = useRef<string | null>(null);
  const elapsed = useRef(0);
  const materialLevels = useRef(new Map<MeshStandardMaterial, number>());
  const settledRenderFrames = useRef(0);
  const stageRig = rig;

  useEffect(() => {
    const band = sceneBand?.current;
    return () => band?.setAttribute('data-motion', 'false');
  }, [sceneBand]);

  useLayoutEffect(() => {
    settledRenderFrames.current = 0;
    sceneBand?.current?.setAttribute('data-motion', 'settling');
    director.update(props.state.snapshot, props.state.feedback, performance.now(), props.reducedMotion);
  }, [director, props.reducedMotion, props.state.feedback, props.state.snapshot, sceneBand]);

  useLayoutEffect(() => {
    settledRenderFrames.current = 0;
    sceneBand?.current?.setAttribute('data-motion', 'settling');
    const feedback = props.state.feedback;
    const isNewFeedback = feedback !== null && feedback.serial !== handledSerial.current;
    const screen = screenForWidth(size.width);
    const basePose = cameraPoseFor(stageRig, props.state.frame, props.state.station, screen, { yaw: props.state.yaw, pitch: 0 });
    const pose = props.state.frame === 'transmitter-reveal' && screen === 'desktop'
      ? fitDesktopTransmitterReveal(root, stageRig, basePose, size.width, size.height)
      : basePose;
    settledPose.current = pose;
    if (isNewFeedback && feedback.verbId === 'test' && !props.reducedMotion) {
      const from: ApartmentCameraPose = { position: camera.position.toArray() as [number, number, number], target: cameraTarget.current.toArray() as [number, number, number], fov: camera instanceof PerspectiveCamera ? camera.fov : 48 };
      cameraMotion.current = { serial: feedback.serial, start: performance.now(), from, to: pose };
    } else if (props.state.frame !== appliedFrame.current || props.state.yaw !== 0 || isNewFeedback) {
      cameraMotion.current = null;
      if (camera instanceof PerspectiveCamera) cameraSet(camera, pose);
      cameraTarget.current.set(...pose.target);
    }
    if (feedback) handledSerial.current = feedback.serial;
    appliedFrame.current = props.state.frame;
    invalidate();
  }, [camera, invalidate, props.reducedMotion, props.state.feedback, props.state.frame, props.state.station, props.state.yaw, root, sceneBand, size.height, size.width, stageRig]);

  useFrame((_state, delta) => {
    const now = performance.now();
    const sample = director.sample(now);
    const feedback = props.state.feedback;
    const moving = sample.moving && feedback?.serial === sample.serial;
    if (moving) {
      settledRenderFrames.current = 0;
      sceneBand?.current?.setAttribute('data-motion', feedback.motionRecipeId);
    } else if (settledRenderFrames.current < SETTLED_RENDER_FRAME_COUNT) {
      settledRenderFrames.current += 1;
      sceneBand?.current?.setAttribute('data-motion', 'settling');
    }
    applyApartmentPose(root, rig, bind, sample.values);
    if (camera instanceof PerspectiveCamera) {
      const motion = cameraMotion.current;
      if (motion && motion.serial === sample.serial) {
        const progress = Math.min(1, Math.max(0, (now - motion.start) / APARTMENT_TEST_CAMERA_MS));
        const pose = easedCameraPose(motion.from, motion.to, progress);
        cameraSet(camera, pose);
        cameraTarget.current.set(...pose.target);
        if (progress >= 1) cameraMotion.current = null;
      } else if (!cameraMotion.current) {
        const pose = settledPose.current;
        if (pose) {
          cameraSet(camera, pose);
          cameraTarget.current.set(...pose.target);
        }
      }
    }

    if (document.visibilityState === 'hidden') return;
    elapsed.current += delta;
    const idle = apartmentIdleAt(elapsed.current, props.reducedMotion, props.state.snapshot.phoneUp);
    const pendant = root.getObjectByName('AP_Pendant');
    const pendantBase = bind.nodes.get('AP_Pendant');
    if (pendant && pendantBase) {
      pendant.quaternion.copy(pendantBase.quaternion).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), idle.pendantDegrees * Math.PI / 180));
    }
    const pulse = (name: string, fraction: number) => {
      const node = root.getObjectByName(name);
      if (!(node instanceof Mesh)) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (!(material instanceof MeshStandardMaterial)) continue;
        const base = materialLevels.current.get(material) ?? Math.max(0.001, material.emissiveIntensity);
        materialLevels.current.set(material, base);
        material.emissiveIntensity = base * fraction;
      }
    };
    pulse('AP_FridgeIndicator', idle.fridgeIndicator);
    pulse('AP_PhonePip', idle.phonePip);
  });

  useFrame(() => {
    if (settledRenderFrames.current >= SETTLED_RENDER_FRAME_COUNT) sceneBand?.current?.setAttribute('data-motion', 'false');
  }, 1.2);

  const hit = (event: ThreeEvent<PointerEvent>) => {
    const target = hitBindingForIntersection(rig, event.intersections);
    if (!target) return null;
    const binding = props.bindings.find((entry) => entry.object === target.object && entry.part === target.part && entry.station === props.state.station);
    return binding ?? null;
  };
  const pointerDown = (event: ThreeEvent<PointerEvent>) => {
    const binding = hit(event);
    if (!binding) return;
    event.stopPropagation();
    props.onPressDown(binding);
  };
  const click = (event: ThreeEvent<MouseEvent>) => {
    const binding = hit(event as unknown as ThreeEvent<PointerEvent>);
    if (binding) { event.stopPropagation(); props.onHit(binding); }
  };

  return <primitive object={root} dispose={null} onPointerDown={pointerDown} onClick={click} />;
}

// The lighting workbench (apps/web/src/bake/main.ts) reads the live scene and renderer and
// freezes the frame loop before exporting the space for Blender. Development builds only.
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

function ApartmentRenderReadiness({ onReady }: { readonly onReady: () => void }) {
  const { camera, gl, scene } = useThree();
  const ready = useRef(false);
  const completedFrames = useRef(0);
  useFrame(() => {
    renderWithLook(gl, scene, camera);
    if (ready.current) return;
    completedFrames.current += 1;
    if (completedFrames.current >= 2) {
      ready.current = true;
      onReady();
    }
  }, 1.1);
  return null;
}

function SceneBoundary({ children, onError }: { readonly children: ReactNode; onError(): void }) {
  return <Boundary onError={onError}>{children}</Boundary>;
}

class Boundary extends Component<{ readonly children: ReactNode; onError(): void }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(_error: Error, _info: ErrorInfo) { this.props.onError(); }
  override render(): ReactNode { return this.state.failed ? null : this.props.children; }
}

export function ApartmentScene(props: ApartmentSceneProps) {
  const compactViewport = useMemo(() => Math.min(window.innerWidth, window.innerHeight) < MOBILE_SHORT_SIDE, []);
  const rig = props.rigSource ?? bundledRig ?? null;
  const [root, setRoot] = useState<Object3D | null>(null);
  const [bind, setBind] = useState<ApartmentBindPose | null>(null);
  const [rendererReady, setRendererReady] = useState(false);
  const [lookReady, setLookReady] = useState(false);
  const [bakeStatus, setBakeStatus] = useState<'pending' | 'baked' | 'fallback'>('pending');
  const readyCalled = useRef(false);
  const latest = useRef(props);
  const contextCleanup = useRef<(() => void) | null>(null);
  const gesture = useRef<{ readonly id: number; x: number; y: number; dragged: boolean } | null>(null);
  const hotspotNodes = useRef(new Map<string, HTMLButtonElement>());
  const calloutNode = useRef<HTMLParagraphElement | null>(null);
  const measurementNode = useRef<HTMLOutputElement | null>(null);
  const modelUrl = props.modelUrl ?? bundledModelUrl;
  const onSceneError = props.onError;
  const markLookReady = useCallback(() => setLookReady(true), []);
  useLayoutEffect(() => { latest.current = props; }, [props]);

  useEffect(() => {
    if (!rig || !modelUrl) { onSceneError(); return; }
    const controller = new AbortController();
    const draco = createDracoLoader();
    let loadedRoot: Object3D | null = null;
    let loadedTextures: readonly Texture[] = [];
    let lettering: Texture | null = null;
    void modelBuffer(modelUrl).then((bytes) => createGlbLoader().setDRACOLoader(draco).parseAsync(bytes, '')).then(async (gltf) => {
      if (controller.signal.aborted) { releaseApartmentModel(gltf.scene); return; }
      adoptApartmentAtlasCharts(gltf.scene);
      setBind(prepareApartmentModel(gltf.scene, rig, latest.current.state.snapshot));
      loadedRoot = gltf.scene;
      const atlasPromise = loadRoomTextures(gltf.scene, () => controller.signal.aborted).then((textures) => { loadedTextures = textures; });
      const printPromise = loadLettering(gltf.scene, () => controller.signal.aborted).then((texture) => { lettering = texture; });
      await Promise.all([atlasPromise, printPromise]);
      if (controller.signal.aborted) { releaseApartmentModel(gltf.scene); releaseTextures(loadedTextures); lettering?.dispose(); return; }
      applyApartmentBulbLook(gltf.scene);
      applyApartmentFloorLook(gltf.scene);
      setRoot(gltf.scene);
    }).catch(() => { if (!controller.signal.aborted) latest.current.onError(); }).finally(() => draco.dispose());
    return () => {
      controller.abort();
      if (loadedRoot) releaseApartmentModel(loadedRoot);
      releaseTextures(loadedTextures);
      lettering?.dispose();
      setBakeStatus('pending');
    };
  }, [modelUrl, onSceneError, rig]);

  useEffect(() => {
    if (!rendererReady || !root || !rig || bakeStatus === 'pending' || !lookReady || readyCalled.current) return;
    readyCalled.current = true;
    latest.current.onReady();
  }, [bakeStatus, lookReady, rendererReady, rig, root]);

  useEffect(() => () => { contextCleanup.current?.(); contextCleanup.current = null; }, []);

  const onCanvasCreated = useCallback(({ gl, scene }: RootState) => {
    const renderer = gl as WebGLRenderer;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.outputColorSpace = SRGBColorSpace;
    scene.background = new Color(BACKGROUND);
    setRendererReady(true);
    const lost = (event: Event) => { event.preventDefault(); latest.current.onContextLost(); };
    renderer.domElement.addEventListener('webglcontextlost', lost, false);
    contextCleanup.current?.();
    contextCleanup.current = () => renderer.domElement.removeEventListener('webglcontextlost', lost, false);
  }, []);

  const gestureStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target;
    const beginsOnScene = target instanceof HTMLCanvasElement
      || (target instanceof Element && target.closest('.ap-hotspot') !== null);
    if (!beginsOnScene) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
  };
  const gestureMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.dragged && Math.hypot(event.clientX - current.x, event.clientY - current.y) > 5) {
      current.dragged = true;
      props.onPressCancel();
    }
    if (current.dragged) props.onDragLook(dx, dy);
    current.x = event.clientX;
    current.y = event.clientY;
  };
  const gestureUp = () => { if (!gesture.current?.dragged) gesture.current = null; };
  const gestureCancel = () => { gesture.current = null; };
  const suppressDragClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!gesture.current?.dragged) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.current = null;
  };

  if (!rig) return null;
  const bindings = props.bindings.filter((binding) => binding.command !== null);
  const selectedBinding = bindings.find((binding) => binding.object === props.state.object);
  return <SceneBoundary onError={props.onError}>
    <div className="ap-canvas tqw-apartment-canvas" data-testid="ap-canvas" data-ready={root !== null}
      data-frame-ready={rendererReady && root !== null && bakeStatus !== 'pending' && lookReady ? 'true' : 'false'} data-bake-status={bakeStatus}
      onPointerDownCapture={gestureStart} onPointerMoveCapture={gestureMove} onPointerUpCapture={gestureUp}
      onPointerCancelCapture={gestureCancel} onClickCapture={suppressDragClick}>
      <Canvas aria-hidden="true" frameloop="always" shadows dpr={[1, 1.5]} gl={{ alpha: false }} camera={{ position: [0, 1.6, 1], fov: 48, near: 0.1, far: 60 }} onCreated={onCanvasCreated}>
        <RigLights rig={rig} compactViewport={compactViewport} tableBounceActive={props.state.station === 'table' && props.state.frame === 'table'} sofaBounceActive={props.state.station === 'entry-sofa'} transmitterRevealActive={props.state.frame === 'transmitter-reveal'} />
        {import.meta.env.DEV ? <DevBakeHooks /> : null}
        {root && bind ? <ApartmentMotion key={root.uuid} props={props} rig={rig} root={root} bind={bind}
          {...(props.sceneBand ? { sceneBand: props.sceneBand } : {})} /> : null}
        {root ? <ApartmentHitProjection props={props} rig={rig} root={root} nodes={hotspotNodes} callout={calloutNode} /> : null}
        {root && import.meta.env.DEV ? <ApartmentRecessMeasurement rig={rig} root={root} output={measurementNode} /> : null}
        <LookStack profile={APARTMENT_RENDER_LOOK} reducedMotion={props.reducedMotion} quality="lite" lamps={APARTMENT_AMBIENCE} />
        <ApartmentRenderReadiness onReady={markLookReady} />
        {root ? <ApartmentLighting onReady={setBakeStatus} /> : null}
      </Canvas>
      {import.meta.env.DEV ? <output ref={measurementNode} data-testid="ap-test-measurements"
        data-recess-visible="false" data-recess-width="" data-recess-height=""
        data-draw-calls="0" data-triangles="0" data-peak-draw-calls="0" data-peak-triangles="0" aria-hidden="true" hidden /> : null}
      <p ref={calloutNode} className="ap-callout" data-testid="ap-callout" aria-hidden="true" hidden>{props.state.callout ?? ''}</p>
      <div className="ap-hotspots" aria-label="Visible Apartment fittings">
        {root ? bindings.map((binding) => {
          const key = bindingKey(binding);
          const pressed = props.state.press?.object === binding.object && props.state.press.part === binding.part;
          const sameFeedback = props.state.feedback?.verbId === binding.command;
          const contact = pressed || sameFeedback ? props.state.contact : 'rest';
          return <button key={key} ref={(node) => {
            if (node) hotspotNodes.current.set(key, node);
            else hotspotNodes.current.delete(key);
          }} className="ap-hotspot" type="button" data-testid={`ap-hit-${binding.part}`} data-object={binding.object} data-part={binding.part}
            data-contact={contact} data-selected={selectedBinding?.part === binding.part && selectedBinding.object === binding.object ? 'true' : undefined}
            aria-label={targetLabel(binding, props.state)} onPointerDown={(event) => { event.stopPropagation(); props.onPressDown(binding); }}
            onPointerCancel={() => props.onPressCancel()}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') props.onPressDown(binding); }}
            onClick={(event) => { event.stopPropagation(); props.onHit(binding); }} />;
        }) : null}
      </div>
    </div>
  </SceneBoundary>;
}

export { createDracoLoader, modelBuffer };
