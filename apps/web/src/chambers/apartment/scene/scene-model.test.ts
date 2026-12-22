import { describe, expect, it } from 'vitest';
import { Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { initialApartmentState } from '../model.ts';
import { adoptApartmentAtlasCharts, applyApartmentPose, hitBindingForIntersection, hitBindingForName, isUnobstructedTargetSurface, pointInCameraFrame, prepareApartmentModel, projectApartmentAnchor, projectApartmentAnchorBounds, readJointValue, resolveCameraFrame, screenForWidth } from './scene-model.ts';
import { fixtureRig } from './__fixtures__/rig.ts';
import type { ApartmentRig } from './rig-types.ts';
import type { Intersection } from 'three';

function model(): Group {
  const root = new Group();
  root.name = 'AP_Root';
  for (const name of ['AP_Flap', 'AP_Key', 'AP_Button', 'AP_Finger', 'AP_Rod', 'AP_Pawl', 'AP_Wheel', 'AP_RecordShutter', 'AP_Pendant']) {
    const node = new Group();
    node.name = name;
    root.add(node);
  }
  return root;
}

describe('Apartment model bindings', () => {
  it('uses phone and desktop rig camera frames, including fitting close-ups', () => {
    expect(screenForWidth(390)).toBe('phone');
    expect(screenForWidth(601)).toBe('desktop');
    expect(resolveCameraFrame(fixtureRig, 'table', 'table', 'phone').position).toEqual([0, 1.5, 2.2]);
    expect(resolveCameraFrame(fixtureRig, 'fit-transmitter', 'table', 'desktop').fieldOfViewDegrees).toBe(48);
    expect(resolveCameraFrame(fixtureRig, 'transmitter-reveal', 'table', 'phone').fieldOfViewDegrees).toBe(43);
  });

  it('stops at the nearest occluder and passes only explicitly non-occluding meshes', () => {
    const rig = fixtureRig as ApartmentRig;
    expect(hitBindingForName(rig, 'AP_Flap')).toEqual({ object: 'transmitter', part: 'flap' });
    const occluder = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    occluder.name = 'AP_Floor';
    const flap = new Object3D(); flap.name = 'AP_Flap';
    const occludedHits = [{ object: occluder }, { object: flap }] as Intersection<Object3D>[];
    expect(hitBindingForIntersection(rig, occludedHits)).toBeNull();

    const nonOccluding = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    nonOccluding.userData['apartmentNonOccluding'] = true;
    const visibleHits = [{ object: nonOccluding }, { object: flap }] as Intersection<Object3D>[];
    expect(hitBindingForIntersection(rig, visibleHits)).toEqual({ object: 'transmitter', part: 'flap' });
  });

  it('matches the visible baked surface while ignoring hidden source meshes', () => {
    const hiddenSource = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    hiddenSource.visible = false;
    const bakedTarget = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    const bakedHairline = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    const hits = (entries: readonly { object: Object3D; distance: number }[]) => entries as Intersection<Object3D>[];

    expect(isUnobstructedTargetSurface(0.79069, hits([
      { object: hiddenSource, distance: 0.79057 },
      { object: bakedTarget, distance: 0.79065 },
    ]))).toBe(true);
    expect(isUnobstructedTargetSurface(0.79069, hits([
      { object: hiddenSource, distance: 0.79057 },
      { object: bakedHairline, distance: 0.79057 },
      { object: bakedTarget, distance: 0.79069 },
    ]))).toBe(false);
  });

  it('applies a hinge angle and millimetre contact displacement from saved rest transforms', () => {
    const root = model();
    const bind = prepareApartmentModel(root, fixtureRig, initialApartmentState().snapshot);
    applyApartmentPose(root, fixtureRig, bind, { AP_Flap: 85, AP_Button: -4, AP_Finger: 12 });
    expect(root.getObjectByName('AP_Flap')?.rotation.x).toBeCloseTo(85 * Math.PI / 180, 10);
    expect(root.getObjectByName('AP_Button')?.position.z).toBeCloseTo(-0.004, 10);
    expect(root.getObjectByName('AP_Finger')?.position.x).toBeCloseTo(0.012, 10);
    expect(readJointValue(fixtureRig, 'AP_Flap', 0).rotation.angleTo(new Quaternion())).toBeCloseTo(0, 10);
  });

  it('projects an in-front point into the selected camera frame', () => {
    const camera = fixtureRig.cameras.table.phone;
    expect(pointInCameraFrame(camera, 390, 620, new Vector3(0, 0.9, 0))?.x).toBeCloseTo(50, 4);
    expect(pointInCameraFrame(camera, 0, 0, new Vector3())).toBeNull();
  });

  it('projects named rig anchors into CSS pixels for minimum-size scene targets', () => {
    const root = model();
    const camera = new PerspectiveCamera(43, 390 / 620, 0.1, 60);
    camera.position.set(0, 1.5, 2.2);
    camera.lookAt(0, 0.9, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const point = projectApartmentAnchor(root, fixtureRig, 'A_FlapFace', camera, 390, 620);
    expect(point?.x).toBeCloseTo(195, 6);
    expect(point?.y).toBeGreaterThan(310);
    expect(projectApartmentAnchor(root, fixtureRig, 'missing', camera, 390, 620)).toBeNull();
  });

  it('projects a physical rectangle from its named rig corner anchors', () => {
    const root = new Group();
    const housing = new Group();
    housing.name = 'AP_Housing';
    housing.position.y = 0.9;
    root.add(housing);
    const rig = {
      ...fixtureRig,
      anchors: {
        ...fixtureRig.anchors,
        A_RecessTL: { parent: 'AP_Housing', position: [-0.145, 0.012, 0] },
        A_RecessTR: { parent: 'AP_Housing', position: [0.145, 0.012, 0] },
        A_RecessBL: { parent: 'AP_Housing', position: [-0.145, -0.012, 0] },
        A_RecessBR: { parent: 'AP_Housing', position: [0.145, -0.012, 0] },
      },
    } as ApartmentRig;
    const camera = new PerspectiveCamera(43, 390 / 620, 0.1, 60);
    camera.position.set(0, 0.9, 2.2);
    camera.lookAt(0, 0.9, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    const bounds = projectApartmentAnchorBounds(root, rig, ['A_RecessTL', 'A_RecessTR', 'A_RecessBL', 'A_RecessBR'], camera, 390, 620);
    expect(bounds?.width).toBeGreaterThan(100);
    expect(bounds?.height).toBeGreaterThan(0);
    expect(projectApartmentAnchorBounds(root, rig, ['missing', 'A_RecessTL'], camera, 390, 620)).toBeNull();
  });

  it('adopts the generated atlas chart without leaving a duplicate attribute', () => {
    const root = model();
    const mesh = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial());
    mesh.geometry.setAttribute('_atlas', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    root.add(mesh);
    adoptApartmentAtlasCharts(root);
    expect(mesh.geometry.getAttribute('uv')).toBeDefined();
    expect(mesh.geometry.getAttribute('_atlas')).toBeUndefined();
  });
});
