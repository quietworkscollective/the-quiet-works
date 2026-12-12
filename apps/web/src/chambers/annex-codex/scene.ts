import { modelPointToRoom, ROOM_MODEL_PLACEMENT, type FittingPose, type HitBinding, type SceneMark, type ScenePose, type Vector3 } from './contract.ts';
import type { BenchStateInternal, ObjectId } from './model.ts';

type FittingArgs = Omit<FittingPose, 'rotation' | 'visible'> & { readonly rotation?: Vector3; readonly visible?: boolean };

function fitting(args: FittingArgs, selected: ObjectId): FittingPose {
  return {
    ...args,
    position: pointFromPreviousRoomFrame(args.position),
    rotation: args.rotation ?? [0, 0, 0],
    visible: args.visible ?? true,
    ...(args.id === selected ? { opacity: 1 } : args.opacity !== undefined ? { opacity: args.opacity } : {}),
  };
}

/** Re-express P1-5/P1-6 room points as model-local points, then place them in the right-handed frame. */
function pointFromPreviousRoomFrame(point: Vector3): Vector3 {
  const modelLocal: Vector3 = [point[0], point[1], ROOM_MODEL_PLACEMENT.position[2] - point[2]];
  return modelPointToRoom(modelLocal);
}

function outline(id: string, centre: Vector3, colour: 'dark' | 'light'): SceneMark {
  const [x, y, z] = centre;
  const points: Vector3[] = [];
  const width = 0.36;
  const height = 0.25;
  const radius = 0.06;
  const corners = [
    { cx: x - width / 2 + radius, cy: y - height / 2 + radius, start: Math.PI },
    { cx: x + width / 2 - radius, cy: y - height / 2 + radius, start: Math.PI * 1.5 },
    { cx: x + width / 2 - radius, cy: y + height / 2 - radius, start: 0 },
    { cx: x - width / 2 + radius, cy: y + height / 2 - radius, start: Math.PI / 2 },
  ];
  for (const corner of corners) {
    for (let index = 0; index <= 4; index += 1) {
      const angle = corner.start + (Math.PI / 2) * index / 4;
      points.push([corner.cx + Math.cos(angle) * radius, corner.cy + Math.sin(angle) * radius, z]);
    }
  }
  return { id, points: points.map(pointFromPreviousRoomFrame), colour };
}

export const MODEL_NODE_BY_FITTING = {
  'oak-workbench': 'StageShell_Retained_oak_·_#302B25',
  'bench-base': 'Static_Blackened_cast_iron_·_warm_rubbed_edges',
  'workshop-bay': 'StageShell_Lime_plaster_·_#C6C0B0',
  'bench-light': 'Static_Ivory_ceramic_task-lamp_diffuser',
  'glass-guide-rail': 'Glass leaf brass rail',
  'pane-left': 'Left ground-glass leaf',
  'pane-right': 'Right ground-glass leaf',
  'tin-a': 'TIN A enamel body',
  'tin-a-lid': 'TinA_Lid',
  'wooden-boat': 'WoodenBoat',
  'boat-mast': 'BoatMast',
  'tin-b': 'TIN B enamel body',
  'tin-b-lid': 'TinB_Lid',
  'blue-bowl': 'Blue ceramic bowl',
  cotton: 'Folded cotton cloth',
  eraser: 'EraserSled',
  'guide-shoe': 'GuideShoe',
  'pantograph-arm': 'PantographFollower',
  'pencil-rest': 'PencilRest',
  'maker-plate': 'ProvenancePlate',
  'service-drawer': 'ServiceDrawer',
  'wing-nut': 'WingNut',
  'hood-plate': 'Comparison label',
  'ratio-plate': 'Static_Muted_warm_label_stock',
  'lid-handle': 'SelectorPointer',
} as const;

const MODEL_PROXY_ANCHOR_BY_FITTING = {
  'boat-cradle': 'WoodenBoat',
  'hand-catch': 'SelectorPointer',
  'trial-record': 'ServiceDrawer',
  'metal-clip': 'ServiceDrawer',
  'drawer-tab': 'ServiceDrawer',
  'spare-socket': 'ServiceDrawer',
  'spare-pin': 'ServiceDrawer',
  'inner-rail': 'TinA',
} as const;

