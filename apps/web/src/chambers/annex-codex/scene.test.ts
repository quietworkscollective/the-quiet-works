// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3 } from 'three';
import type { FittingPose, HitBinding, ScenePose } from './contract.ts';
import { AnnexCodexScene, applyAnchoredFittingPose, applyFittingPose, attachHitInteractions, mergeStaticMeshesByMaterial, prepareRoomModel, ROOM_MODEL_PLACEMENT, waxInstancesFor } from './scene.tsx';
import { SCENE_FOV, sceneDollyFor, sceneFovFor, sceneLiftFor } from './scene-model.ts';

vi.mock('@react-three/fiber', async () => {
  const React = await import('react');
  const three = await import('three');
  const camera = new three.PerspectiveCamera();
  const scene = new three.Scene();
  const gl = { domElement: document.createElement('canvas'), getContext: () => ({}) };
  const invalidate = vi.fn();

  return {
    Canvas: ({ children, fallback, onCreated }: { children?: ReactNode; fallback?: ReactNode; onCreated?: () => void }) => {
      React.useEffect(() => { onCreated?.(); }, [onCreated]);
      return React.createElement('div', { 'data-testid': 'renderer-stub' }, fallback, children);
    },
    useThree: () => ({ camera, gl, invalidate, scene, size: { width: 100, height: 100 } }),
  };
});

vi.mock('../../baked/BakedSpace.tsx', () => ({ BakedSpace: () => null }));
// The finishing stack needs a real renderer; this file tests fittings and input only.
vi.mock('../../look/index.ts', async (original) => ({ ...await original<typeof import('../../look/index.ts')>(), LookStack: () => null }));

function fittingPose(overrides: Partial<FittingPose> = {}): FittingPose {
  return {
    id: 'node-a',
    shape: 'box',
    material: 'neutral',
    position: [1, 2, 3],
    rotation: [0.1, 0.2, 0.3],
    scale: [2, 3, 4],
    ...overrides,
  };
}

function pointer(type: string, pointerId: number, pointerType: string, x = 50, y = 50): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: pointerType },
  });
  return event as PointerEvent;
}

