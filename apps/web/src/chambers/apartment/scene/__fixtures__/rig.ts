import type { ApartmentRig, CameraFrame } from '../rig-types.ts';

const frame = (position: readonly [number, number, number], target: readonly [number, number, number], fieldOfViewDegrees: number): CameraFrame => ({
  position, target, fieldOfViewDegrees, rollDegrees: 0, envelope: ['AP_Root'],
});
const desktop = frame([0, 1.6, 2], [0, 0.9, 0], 48);
const phone = frame([0, 1.5, 2.2], [0, 0.9, 0], 43);
const twoScreens = { desktop, phone };
const stationCameras = { table: twoScreens, kitchen: twoScreens, 'entry-sofa': twoScreens };
const twoReveals = { 'transmitter-reveal': twoScreens, 'saucer-reveal': twoScreens };
const fitFrames = Object.fromEntries([
  'transmitter', 'bent-key', 'service-papers', 'repair-cover', 'phone', 'bill', 'cup-saucer',
  'table-plate', 'service-tag', 'shopping-list', 'cushion', 'door',
].map((id) => [`fit-${id}`, twoScreens]));

export const fixtureRig = {
  schemaVersion: 1,
  coordinateSystem: { fabrication: 'X right, D away from Table visitor, H up', runtime: '[x, h, -d]', cameraRollDegrees: 0, yawLimitDegrees: 90 },
  modelNodes: {
    root: 'AP_Root', required: ['AP_Root', 'AP_Flap', 'AP_Key', 'AP_Button', 'AP_Finger', 'AP_Rod', 'AP_Pawl', 'AP_Wheel', 'AP_RecordShutter', 'AP_Pendant'],
    auxiliary: [], parentContracts: {}, nodeTransforms: {},
  },
  anchors: { A_FlapFace: { parent: 'AP_Flap', position: [0, 0, 0] }, A_ButtonFace: { parent: 'AP_Button', position: [0, 0, 0] } },
  pivots: {
    AP_Key: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Z', kind: 'rotate', rest: 0, end: 90 },
    AP_Flap: { parent: 'AP_Root', pivot: [0, 0.58, 0], axis: 'X', kind: 'rotate', rest: 0, end: 85 },
    AP_Button: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Z', kind: 'compress', rest: 0, end: -4 },
    AP_Finger: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'X', kind: 'translate', rest: 0, end: 12 },
    AP_Rod: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'X', kind: 'translate', rest: 0, end: 12 },
    AP_Pawl: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Z', kind: 'rotate', rest: 0, end: 9 },
    AP_Wheel: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Z', kind: 'rotate', rest: 0, end: 15 },
    AP_RecordShutter: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Y', kind: 'translate', rest: 0, end: 32 },
    AP_Pendant: { parent: 'AP_Root', pivot: [0, 0, 0], axis: 'Z', kind: 'rotate', rest: -2, end: 2 },
  },
  cameras: stationCameras,
  reveals: twoReveals,
  fitFrames,
  assemblies: {
    transmitter: { root: 'AP_Root', support: [], hitParts: { flap: ['AP_Flap'], button: ['AP_Button'], wheel: ['AP_Wheel'], linkage: ['AP_Finger'], shutter: ['AP_RecordShutter'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'bent-key': { root: 'AP_Key', support: [], hitParts: { key: ['AP_Key'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'service-papers': { root: 'AP_Root', support: [], hitParts: { papers: ['AP_Flap'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'repair-cover': { root: 'AP_Root', support: [], hitParts: { 'cover-tab': ['AP_Flap'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    phone: { root: 'AP_Root', support: [], hitParts: { phone: ['AP_Button'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    bill: { root: 'AP_Root', support: [], hitParts: { bill: ['AP_Button'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'cup-saucer': { root: 'AP_Root', support: [], hitParts: { cup: ['AP_Button'], saucer: ['AP_Wheel'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'table-plate': { root: 'AP_Root', support: [], hitParts: { plate: ['AP_Button'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'service-tag': { root: 'AP_Root', support: [], hitParts: { tag: ['AP_Button'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    'shopping-list': { root: 'AP_Root', support: ['AP_Fridge'], hitParts: { magnet: ['AP_Button'], list: ['AP_Flap'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    cushion: { root: 'AP_Root', support: ['AP_Sofa'], hitParts: { cushion: ['AP_Flap'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
    door: { root: 'AP_Root', support: ['AP_DoorJamb'], hitParts: { door: ['AP_Flap'] }, contactAnchors: [], sweptBounds: { min: [-1, 0, -1], max: [1, 2, 1] } },
  },
  runtimeLights: [
    { name: 'AP_PendantLight', type: 'SpotLight', position: [-0.1, 1.55, 0.24], target: [0, 0.68, -0.03], colour: [1, 0.83, 0.64], power: 235, distance: 1.4, angle: 76, penumbra: 1, castShadow: true },
    { name: 'AP_CabinetLight', type: 'PointLight', position: [-1.05, 1.43, -0.4], target: [-1.2, 0.88, -0.3], colour: [1, 0.87, 0.72], power: 48, distance: 0.9, castShadow: false },
  ],
  bakeLights: [], lettering: [], dimensionsMm: {},
  budgets: { workingDrawCalls: 72, maxDrawCalls: 150, workingTriangles: 73260, maxTriangles: 250000, sourceModelBytesMax: 6500000, runtimeModelBytesMax: 1000000, coldRouteTargetBytes: 2800000 },
} as unknown as ApartmentRig;