const MODEL_NODE_MAP = { ...MODEL_NODE_BY_FITTING, ...MODEL_PROXY_ANCHOR_BY_FITTING };
/** Fittings the model draws itself. The drawer's contents are modelled inside the ServiceDrawer node. */
const MODEL_PROXY_FITTING_IDS = [
  ...Object.keys(MODEL_NODE_BY_FITTING), 'portrait-plate',
  'trial-record', 'metal-clip', 'drawer-tab', 'spare-socket', 'spare-pin',
  // The open tins show the model's own boat and bowl; no stand-in bar or cradle is drawn over them.
  'inner-rail', 'boat-cradle',
];

const MODEL_POSE_FITTING_IDS = [
  'pane-left', 'pane-right', 'tin-a-lid', 'wooden-boat', 'tin-b-lid',
  'blue-bowl', 'cotton', 'guide-shoe', 'service-drawer',
] as const;

type CameraFrameId = BenchStateInternal['station'] | 'boat-close' | 'shoe-close';

const CAMERA_FRAMES: Readonly<Record<CameraFrameId, { readonly position: Vector3; readonly target: Vector3 }>> = {
  pantograph: { position: [0, 1.8, 3.6], target: [0, 1.0339885, -0.2149995] },
  'specimen-hood': { position: [0, 2.2350302, 0.8499999], target: [0, 1.2350302, -1.1500001] },
  'service-drawer': { position: [-1.42, 0.982, 1.906], target: [-1.2, 0.595, 1.085] },
  'boat-close': { position: [-1.2, 3, -2], target: [0.3873223, 1.152, -1.1973224] },
  'shoe-close': { position: [-1.39, 1.45, 1.85], target: [-1.1403662, 0.8555, 1.3003659] },
};

const PLATE_CLOSE_CAMERA_BY_OBJECT: Readonly<Record<string, { readonly position: Vector3; readonly target: Vector3 }>> = {
  'ratio-plate': { position: [0, 1.8, 3.6], target: [0, 1.0339885, -0.2149995] },
  'portrait-plate': { position: [0, 1.8, 3.6], target: [0, 1.0339885, -0.2149995] },
  'hood-plate': { position: [0.3, 2.3, 1], target: [0, 1.2350302, -1.1500001] },
  'inner-rail': { position: [0.3, 2.3, 1], target: [0, 1.2350302, -1.1500001] },
  'maker-plate': { position: [0, 1.8, 3.6], target: [0, 1.0339885, -0.2149995] },
};