function interactionFixture() {
  const surface = document.createElement('canvas');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 100,
    bottom: 100,
    width: 100,
    height: 100,
    toJSON: () => ({}),
  } as DOMRect);

  const camera = new PerspectiveCamera(48, 1, 0.1, 50);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const scene = new Scene();
  const namedNode = new Group();
  namedNode.name = 'node-a';
  namedNode.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
  scene.add(namedNode);
  scene.updateMatrixWorld(true);
  const binding: HitBinding = { fittingId: 'node-a', objectId: 'object-a' };
  return { surface, camera, scene, bindings: [binding] as const, binding };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('annex-codex scene fitting and hit input', () => {
  it('applies a fitting pose to its named node', () => {
    const node = new Group();
    node.name = 'node-a';

    applyFittingPose(node, fittingPose({ visible: false }));

    expect(node.position.toArray()).toEqual([1, 2, 3]);
    expect(node.rotation.toArray().slice(0, 3)).toEqual([0.1, 0.2, 0.3]);
    expect(node.scale.toArray()).toEqual([2, 3, 4]);
    expect(node.visible).toBe(false);
  });

  it('carries an anchored proxy with its model node pose delta', () => {
    const roomFrame = new Group();
    roomFrame.position.fromArray(ROOM_MODEL_PLACEMENT.position);
    roomFrame.rotation.set(...ROOM_MODEL_PLACEMENT.rotation);
    roomFrame.scale.fromArray(ROOM_MODEL_PLACEMENT.scale);
    const modelRoot = new Group();
    const anchor = new Group();
    anchor.name = 'anchor-node';
    anchor.position.set(1, 1, 0);
    anchor.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    modelRoot.add(anchor);
    roomFrame.add(modelRoot);
    roomFrame.updateMatrixWorld(true);

    const bindPose = prepareRoomModel(modelRoot, {
      camera: { frame: 'test', position: [0, 0, 5], target: [0, 0, 0] },
      fittings: [],
      modelNodeByFitting: { proxy: 'anchor-node' },
      marks: [],
      hitBindings: [],
    }, []);
    const proxy = new Group();
    const pose = fittingPose({ id: 'proxy', position: [1, 1, 2], rotation: [0.1, 0.2, 0.3], scale: [0.4, 0.3, 0.2] });

    applyAnchoredFittingPose(proxy, pose, modelRoot, 'anchor-node', bindPose);
    const firstPosition = new Vector3().setFromMatrixPosition(proxy.matrix).toArray();
    anchor.position.x += 0.5;
    anchor.updateMatrix();
    modelRoot.updateMatrixWorld(true);
    applyAnchoredFittingPose(proxy, pose, modelRoot, 'anchor-node', bindPose);
    const secondPosition = new Vector3().setFromMatrixPosition(proxy.matrix).toArray();

    expect(firstPosition).toEqual([1, 1, 2]);
    expect(secondPosition[0] - firstPosition[0]).toBeCloseTo(-0.5);
    expect(secondPosition[1]).toBeCloseTo(firstPosition[1]);
    expect(secondPosition[2]).toBeCloseTo(firstPosition[2]);
  });

  it('batches wax points into one instanced draw per colour', () => {
    const points = [[1, 2, 3], [-1, 0, 4]] as const;
    const instances = waxInstancesFor(points, 'dark');
    expect(instances).toBeInstanceOf(InstancedMesh);
    expect(instances?.count).toBe(2);
    const transform = new Matrix4();
    instances?.getMatrixAt(0, transform);
    expect(new Vector3().setFromMatrixPosition(transform).toArray()).toEqual([1, 2, 3]);
    instances?.geometry.dispose();
    if (instances?.material instanceof MeshBasicMaterial) instances.material.dispose();
  });

  it('merges opaque static meshes by material and leaves action targets out', () => {
    const root = new Group();
    const material = new MeshStandardMaterial();
    const first = new Mesh(new BoxGeometry(), material);
    first.position.x = -1;
    const second = new Mesh(new BoxGeometry(), material);
    second.position.x = 1;
    const action = new Group();
    action.userData['actionTarget'] = 'opaque';
    const actionMesh = new Mesh(new BoxGeometry(), material);
    action.add(actionMesh);
    root.add(first, second, action);

    mergeStaticMeshesByMaterial(root);

    expect(first.parent).toBeNull();
    expect(second.parent).toBeNull();
    expect(root.getObjectByName('annex-static-0')).toBeInstanceOf(Mesh);
    expect(action.visible).toBe(true);
    expect(actionMesh.parent).toBe(action);
    expect(root.getObjectByName('annex-static-0')?.parent).toBe(root);
  });

  it('raycasts mouse input to the bound fitting and shows a pointer cursor', () => {
    const fixture = interactionFixture();
    const onHit = vi.fn();
    const cleanup = attachHitInteractions({
      ...fixture,
      getBindings: () => fixture.bindings,
      onHit,
      invalidate: vi.fn(),
    });

    fixture.surface.dispatchEvent(pointer('pointermove', 1, 'mouse'));
    expect(fixture.surface.style.cursor).toBe('pointer');
    fixture.surface.dispatchEvent(pointer('pointerdown', 1, 'mouse'));
    fixture.surface.dispatchEvent(pointer('pointerup', 1, 'mouse'));

    expect(onHit).toHaveBeenCalledExactlyOnceWith(fixture.binding);
    cleanup();
    expect(fixture.surface.style.cursor).toBe('');
  });

  it('raycasts a touch tap on the same bound fitting', () => {
    const fixture = interactionFixture();
    const onHit = vi.fn();
    const cleanup = attachHitInteractions({
      ...fixture,
      getBindings: () => fixture.bindings,
      onHit,
      invalidate: vi.fn(),
    });

    fixture.surface.dispatchEvent(pointer('pointerdown', 2, 'touch'));
    fixture.surface.dispatchEvent(pointer('pointerup', 2, 'touch'));

    expect(onHit).toHaveBeenCalledExactlyOnceWith(fixture.binding);
    cleanup();
  });

  it('lets a touch that just misses a fitting take it, and leaves a mouse exact', () => {
    const fixture = interactionFixture();
    const onHit = vi.fn();
    const cleanup = attachHitInteractions({
      ...fixture,
      getBindings: () => fixture.bindings,
      onHit,
      invalidate: vi.fn(),
    });

    // The fitting spans about 39 to 61 px of the 100 px canvas; 70 px is a fingertip's miss.
    fixture.surface.dispatchEvent(pointer('pointerdown', 3, 'mouse', 70, 50));
    fixture.surface.dispatchEvent(pointer('pointerup', 3, 'mouse', 70, 50));
    expect(onHit).not.toHaveBeenCalled();

    fixture.surface.dispatchEvent(pointer('pointerdown', 4, 'touch', 70, 50));
    fixture.surface.dispatchEvent(pointer('pointerup', 4, 'touch', 70, 50));
    expect(onHit).toHaveBeenCalledExactlyOnceWith(fixture.binding);

    fixture.surface.dispatchEvent(pointer('pointerdown', 5, 'touch', 95, 50));
    fixture.surface.dispatchEvent(pointer('pointerup', 5, 'touch', 95, 50));
    expect(onHit).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('widens the field of view on a tall canvas and keeps the authored one on a wide canvas', () => {
    expect(sceneFovFor(16 / 9)).toBe(SCENE_FOV);
    expect(sceneFovFor(1040 / 844)).toBe(SCENE_FOV);
    const phone = sceneFovFor(390 / 620);
    expect(phone).toBeGreaterThan(SCENE_FOV);
    const horizontal = (2 * Math.atan(Math.tan((phone * Math.PI) / 360) * (390 / 620)) * 180) / Math.PI;
    expect(horizontal).toBeCloseTo(50, 5);
    expect(sceneFovFor(0.2)).toBe(78);
    expect(sceneFovFor(0)).toBe(SCENE_FOV);
    expect(sceneLiftFor(390 / 620)).toBeGreaterThan(0);
    expect(sceneLiftFor(1040 / 844)).toBe(0);
    expect(sceneDollyFor(390 / 620, 3.9)).toBeCloseTo(0.34, 5);
    expect(sceneDollyFor(390 / 620, 0.93)).toBe(0);
    expect(sceneDollyFor(1040 / 844, 3.9)).toBe(0);
  });

  it('does not report a Canvas fallback as a presentation failure when the renderer is ready', () => {
    const pose: ScenePose = {
      camera: { frame: 'test', position: [0, 0, 5], target: [0, 0, 0] },
      fittings: [],
      marks: [],
      hitBindings: [],
    };
    const onError = vi.fn();

    const mounted = render(createElement(AnnexCodexScene, {
      pose,
      reducedMotion: false,
      onHit: vi.fn(),
      onReady: vi.fn(),
      onContextLost: vi.fn(),
      onError,
    }));

    expect(onError).not.toHaveBeenCalled();
    mounted.unmount();
  });
});
