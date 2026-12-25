import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Mesh, MeshStandardMaterial, Object3D, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, type Intersection } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { initialCodexRoomSnapshot } from '@tqw/engine';
import { applyCodexPose, adoptAtlasCharts, hitBindingForIntersection, prepareCodexModel, projectAuthorityFields, readJointValue } from './scene-model.ts';
import { fixtureRig } from './__fixtures__/rig.ts';
import { exportSpace } from '../../../bake/export.ts';
import rigSource from '../rig.json';
import type { CodexRoomRig } from './rig-types.ts';

describe('Codex Room scene model', () => {
  it('applies local rig deltas from an immutable bind pose', () => {
    const root = new Object3D();
    const board = new Object3D(); board.name = 'indexBoard'; root.add(board);
    const rig = fixtureRig;
    const bind = prepareCodexModelForTest(root, ['indexBoard']);
    const lifted = readJointValue(rig.joints.indexBoard!, 60);
    expect(lifted.rotation.angleTo(board.quaternion)).toBeCloseTo(Math.PI / 10, 8);
    applyCodexPose(root, rig, bind, { indexBoard: 60 });
    expect(board.quaternion.angleTo(bind.nodes.get('indexBoard')!.quaternion)).toBeCloseTo(Math.PI / 10, 8);
    applyCodexPose(root, rig, bind, { indexBoard: 42 });
    expect(board.quaternion.angleTo(bind.nodes.get('indexBoard')!.quaternion)).toBeCloseTo(0, 8);
  });

  it('requires named model nodes and adopts only the authored atlas corner attribute', () => {
    const root = new Object3D();
    const required = ['CR_Room', 'indexBoard', 'registerCover', 'leaf1974', 'leaf1972', 'leaf1976', 'duplicateCard', 'clothGuard', 'lampShade', 'lampCord', 'doorLeaf', 'doorLever', 'doorLatch'];
    required.forEach((name) => { const node = new Object3D(); node.name = name; root.add(node); });
    const board = root.getObjectByName('indexBoard')!;
    const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()); mesh.name = 'indexBoard__geometry';
    mesh.geometry.setAttribute('_atlas', mesh.geometry.getAttribute('uv')!);
    board.add(mesh);
    const bind = prepareCodexModel(root, fixtureRig, initialCodexRoomSnapshot());
    expect(bind.nodes.has('indexBoard')).toBe(true);
    adoptAtlasCharts(root);
    expect(mesh.geometry.getAttribute('_atlas')).toBeUndefined();
    expect(mesh.geometry.getAttribute('uv')).toBeDefined();
  });

  it('stops on the nearest occluding mesh and passes through only explicit non-occluders', () => {
    const root = new Object3D();
    const wall = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()); wall.name = 'wall'; root.add(wall);
    const board = new Object3D(); board.name = 'indexBoard'; root.add(board);
    const hitMesh = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()); hitMesh.name = 'indexBoard__geometry'; board.add(hitMesh);
    const intersections = [
      { object: wall, distance: 1 }, { object: hitMesh, distance: 2 },
    ] as unknown as readonly Intersection<Object3D>[];
    expect(hitBindingForIntersection(fixtureRig, root, intersections)).toBeNull();
    wall.userData['codexNonOccluding'] = true;
    expect(hitBindingForIntersection(fixtureRig, root, intersections)?.part).toBe('index-board');
  });

  it('resolves the wide Binder assembly as the register fitting', () => {
    const root = new Object3D();
    const assembly = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    assembly.name = 'CR_BinderCradle';
    root.add(assembly);

    expect(hitBindingForIntersection(fixtureRig, root, [{ object: assembly, distance: 1 } as unknown as Intersection<Object3D>]))
      .toMatchObject({ object: 'register', part: 'binder-assembly', station: 'binder' });
  });

  it('projects corners for print fields into clipped CSS bounds', () => {
    const root = new Object3D();
    const board = new Object3D(); board.name = 'indexBoard'; root.add(board);
    const camera = new PerspectiveCamera(40, 390 / 844, 0.01, 60);
    camera.position.set(0, 0, 2); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const fields = projectAuthorityFields(root, fixtureRig, camera, 390, 844);
    expect(fields.indexBoard?.visible).toBe(true);
    expect(fields.indexBoard?.width).toBeGreaterThan(0);
    expect(fields.indexBoard?.height).toBeGreaterThan(0);
  });

  it('measures the production phone authority fields from projectAuthorityFields output', () => {
    const rig = rigSource as unknown as CodexRoomRig;
    const cases = [
      ['indexBoard', 'A_IndexAuthority', 'index-evidence'],
      ['leaf3', 'A_Leaf3Authority', 'leaf-3-evidence'],
      ['duplicate', 'A_DuplicateAuthority', 'comparison'],
    ] as const;
    for (const [fieldKey, anchorKey, cameraKey] of cases) {
      const pose = rig.cameras[cameraKey]!.phone;
      const width = 390; const height = 844; const aspect = width / height;
      const camera = pose.projection === 'orthographic'
        ? new OrthographicCamera(
          -(pose.orthographicWidthMm ?? 565) / 2000,
          (pose.orthographicWidthMm ?? 565) / 2000,
          (pose.orthographicWidthMm ?? 565) / 2000 / aspect,
          -(pose.orthographicWidthMm ?? 565) / 2000 / aspect,
          0.01,
          60,
        )
        : new PerspectiveCamera(pose.fieldOfViewDegrees ?? 40, aspect, 0.01, 60);
      camera.position.set(...pose.position);
      if (pose.up) camera.up.set(...pose.up);
      camera.lookAt(new Vector3(...pose.target));
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);

      const anchor = rig.anchors[anchorKey]!;
      const parent = new Object3D(); parent.name = anchor.parent;
      const center = new Vector3(...pose.target);
      const facing = camera.position.clone().sub(center).normalize();
      parent.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(...anchor.normal!).normalize(), facing));
      parent.position.copy(center).sub(new Vector3(...anchor.position).applyQuaternion(parent.quaternion));
      const root = new Object3D(); root.add(parent);
      const bounds = projectAuthorityFields(root, rig, camera, width, height)[fieldKey];

      expect(bounds?.visible, `${fieldKey} visibility`).toBe(true);
      expect(bounds?.width, `${fieldKey} projected width`).toBeGreaterThanOrEqual(120);
      expect(bounds?.height, `${fieldKey} projected height`).toBeGreaterThanOrEqual(20);
    }
  });

  it('projects the duplicate authority field in its lowered phone comparison pose', () => {
    const rig = rigSource as unknown as CodexRoomRig;
    const joint = rig.joints.duplicateCard!;
    const root = new Object3D();
    const duplicate = new Object3D();
    duplicate.name = 'duplicateCard';
    duplicate.position.set(...joint.pivot);
    duplicate.quaternion.set(0.8191519975662231, 0, 0, 0.5735765099525452);
    root.add(duplicate);
    const bind = prepareCodexModelForTest(root, ['duplicateCard']);
    applyCodexPose(root, rig, bind, { duplicateCard: joint.minimum });

    const pose = rig.cameras.comparison!.phone;
    const width = 390; const height = 600;
    const camera = new OrthographicCamera(-0.27235 / 2, 0.27235 / 2, 0.27235 / 2, -0.27235 / 2, 0.01, 60);
    camera.position.set(...pose.position);
    camera.up.set(...pose.up!);
    camera.lookAt(new Vector3(...pose.target));
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const field = projectAuthorityFields(root, rig, camera, width, height).duplicate;

    expect(field?.visible).toBe(true);
    expect(field?.width).toBeGreaterThanOrEqual(120);
    expect(field?.height).toBeGreaterThanOrEqual(20);
  });

  it('exports a moving fitting as an occluder and static architecture as a receiver', async () => {
    const root = new Scene();
    for (const name of fixtureRig.modelNodes.required) {
      const node = new Object3D(); node.name = name; root.add(node);
    }
    const moving = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    moving.name = 'moving-fitting';
    root.getObjectByName('indexBoard')!.add(moving);
    const staticMesh = new Mesh(new BoxGeometry(2, 1, 1), new MeshStandardMaterial());
    staticMesh.name = 'static-architecture';
    root.add(staticMesh);
    prepareCodexModel(root, fixtureRig, initialCodexRoomSnapshot());

    let roles: string[] = [];
    const parser = vi.spyOn(GLTFExporter.prototype, 'parseAsync').mockImplementation(async (input) => {
      roles = (input as Scene).children.map((object) => String(object.userData['bakeRole']));
      return new ArrayBuffer(1);
    });
    try {
      await exportSpace(root, 'codex-room');
      expect(roles.sort()).toEqual(['occluder', 'receiver']);
    } finally {
      parser.mockRestore();
      moving.geometry.dispose(); moving.material.dispose();
      staticMesh.geometry.dispose(); staticMesh.material.dispose();
    }
  });
});

function prepareCodexModelForTest(root: Object3D, jointNames: readonly string[]) {
  const nodes = new Map(jointNames.map((name) => [name, { position: root.getObjectByName(name)!.position.clone(), quaternion: root.getObjectByName(name)!.quaternion.clone() }]));
  return { nodes };
}
