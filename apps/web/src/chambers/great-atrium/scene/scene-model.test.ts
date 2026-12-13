import { describe, expect, it } from 'vitest';
import { ATRIUM_MOTION_MS, createSetDirector } from './pose.ts';
import { BoxGeometry, BufferGeometry, Group, InstancedMesh, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Raycaster, Vector3 } from 'three';
import { capturedPress, greatAtriumRuntime } from '../model.ts';
import { fixtureRig } from './__fixtures__/rig.ts';
import rigJson from '../rig.json';
import type { AtriumRig } from './rig-types.ts';
import {
  directorInput,
  routeGeometry,
  sceneHitForRay,
  PHONE_FRAME_LIFT,
  frameProjector,
  hitBindingForObject,
  applyAtriumPose,
  strokeMidpoint,
  modelPointToRoom,
  prepareRoomModel,
  runtimeCameraForView,
  supportForSquare,
} from './scene-model.ts';

function initialView() {
  return greatAtriumRuntime.view(greatAtriumRuntime.restore(null, null, [], 0));
}

describe('Great Atrium scene model bindings', () => {
  it('uses the real rig table camera eyes in Y-up model space above the floor', () => {
    const rig = rigJson as unknown as AtriumRig;
    for (const [phone, mode] of [[true, 'phone'], [false, 'desktop']] as const) {
      const frame = runtimeCameraForView(rig, initialView(), phone);
      const pose = rig.cameras.inspectionTable[mode];
      expect(frame.position.toArray()).toEqual(pose.position);
      expect(frame.target.toArray()).toEqual(pose.target);
      expect(frame.position.y).toBeGreaterThan(0);
    }
  });

  it('shows the wide station frame on a station change and cuts closer only on the press that needs it', () => {
    const rig = rigJson as unknown as AtriumRig;
    const start = greatAtriumRuntime.restore(null, null, [], 0);
    const pressed = (state: typeof start, controlId: string) => {
      const available = greatAtriumRuntime.view(state);
      const action = [...available.controls, ...available.overflow].find((entry) => entry.controlId === controlId);
      if (!action) throw new Error(`No ${controlId} control`);
      const press = capturedPress(state, action);
      const down = greatAtriumRuntime.step(state, { type: 'press-down', press }).state;
      return greatAtriumRuntime.step(down, { type: 'activate', press }).state;
    };
    for (const [id, key] of [['low-arm', 'lowArm'], ['repair-anchor', 'repairAnchor'], ['bench', 'bench']] as const) {
      const atStation = greatAtriumRuntime.step(start, { type: 'select-station', id }).state;
      for (const [phone, mode] of [[true, 'phone'], [false, 'desktop']] as const) {
        const frame = runtimeCameraForView(rig, greatAtriumRuntime.view(atStation), phone);
        expect(frame.position.toArray(), `${id} ${mode} position`).toEqual(rig.cameras[key][mode].position);
        expect(frame.target.toArray(), `${id} ${mode} target`).toEqual(rig.cameras[key][mode].target);
        expect(frame.fov, `${id} ${mode} field of view`).toBe(rig.cameras[key][mode].fieldOfViewDegrees);
      }
    }
    const closeUp = (id: string) => rig.closeUps.find((frame) => frame.id === id)!;
    const tilted = pressed(greatAtriumRuntime.step(start, { type: 'select-station', id: 'low-arm' }).state, 'tilt-arm');
    expect(runtimeCameraForView(rig, greatAtriumRuntime.view(tilted), true).position.toArray()).toEqual(rig.cameras.lowArm.phone.position);
    const rubbed = pressed(tilted, 'rub-leather');
    expect(runtimeCameraForView(rig, greatAtriumRuntime.view(rubbed), true).position.toArray()).toEqual(closeUp('low-arm-stop').position);
    const lifted = pressed(greatAtriumRuntime.step(start, { type: 'select-station', id: 'repair-anchor' }).state, 'lift-repair-tag');
    expect(runtimeCameraForView(rig, greatAtriumRuntime.view(lifted), false).position.toArray()).toEqual(rig.cameras.repairAnchor.desktop.position);
    const turned = pressed(lifted, 'turn-spare');
    expect(runtimeCameraForView(rig, greatAtriumRuntime.view(turned), false).position.toArray()).toEqual(closeUp('repair-cuts').position);
  });

  it('projects rig points through the current frame as percentages of the scene band', () => {
    const rig = rigJson as unknown as AtriumRig;
    const project = frameProjector(rig, initialView(), 390, 650);
    const centre = rig.cameras.inspectionTable.phone.target;
    const atCentre = project([centre[0], -centre[2], centre[1]]);
    expect(atCentre?.left).toBeCloseTo(50, 4);
    // A phone band shows the picture raised clear of the tray: the camera's aim sits above the middle.
    expect(atCentre?.top).toBeCloseTo(50 - 100 * Math.round(650 * PHONE_FRAME_LIFT) / 650, 4);
    const wide = rig.cameras.inspectionTable.desktop.target;
    const desktop = frameProjector(rig, initialView(), 1040, 844)([wide[0], -wide[2], wide[1]]);
    expect(desktop?.left).toBeCloseTo(50, 4);
    expect(desktop?.top).toBeCloseTo(50, 4);
    expect(project([0, -20, 1])).toBeNull();
    expect(frameProjector(rig, initialView(), 0, 0)([0, 3.5, 1])).toBeNull();
    expect(strokeMidpoint([[0, 0, 0], [2, 0, 0], [2, 2, 0]])).toEqual([2, 0, 0]);
    expect(strokeMidpoint([])).toBeNull();
  });

  it('converts fabrication stroke points into the runtime room basis', () => {
    expect(modelPointToRoom([1, 2, 3])).toEqual([1, 3, -2]);
  });

  it('uses the phone camera frame and the representative square support cell from the rig', () => {
    const camera = runtimeCameraForView(fixtureRig, initialView(), true);
    expect(camera.position.toArray()).toEqual([0, 3.194, 0.01]);
    expect(camera.target.toArray()).toEqual([0, 1, -3.5]);
    expect(camera.fov).toBe(30);
    expect(supportForSquare(fixtureRig, fixtureRig.instances.representativeSquare)).toEqual({
      strapInstanceId: 24,
      beam: 'GA_Beam_North',
      column: 'GA_Column_NE',
      foot: 'GA_Foot_NE',
    });
  });

  it('binds destination nodes, exit nodes, and instanced squares to room controls', () => {
    const root = new Group();
    const destination = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    destination.name = 'GA_KeyExchange';
    const exit = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    exit.name = 'GA_ExitLeaf_L';
    const squares = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 1024);
    squares.name = 'GA_Squares_B';
    root.add(destination, exit, squares);

    expect(hitBindingForObject(destination, root, initialView())).toEqual({ objectId: 'drawing', controlId: 'dest-exchange' });
    expect(hitBindingForObject(exit, root, initialView())).toEqual({ objectId: 'interior-door', controlId: 'leave' });
    expect(hitBindingForObject(squares, root, initialView(), 512)).toEqual({
      objectId: 'square',
      square: { batch: 'GA_Squares_B', instanceId: 512 },
    });
  });

  it('lays the hung roof out from the rig as instanced meshes, in the order the picking uses', () => {
    const rig: AtriumRig = {
      ...fixtureRig,
      instances: {
        ...fixtureRig.instances,
        prototypes: { squareB: { node: 'GA_SquarePrototype_B' }, rivet: { node: 'GA_RivetPrototype' } },
        batches: [
          { name: 'GA_Squares_B', prototype: 'squareB', count: 4, layout: { shape: 'grid', rows: 2, columns: 2, origin: [1, 2, 4.6], step: [0.5, 0.25, 0] } },
          { name: 'GA_Rivets', prototype: 'rivet', count: 8, layout: { shape: 'paired-square-corners', baseBatches: ['GA_Squares_B'], offsets: [[-0.1, -0.1, 0.02], [0.1, 0.1, 0.02]] } },
        ],
      },
    };
    const root = new Group();
    for (const name of ['GA_Root', 'GA_Squares_B', 'GA_Rivets']) {
      const holder = new Group();
      holder.name = name;
      root.add(holder);
    }
    for (const name of ['GA_Table', 'GA_Floor', 'GA_SquarePrototype_B', 'GA_RivetPrototype']) {
      const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name }));
      mesh.name = name;
      if (name.includes('Prototype')) mesh.userData['bake'] = 'dynamic';
      root.add(mesh);
    }
    prepareRoomModel(root, rig, initialView());

    const squares = root.getObjectByName('GA_Squares_B_Instances');
    expect(squares, 'the plates are drawn').toBeInstanceOf(InstancedMesh);
    if (!(squares instanceof InstancedMesh)) return;
    expect(squares.count).toBe(4);
    expect(squares.parent?.name).toBe('GA_Squares_B');
    expect(squares.userData['bake']).toBe('dynamic');
    const at = (mesh: InstancedMesh, id: number) => {
      const matrix = new Matrix4();
      mesh.getMatrixAt(id, matrix);
      return new Vector3().setFromMatrixPosition(matrix).toArray().map((value) => Number(value.toFixed(4)));
    };
    // Row-major from the rig origin: id 3 is row 1, column 1, in the runtime basis [x, z, -y].
    expect(at(squares, 0)).toEqual([1, 4.6, -2]);
    expect(at(squares, 3)).toEqual([1.5, 4.6, -2.25]);
    expect(root.getObjectByName('GA_SquarePrototype_B')?.visible, 'the prototype itself is not drawn').toBe(false);
    expect(hitBindingForObject(squares, root, initialView(), 3)).toEqual({ objectId: 'square', square: { batch: 'GA_Squares_B', instanceId: 3 } });

    const rivets = root.getObjectByName('GA_Rivets_Instances');
    expect(rivets).toBeInstanceOf(InstancedMesh);
    if (!(rivets instanceof InstancedMesh)) return;
    expect(rivets.count).toBe(8);
    expect(at(rivets, 0)).toEqual([0.9, 4.62, -1.9]);
    expect(at(rivets, 7)).toEqual([1.6, 4.62, -2.35]);
  });

  it('keeps lettering and lamp glass out of the baked light', () => {
    const root = new Group();
    const marker = new Group();
    marker.name = 'GA_Root';
    root.add(marker);
    const named = (name: string, material: MeshStandardMaterial) => {
      const mesh = new Mesh(new BoxGeometry(), material);
      mesh.name = name;
      root.add(mesh);
      return mesh;
    };
    named('GA_Table', new MeshStandardMaterial({ name: 'GA Oak' }));
    named('GA_Floor', new MeshStandardMaterial({ name: 'GA Stone' }));
    const lettering = named('GA_ExitSign_1', new MeshStandardMaterial({ name: 'GA Ink' }));
    const bulb = named('GA_TableLamp_1', new MeshStandardMaterial({ name: 'GA Lamp Glow', emissive: 0xffaa55, emissiveIntensity: 3 }));
    prepareRoomModel(root, fixtureRig, initialView());
    expect(lettering.userData['bake']).toBe('dynamic');
    expect(bulb.userData['bake']).toBe('dynamic');
    // The bulb is drawn as its own light, above white, and is no lit surface for the bake to read.
    const glass: unknown = bulb.material;
    expect(glass).toBeInstanceOf(MeshBasicMaterial);
    if (glass instanceof MeshBasicMaterial) expect(glass.color.r).toBeGreaterThan(1);
    expect(root.getObjectByName('GA_Table')?.userData['bake']).toBeUndefined();
  });

  it('validates required model nodes and captures a rest pose before display poses', () => {
    const root = new Group();
    const rootMarker = new Group();
    rootMarker.name = 'GA_Root';
    const table = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    table.name = 'GA_Table';
    const floor = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    floor.name = 'GA_Floor';
    root.add(rootMarker, table, floor);

    const pose = prepareRoomModel(root, fixtureRig, initialView());
    expect(pose.transforms.has('GA_Root')).toBe(true);
    expect(pose.transforms.has('GA_Table')).toBe(true);
    expect(() => prepareRoomModel(new Group(), fixtureRig, initialView())).toThrow('Great Atrium model node is missing: GA_Root');
  });

  it('moves the selected fitting into separate press and release poses', () => {
    const state = greatAtriumRuntime.restore(null, null, [], 0);
    const action = { objectId: 'drawing', controlId: 'trace-return', label: 'Trace return', intent: 'act' } as const;
    const press = capturedPress(state, action);
    const pressed = greatAtriumRuntime.step(state, { type: 'press-down', press }).state;
    const root = new Group();
    const rootMarker = new Group();
    rootMarker.name = 'GA_Root';
    const table = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    table.name = 'GA_Table';
    const floor = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    floor.name = 'GA_Floor';
    const shoe = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    shoe.name = 'GA_PencilShoe';
    root.add(rootMarker, table, floor, shoe);
    const restPose = prepareRoomModel(root, fixtureRig, initialView());

    const rest = shoe.position.clone();
    const director = createSetDirector(routeGeometry(fixtureRig));
    director.update(directorInput(initialView()), 0, false);
    director.update(directorInput(greatAtriumRuntime.view(pressed), 'trace-return'), 0, false);
    applyAtriumPose(root, fixtureRig, restPose, greatAtriumRuntime.view(pressed), director.sample(ATRIUM_MOTION_MS.press).pose);
    expect(shoe.position.y).toBeLessThan(rest.y - 0.003);
    expect(shoe.userData['atriumContact']).toBe('pressed');

    // The release seats the pencil: it comes back up and slides from its park onto the Office mark.
    const released = greatAtriumRuntime.step(pressed, { type: 'activate', press }).state;
    director.update(directorInput(greatAtriumRuntime.view(released), 'trace-return'), 1000, false);
    applyAtriumPose(root, fixtureRig, restPose, greatAtriumRuntime.view(released), director.sample(1000 + ATRIUM_MOTION_MS.seat).pose);
    expect(shoe.position.y).toBeCloseTo(rest.y, 6);
    expect(shoe.position.x).toBeLessThan(rest.x - 0.25);
  });

  it('answers a ray with the nearest fitting, and with nothing when furniture or structure is nearer', () => {
    const root = new Group();
    const part = (name: string, z: number, size = 1) => {
      const mesh = new Mesh(new BoxGeometry(size, size, 0.1), new MeshBasicMaterial());
      mesh.name = name;
      mesh.position.set(0, 0, z);
      root.add(mesh);
      return mesh;
    };
    const arm = part('GA_ArmPivot', -3);
    root.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(0, 0, 0), new Vector3(0, 0, -1));
    const view = { phase: 'parked' } as const;
    expect(sceneHitForRay(ray, root, [], view)).toEqual({ objectId: 'low-arm' });

    // The table, the floor, a wall and the bench seat are not fittings, and they hide what is behind them.
    for (const name of ['GA_Table', 'GA_Floor', 'GA_Shell', 'GA_Bench', 'GA_Beam_East', 'GA_Column_NE']) {
      const blocker = part(name, -2, 4);
      root.updateMatrixWorld(true);
      expect(sceneHitForRay(ray, root, [], view), name).toBeNull();
      root.remove(blocker);
    }
    // Glass is seen through, and a hidden fitting answers nothing.
    const pane = part('GA_Windows', -2, 4);
    (pane.material as MeshBasicMaterial).transparent = true;
    root.updateMatrixWorld(true);
    expect(sceneHitForRay(ray, root, [], view)).toEqual({ objectId: 'low-arm' });
    arm.visible = false;
    expect(sceneHitForRay(ray, root, [], view)).toBeNull();
  });

  it('gives a key just beyond a drawn stroke the tap, and the stroke the tap beside the key', () => {
    const root = new Group();
    const add = (name: string, z: number, y: number, size: number) => {
      const mesh = new Mesh(new BoxGeometry(size, 0.02, size), new MeshBasicMaterial());
      mesh.name = name;
      mesh.position.set(0, y, z);
      root.add(mesh);
    };
    add('GA_LeftSheet', 0, 0, 4);
    add('GA_KeyExchange', -0.1, 0.02, 0.1);
    const stroke = new Line(new BufferGeometry().setFromPoints([new Vector3(-1, 0.012, 0), new Vector3(1, 0.012, 0)]), new LineBasicMaterial());
    stroke.userData['atriumControl'] = 'read-line-1';
    // The stroke answers anywhere within 110 mm of its ink, as the scene sets it.
    stroke.raycast = (raycaster, hits) => {
      raycaster.params.Line.threshold = 0.11;
      Line.prototype.raycast.call(stroke, raycaster, hits);
    };
    root.updateMatrixWorld(true);
    stroke.updateMatrixWorld(true);
    const view = { phase: 'exchange' } as const;
    // A low, raking ray like a phone's: it passes over the stroke, inside its reach, before it meets the key.
    const raking = (x: number) => new Raycaster(new Vector3(x, 0.5, 1.78), new Vector3(0, -0.5, -2).normalize());
    expect(sceneHitForRay(raking(0), root, [stroke], view)).toEqual({ objectId: 'drawing', controlId: 'dest-exchange' });
    expect(sceneHitForRay(raking(0.5), root, [stroke], view)).toEqual({ objectId: 'drawing', controlId: 'read-line-1' });
  });
});
