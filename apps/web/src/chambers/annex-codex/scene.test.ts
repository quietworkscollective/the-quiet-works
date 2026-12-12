// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';
import { GLOW_NODES, HOTSPOT_NODES, MOVING_NODES, REQUIRED_NODES } from './nodes.ts';
import { createSetDirector, LID_OPEN_RADIANS } from './pose.ts';
import { attachScenePointer } from './scene.tsx';
import { applySetPose, hotspotForRay, hotspotMeshes, mergeStaticMeshesByMaterial, prepareRoomSet } from './scene-model.ts';
import { STAGE_DATA } from './stage.ts';
import type { SceneSet } from './contract.ts';

const REST: SceneSet = {
  left: 'clear', right: 'clear', service: 'clear', catch: 'held', panesTogether: false, lids: 'shut',
  grip: 'engaged', shoe: 'arm', drawer: 'shut', boat: 'seated', mast: 'folded', cloth: 'tucked',
};

/** A stand-in model: every named node as a small box where the build puts it, static walls beside them. */
function standInModel(): Group {
  const root = new Group();
  const shared = new MeshStandardMaterial();
  for (const [index, name] of REQUIRED_NODES.entries()) {
    const node = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshStandardMaterial());
    // The loader hands back spaces as underscores and keeps the authored name beside them.
    node.name = name.replaceAll(' ', '_');
    node.userData['name'] = name;
    node.position.set(index * 0.3, 1, 0);
    root.add(node);
  }
  for (let index = 0; index < 3; index += 1) {
    const wall = new Mesh(new BoxGeometry(1, 1, 0.1), shared);
    wall.name = `wall_${index}`;
    wall.position.set(index * 2, 1, 5);
    root.add(wall);
  }
  return root;
}

function poseFor(set: SceneSet) {
  const director = createSetDirector();
  director.update(set, null, 0, false);
  return director.sample(0).pose;
}

describe('the loaded room set', () => {
  it('restores the authored node names and joins only the static meshes', () => {
    const root = standInModel();
    const set = prepareRoomSet(root);
    expect(root.getObjectByName('Left ground-glass leaf')).toBeDefined();
    expect(root.getObjectByName('annex-static-0')).toBeInstanceOf(Mesh);
    expect(root.getObjectByName('wall_0')).toBeUndefined();
    for (const name of [...MOVING_NODES, ...GLOW_NODES]) {
      expect(set.nodes.get(name)?.userData['bake'], name).toBe('dynamic');
      expect(set.nodes.get(name)?.parent, name).not.toBeNull();
    }
    for (const nodes of Object.values(HOTSPOT_NODES)) for (const name of nodes) expect(root.getObjectByName(name), name).toBeDefined();
  });

  it('fails loudly when the model lacks a node the scene moves', () => {
    const root = standInModel();
    root.getObjectByName('TinA_Lid')?.removeFromParent();
    expect(() => prepareRoomSet(root)).toThrow(/TinA_Lid/);
  });

  it('leaves a static mesh with live children as their parent', () => {
    const root = new Group();
    const material = new MeshStandardMaterial();
    const bench = new Mesh(new BoxGeometry(1, 1, 1), material);
    bench.name = 'bench';
    bench.position.set(0, 1, 0);
    const leg = new Mesh(new BoxGeometry(1, 1, 1), material);
    const live = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshStandardMaterial());
    live.name = 'live';
    live.userData['bake'] = 'dynamic';
    bench.add(live);
    root.add(bench, leg);
    mergeStaticMeshesByMaterial(root);
    expect(live.getWorldPosition(new Vector3()).y).toBeCloseTo(1, 9);
    expect(root.getObjectByName('bench')).not.toBeInstanceOf(Mesh);
  });

  it('swings both lids and their handle about the hinge, and slides the drawer toward the visitor', () => {
    const set = prepareRoomSet(standInModel());
    const drawerRest = set.rest.get('ServiceDrawer')?.position.z ?? 0;
    applySetPose(set, poseFor({ ...REST, catch: 'free', lids: 'open', drawer: 'open' }));
    for (const name of ['TinA_Lid', 'TinB_Lid', 'LidHandle']) {
      const node = set.nodes.get(name);
      // The lid's front edge, toward the visitor, rises as it opens back.
      const front = new Vector3(0, 0, -1).applyQuaternion(node?.quaternion ?? new Object3D().quaternion);
      expect(front.y, name).toBeCloseTo(Math.sin(LID_OPEN_RADIANS), 6);
    }
    expect(set.nodes.get('ServiceDrawer')?.position.z).toBeCloseTo(drawerRest - STAGE_DATA.drawer.travel, 9);
    expect(set.nodes.get('LidCatch')?.position.y).toBeCloseTo(1 + STAGE_DATA.catch.lift, 9);
  });

  it('shows only the traced outline and slides the leaves together on their own tracks', () => {
    const set = prepareRoomSet(standInModel());
    applySetPose(set, poseFor(REST));
    for (const name of ['WaxLine_TinA', 'WaxLine_Wingnut', 'WaxLine_TinB', 'WaxLine_Service', 'GlassHaze_Left']) expect(set.nodes.get(name)?.visible, name).toBe(false);
    const left = set.nodes.get('Left ground-glass leaf');
    const right = set.nodes.get('Right ground-glass leaf');
    const apart = (left?.position.x ?? 0) - (right?.position.x ?? 0);
    applySetPose(set, poseFor({ ...REST, left: 'a', right: 'b', panesTogether: true }));
    expect(set.nodes.get('WaxLine_TinA')?.visible).toBe(true);
    expect(set.nodes.get('WaxLine_TinB')?.visible).toBe(true);
    expect(set.nodes.get('WaxLine_Wingnut')?.visible).toBe(false);
    const together = (left?.position.x ?? 0) - (right?.position.x ?? 0);
    expect(apart - together).toBeCloseTo(2 * STAGE_DATA.leaves.togetherTravel, 9);
  });

  it('keeps the arms joined: the forearm starts at the elbow and the pencil sits at its end', () => {
    const set = prepareRoomSet(standInModel());
    const director = createSetDirector();
    director.update(REST, null, 0, false);
    director.update({ ...REST, left: 'a' }, null, 0, false);
    for (const time of [200, 500, 800, 1100]) {
      applySetPose(set, director.sample(time).pose);
      const fore = set.nodes.get('PantographArmFore');
      const follower = set.nodes.get('PantographFollower');
      if (!fore || !follower) throw new Error('the stand-in has no arms');
      const tip = new Vector3(STAGE_DATA.pantograph.foreArm, 0, 0).applyQuaternion(fore.quaternion).add(fore.position);
      expect(tip.x).toBeCloseTo(follower.position.x, 6);
      expect(tip.y).toBeCloseTo(follower.position.y, 6);
    }
  });
});

