import type { CodexRoomRig, CameraPose, RigJoint, RigAnchor, Vec3 } from '../rig-types.ts';

function joint(node: string, rest: number, travel: number, unit: RigJoint['unit'], axis: Vec3 = [1, 0, 0]): RigJoint {
  return { node, parent: node === 'doorLever' || node === 'doorLatch' ? 'doorLeaf' : 'CR_Room', pivot: [0, 0, 0], axis, rest,
    minimum: Math.min(rest, rest + travel), maximum: Math.max(rest, rest + travel), unit, travel, endPose: 'fixture end' };
}

function camera(projection: CameraPose['projection'] = 'perspective'): CameraPose {
  return {
    position: [0, 0, 2], target: [0, 0, 0], rollDegrees: 0, projection,
    ...(projection === 'perspective' ? { fieldOfViewDegrees: 40 as const } : { orthographicWidthMm: 1000 }),
  };
}

function screenPair(pose = camera()) { return { desktop: pose, phone: pose }; }

const baseAnchor: RigAnchor = { parent: 'indexBoard', position: [0, 0, 0], normal: [0, 0, 1] };

export const fixtureRig = {
  schemaVersion: 1,
  model: 'codex-room',
  coordinateSystem: {},
  modelNodes: {
    root: 'CR_Room', required: ['CR_Room', 'indexBoard', 'registerCover', 'leaf1974', 'leaf1972', 'leaf1976', 'duplicateCard', 'clothGuard', 'lampShade', 'lampCord', 'doorLeaf', 'doorLever', 'doorLatch'],
    parentContracts: {}, auxiliary: [],
  },
  stage: {},
  joints: {
    indexBoard: joint('indexBoard', 42, 18, 'degrees'),
    registerCover: joint('registerCover', 0, -170, 'degrees', [0, 0, -1]),
    leaf1974: joint('leaf1974', 0, 165, 'degrees', [0, 0, 1]),
    leaf1972: joint('leaf1972', 0, 165, 'degrees', [0, 0, 1]),
    leaf1976: joint('leaf1976', 0, 1, 'degrees', [0, 0, 1]),
    duplicateCard: joint('duplicateCard', 110, -110, 'degrees'),
    clothGuard: joint('clothGuard', 0, 110, 'degrees', [-1, 0, 0]),
    lampShade: joint('lampShade', 0, 6, 'degrees'), lampCord: joint('lampCord', 0, 8, 'degrees'),
    doorLeaf: joint('doorLeaf', 0, 65, 'degrees', [0, 1, 0]),
    doorLever: joint('doorLever', 0, -25, 'degrees', [0, 0, -1]), doorLatch: joint('doorLatch', 0, -8, 'mm', [-1, 0, 0]),
  },
  anchors: {
    A_IndexBoard: baseAnchor,
    A_IndexAuthority: { parent: 'indexBoard', position: [0, 0, 0], normal: [0, 0, 1], corners: [[-0.105, -0.012, 0], [0.105, -0.012, 0], [0.105, 0.012, 0], [-0.105, 0.012, 0]], detail: { widthMm: 210, heightMm: 24 } },
    A_Leaf1Authority: { ...baseAnchor, parent: 'leaf1974', corners: [[-0.105, -0.012, 0], [0.105, -0.012, 0], [0.105, 0.012, 0], [-0.105, 0.012, 0]] },
    A_Leaf2Authority: { ...baseAnchor, parent: 'leaf1972', corners: [[-0.105, -0.012, 0], [0.105, -0.012, 0], [0.105, 0.012, 0], [-0.105, 0.012, 0]] },
    A_Leaf3Authority: { ...baseAnchor, parent: 'leaf1976', corners: [[-0.105, -0.012, 0], [0.105, -0.012, 0], [0.105, 0.012, 0], [-0.105, 0.012, 0]] },
    A_DuplicateAuthority: { ...baseAnchor, parent: 'duplicateCard', corners: [[-0.105, -0.012, 0], [0.105, -0.012, 0], [0.105, 0.012, 0], [-0.105, 0.012, 0]] },
  },
  cameras: {
    index: { role: 'fixture wide', ...screenPair() }, binder: { role: 'fixture wide', ...screenPair() }, frame: { role: 'fixture wide', ...screenPair() },
    'index-evidence': { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    'index-memo': { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    'leaf-1-evidence': { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    'leaf-2-evidence': { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    'leaf-3-evidence': { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    schedule: { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    comparison: { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    correction: { role: 'fixture evidence', ...screenPair(camera('orthographic')) },
    repair: { role: 'fixture detail', ...screenPair() }, 'cover-inspection': { role: 'fixture detail', ...screenPair() },
  },
  forms: {},
  lighting: { runtimeLights: [], environmentIntensity: 0, sources: [] },
  materialAtlases: {}, lettering: { authorityFields: {}, authenticatedFields: [], inMemoryOnly: true }, budgets: {},
} as unknown as CodexRoomRig;