export function sceneFor(
  state: BenchStateInternal,
  _reducedMotion: boolean,
  restFittings?: readonly FittingPose[],
): ScenePose {
  const closeBoat = state.frame === 'boat-close';
  const closeShoe = state.frame === 'shoe-close';
  const closePlate = state.frame === 'plate-close';
  const frame = closeBoat ? 'wooden-boat' : closeShoe ? 'guide-shoe' : closePlate ? state.selectedObject : state.station;
  const defaultCamera = CAMERA_FRAMES.pantograph;
  const camera = closeBoat ? CAMERA_FRAMES['boat-close']
    : closeShoe ? CAMERA_FRAMES['shoe-close']
      : closePlate ? PLATE_CLOSE_CAMERA_BY_OBJECT[state.selectedObject] ?? defaultCamera
        : CAMERA_FRAMES[state.station];
  const drawerSlide = state.drawer === 'open' ? 0.34 : 0;

  const fittings: FittingPose[] = [
    fitting({ id: 'oak-workbench', shape: 'box', material: 'wood', position: [0, -0.05, 0.08], scale: [3.2, 0.18, 1.18] }, state.selectedObject),
    fitting({ id: 'bench-base', shape: 'box', material: 'wood', position: [0, -0.63, 0.08], scale: [2.8, 0.82, 0.84] }, state.selectedObject),
    fitting({ id: 'workshop-bay', shape: 'box', material: 'neutral', position: [0, 1.15, -0.62], scale: [4.2, 2.3, 0.12], opacity: 0.82 }, state.selectedObject),
    fitting({ id: 'bench-light', shape: 'cylinder', material: 'brass', position: [0, 2.15, -0.2], scale: [0.42, 0.08, 0.42], rotation: [Math.PI / 2, 0, 0] }, state.selectedObject),
    fitting({ id: 'glass-guide-rail', shape: 'box', material: 'brass', position: [0, 1.32, -0.02], scale: [2.35, 0.06, 0.12] }, state.selectedObject),
    fitting({ id: 'pane-left', shape: 'box', material: 'glass', position: [state.panesTogether ? 0.06 : 0.58, 1.18, -0.06], scale: [0.82, 0.57, 0.035], opacity: 0.3 }, state.selectedObject),
    fitting({ id: 'pane-right', shape: 'box', material: 'glass', position: [state.panesTogether ? -0.06 : -0.58, 1.18, -0.06], scale: [0.82, 0.57, 0.035], opacity: 0.3 }, state.selectedObject),
    fitting({ id: 'tin-a', shape: 'cylinder', material: 'brass', position: [0.65, 0.22, 0.06], scale: [0.58, 0.43, 0.52] }, state.selectedObject),
    fitting({ id: 'tin-b', shape: 'cylinder', material: 'brass', position: [-0.65, 0.22, 0.06], scale: [0.58, 0.43, 0.52] }, state.selectedObject),
    fitting({ id: 'tin-a-lid', shape: 'cylinder', material: 'brass', position: [0.65, state.lids === 'open' ? 0.48 : 0.45, state.lids === 'open' ? -0.19 : 0.06], scale: [0.59, 0.12, 0.54], rotation: [state.lids === 'open' ? -0.9 : 0, 0, 0] }, state.selectedObject),
    fitting({ id: 'tin-b-lid', shape: 'cylinder', material: 'brass', position: [-0.65, state.lids === 'open' ? 0.48 : 0.45, state.lids === 'open' ? -0.19 : 0.06], scale: [0.59, 0.12, 0.54], rotation: [state.lids === 'open' ? -0.9 : 0, 0, 0] }, state.selectedObject),
    fitting({ id: 'wooden-boat', shape: 'box', material: 'wood', position: [0.65, state.boat === 'seated' ? 0.31 : 0.55, state.boat === 'seated' ? 0.05 : 0.02], scale: [0.67, 0.15, 0.27], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'boat-mast', shape: 'cylinder', material: 'wood', position: [0.65, state.mast === 'raised' ? 0.89 : 0.62, 0.02], scale: [0.035, 0.62, 0.035], rotation: [0, 0, state.mast === 'raised' ? 0 : Math.PI / 2], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'boat-cradle', shape: 'box', material: 'wood', position: [0.414, 1.064, -1.2], scale: [0.28, 0.045, 0.2], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'blue-bowl', shape: 'sphere', material: 'glass', position: [-0.65, 0.39, 0.05], scale: [0.38, 0.2, 0.34], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'cotton', shape: 'box', material: 'paper', position: [-0.65, 0.27, 0.07], scale: [0.55, 0.08, 0.48], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'lid-handle', shape: 'box', material: state.catch === 'held' ? 'brass' : 'wood', position: [0, 0.78, 0.38], scale: [0.75, 0.1, 0.08] }, state.selectedObject),
    fitting({ id: 'hand-catch', shape: 'cylinder', material: 'brass', position: [-1.24, state.catch === 'held' ? 0.98 : 1.14, 0.8], scale: [0.065, 0.24, 0.065], visible: true }, state.selectedObject),
    fitting({ id: 'pencil-rest', shape: 'box', material: 'paper', position: [1.15, 0.45, 0.23], scale: [0.35, 0.1, 0.22] }, state.selectedObject),
    fitting({ id: 'pantograph-arm', shape: 'box', material: 'brass', position: [-1.16, 0.82, 0.12], scale: [0.92, 0.05, 0.06], rotation: [0, 0, -0.2] }, state.selectedObject),
    fitting({ id: 'wing-nut', shape: 'cylinder', material: 'brass', position: [-1.25, 1.0, 0.04], scale: [0.11, 0.08, 0.11] }, state.selectedObject),
    fitting({ id: 'eraser', shape: 'box', material: 'paper', position: [1.42, 1.15, 0.0], scale: [0.22, 0.07, 0.12] }, state.selectedObject),
    fitting({ id: 'service-drawer', shape: 'box', material: 'wood', position: [0, -0.39, 0.67 + drawerSlide], scale: [1.52, state.drawer === 'open' ? 0.19 : 0.1, state.drawer === 'open' ? 0.65 : 0.28] }, state.selectedObject),
    fitting({ id: 'trial-record', shape: 'box', material: 'paper', position: [-1.2, 0.86, 0.47], scale: [0.34, 0.035, 0.14], visible: state.drawer === 'open' }, state.selectedObject),
    fitting({ id: 'metal-clip', shape: 'box', material: 'brass', position: [-1.2, 0.89, 0.45], scale: [0.1, 0.05, 0.08], visible: state.drawer === 'open' }, state.selectedObject),
    fitting({ id: 'drawer-tab', shape: 'box', material: 'paper', position: [-1.2, state.revealed ? 0.82 : 0.64, 0.39], scale: [0.2, 0.05, 0.07], visible: state.revealed }, state.selectedObject),
    fitting({ id: 'guide-shoe', shape: 'box', material: 'brass', position: [state.shoe === 'socket' ? -0.055 : -0.15, -0.07, 0.57], scale: [0.39, 0.1, 0.15], visible: state.drawer === 'open' }, state.selectedObject),
    fitting({ id: 'spare-socket', shape: 'cylinder', material: 'brass', position: [-1.1, 0.87, 0.46], scale: [0.13, 0.045, 0.13], visible: state.drawer === 'open' }, state.selectedObject),
    fitting({ id: 'spare-pin', shape: 'cylinder', material: 'brass', position: [-1.3, 0.85, 0.46], scale: [0.035, 0.27, 0.035], visible: state.drawer === 'open' }, state.selectedObject),
    fitting({ id: 'ratio-plate', shape: 'box', material: 'paper', position: [-0.95, 1.42, -0.02], scale: [0.48, 0.1, 0.045] }, state.selectedObject),
    fitting({ id: 'portrait-plate', shape: 'box', material: 'paper', position: [-1.25, 1.28, -0.02], scale: [0.48, 0.12, 0.045] }, state.selectedObject),
    fitting({ id: 'hood-plate', shape: 'box', material: 'paper', position: [0, 1.67, -0.05], scale: [1.18, 0.18, 0.045] }, state.selectedObject),
    fitting({ id: 'inner-rail', shape: 'box', material: 'paper', position: [0, 1.06, -1.15], scale: [0.9, 0.025, 0.025], visible: state.lids === 'open' }, state.selectedObject),
    fitting({ id: 'maker-plate', shape: 'box', material: 'paper', position: [0, -0.39, 0.57], scale: [0.44, 0.05, 0.04] }, state.selectedObject),
  ];

  const marks: SceneMark[] = [];
  if (state.left === 'a') marks.push(outline('outline-a', [0.58, 1.18, 0.0], 'dark'));
  if (state.left === 'wing') marks.push(outline('outline-wing', [0.58, 1.18, 0.0], 'dark'));
  if (state.right === 'b') marks.push(outline('outline-b', [-0.58, 1.18, 0.0], 'dark'));
  if (state.service === 'shoe') marks.push(outline('outline-shoe', [0.45, -0.06, 0.83], 'dark'));

  const objectIds = [
    'tin-a', 'tin-b', 'lid-handle', 'wing-nut', 'pencil-rest', 'eraser', 'service-drawer',
    'trial-record', 'guide-shoe', 'wooden-boat', 'bowl-and-cotton', 'ratio-plate',
    'portrait-plate', 'hood-plate', 'inner-rail', 'maker-plate', 'workshop-bay',
    'oak-workbench', 'bench-base', 'bench-light', 'glass-guide-rail',
  ] as const;
  const hitBindings: HitBinding[] = [
    ...objectIds.map((id) => ({ fittingId: id, objectId: id })),
    { fittingId: 'pane-left', objectId: 'tin-a' },
    { fittingId: 'pane-right', objectId: 'tin-b' },
    { fittingId: 'boat-mast', objectId: 'wooden-boat' },
    { fittingId: 'blue-bowl', objectId: 'bowl-and-cotton' },
    { fittingId: 'cotton', objectId: 'bowl-and-cotton' },
    { fittingId: 'hand-catch', objectId: 'lid-handle' },
  ];
  return {
    camera: {
      frame,
      position: pointFromPreviousRoomFrame(camera.position),
      target: pointFromPreviousRoomFrame(camera.target),
    },
    fittings,
    modelNodeByFitting: MODEL_NODE_MAP,
    modelProxyFittingIds: MODEL_PROXY_FITTING_IDS,
    modelPoseFittingIds: MODEL_POSE_FITTING_IDS,
    modelNodeVisibilityByName: {
      BoatMast: state.lids === 'open',
      'Folded mast': state.mast === 'folded',
      'Raised mast': state.mast === 'raised',
      WaxLine_TinA: state.left === 'a',
      WaxLine_Wingnut: state.left === 'wing',
      WaxLine_TinB: state.right === 'b',
    },
    modelNodeByMark: {
      'outline-a': 'WaxLine_TinA',
      'outline-wing': 'WaxLine_Wingnut',
      'outline-b': 'WaxLine_TinB',
    },
    ...(restFittings ? { restFittings } : {}),
    marks,
    hitBindings,
  };
}
