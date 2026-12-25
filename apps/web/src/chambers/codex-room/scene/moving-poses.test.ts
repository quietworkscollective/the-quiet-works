import { describe, expect, it, vi } from 'vitest';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Group, Matrix4, Mesh, MeshStandardMaterial, BoxGeometry, Scene, Vector3 } from 'three';
import rigSource from '../rig.json';
import type { CodexRoomRig } from './rig-types.ts';
import { captureMovingPoses, MOVING_LIGHT_NODES, movingSampleAmounts, type CodexBindPose } from './scene-model.ts';
import { exportSpace } from '../../../bake/export.ts';

const rig = rigSource as unknown as CodexRoomRig;

function model() {
  const root = new Group();
  const nodes = new Map<string, { position: Vector3; quaternion: Group['quaternion'] }>();
  for (const name of MOVING_LIGHT_NODES) {
    const node = new Group();
    node.name = name;
    node.userData['bake'] = 'dynamic';
    const joint = rig.joints[name];
    if (joint) node.position.set(...joint.pivot);
    const mesh = new Mesh(new BoxGeometry(0.2, 0.002, 0.3), new MeshStandardMaterial());
    mesh.name = `${name}__geometry`;
    node.add(mesh);
    root.add(node);
    nodes.set(name, { position: node.position.clone(), quaternion: node.quaternion.clone() });
  }
  return { root, bind: { nodes } as CodexBindPose };
}

describe('moving pose samples', () => {
  it('reads the rig samples in runtime joint amounts', () => {
    expect(movingSampleAmounts(rig, 'indexBoard')).toEqual([42, 51, 60]);
    expect(movingSampleAmounts(rig, 'registerCover')).toEqual([0, -45, -90, -135, -170]);
    expect(movingSampleAmounts(rig, 'leaf1976')).toEqual([0]);
  });

  it('records each sample pose and restores the captured pose', () => {
    const { root, bind } = model();
    const cover = root.getObjectByName('registerCover');
    if (!cover) throw new Error('missing cover');
    root.updateMatrixWorld(true);
    const before = cover.matrixWorld.clone();
    const poses = captureMovingPoses(root, rig, bind);
    expect(Object.keys(poses)).toEqual([...MOVING_LIGHT_NODES]);
    expect(poses['registerCover']?.samples.map((sample) => sample.amount)).toEqual([0, -45, -90, -135, -170]);
    expect(new Matrix4().fromArray([...(poses['registerCover']?.capture ?? [])]).equals(before)).toBe(true);
    const open = new Matrix4().fromArray([...(poses['registerCover']?.samples[4]?.matrix ?? [])]);
    expect(open.equals(before)).toBe(false);
    expect(cover.matrixWorld.equals(before)).toBe(true);
  });

  it('hands the poses to the workbench and tags moving occluders with their node', async () => {
    const { root, bind } = model();
    const scene = new Scene();
    scene.add(root, new Mesh(new BoxGeometry(2, 0.1, 2), new MeshStandardMaterial()));
    scene.userData['bakeMovingPoses'] = () => captureMovingPoses(root, rig, bind);
    let tags: Record<string, unknown>[] = [];
    const parser = vi.spyOn(GLTFExporter.prototype, 'parseAsync').mockImplementation(async (input) => {
      tags = (input as Scene).children.map((object) => ({ ...object.userData }));
      return new ArrayBuffer(1);
    });
    try {
      const { manifest } = await exportSpace(scene, 'codex-room');
      expect(Object.keys(manifest.movingPoses ?? {})).toContain('leaf1974');
      expect(tags.filter((entry) => entry['bakeRole'] === 'occluder').map((entry) => entry['bakeNode']).sort()).toEqual([...MOVING_LIGHT_NODES].sort());
      expect(tags.filter((entry) => entry['bakeRole'] === 'receiver').every((entry) => entry['bakeNode'] === undefined)).toBe(true);
    } finally {
      parser.mockRestore();
    }
  });
});