describe('pointing at the scene', () => {
  function staged() {
    const root = new Group();
    const tin = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new MeshStandardMaterial());
    tin.name = 'TIN A enamel body';
    tin.position.set(0, 0, -3);
    const bench = new Mesh(new BoxGeometry(1, 0.4, 0.4), new MeshStandardMaterial());
    bench.name = 'bench';
    bench.position.set(2, 0, -3);
    root.add(tin, bench);
    root.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(48, 1, 0.1, 50);
    camera.updateMatrixWorld(true);
    return { root, camera, tin };
  }

  it('names the fitting under a ray, and nothing for the bench or a wall', () => {
    const { root, camera } = staged();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(0, 0), camera);
    expect(hotspotForRay(ray, root, ['tin-a'])).toBe('tin-a');
    expect(hotspotForRay(ray, root, [])).toBeNull();
    const aside = new Raycaster(new Vector3(2, 0, 0), new Vector3(0, 0, -1));
    expect(hotspotForRay(aside, root, ['tin-a'])).toBeNull();
    expect(hotspotMeshes(root, ['TIN A enamel body'])).toHaveLength(1);
  });

  it('does not reach a fitting through something solid in front of it', () => {
    const { root, camera } = staged();
    const screen = new Mesh(new BoxGeometry(1, 1, 0.1), new MeshStandardMaterial());
    screen.position.set(0, 0, -1.5);
    root.add(screen);
    root.updateMatrixWorld(true);
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(0, 0), camera);
    expect(hotspotForRay(ray, root, ['tin-a'])).toBeNull();
  });

  function pointer(type: string, x: number, y: number, pointerType = 'mouse'): PointerEvent {
    const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }) as PointerEvent;
    Object.defineProperty(event, 'pointerId', { value: 1 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    return event;
  }

  function wired(pointerType = 'mouse') {
    const { root, camera } = staged();
    const surface = document.createElement('canvas');
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    const onHotspot = vi.fn();
    const onLook = vi.fn();
    const onLight = vi.fn();
    const detach = attachScenePointer({ surface, camera, pick: (ray) => hotspotForRay(ray, root, ['tin-a']), onHotspot, onLook, onLight });
    const send = (type: string, x: number, y: number) => surface.dispatchEvent(pointer(type, x, y, pointerType));
    return { surface, onHotspot, onLook, onLight, detach, send };
  }

  it('a press that lifts where it went down taps the fitting under it', () => {
    const { send, onHotspot, onLook, surface } = wired();
    send('pointermove', 100, 100);
    expect(surface.style.cursor).toBe('pointer');
    send('pointerdown', 100, 100);
    send('pointermove', 103, 102);
    send('pointerup', 103, 102);
    expect(onHotspot).toHaveBeenCalledExactlyOnceWith('tin-a');
    expect(onLook).not.toHaveBeenCalled();
  });

  it('a press that travels looks around and taps nothing, even when it began on a fitting', () => {
    const { send, onHotspot, onLook } = wired();
    send('pointerdown', 100, 100);
    send('pointermove', 130, 100);
    send('pointermove', 160, 104);
    send('pointerup', 160, 104);
    expect(onHotspot).not.toHaveBeenCalled();
    expect(onLook).toHaveBeenCalledTimes(2);
    // Each report carries the pixels moved since the one before, so the turn follows the finger.
    expect(onLook.mock.calls.reduce((sum, call) => sum + (call[0] as number), 0)).toBe(60);
  });

  it('a touch that just misses a fitting takes it, and a drag from bare wall still looks', () => {
    const touch = wired('touch');
    // The tin spans about 85 to 115 px; 20 px to its right is within a fingertip.
    touch.send('pointerdown', 132, 100);
    touch.send('pointerup', 132, 100);
    expect(touch.onHotspot).toHaveBeenCalledExactlyOnceWith('tin-a');
    const mouse = wired();
    mouse.send('pointerdown', 132, 100);
    mouse.send('pointerup', 132, 100);
    expect(mouse.onHotspot).not.toHaveBeenCalled();
    mouse.send('pointerdown', 10, 10);
    mouse.send('pointermove', 80, 10);
    mouse.send('pointerup', 80, 10);
    expect(mouse.onLook).toHaveBeenCalled();
  });
});
