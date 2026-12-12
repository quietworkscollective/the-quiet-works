/**
 * The model's named nodes, as the runtime uses them. `build.py` authors every one; the bake runner
 * fails a model that drops any. A fitting's nodes take its outline and answer its pointer.
 */
export const HOTSPOT_NODES: Readonly<Record<string, readonly string[]>> = {
  'tin-a': ['TIN A enamel body', 'TinA_Lid'],
  'tin-b': ['TIN B enamel body', 'TinB_Lid'],
  'pane-left': ['Left ground-glass leaf'],
  'pane-right': ['Right ground-glass leaf'],
  'lid-handle': ['LidHandle', 'LidCatch'],
  'wing-nut': ['WingNut'],
  'pencil-rest': ['PencilRest', 'PantographFollower'],
  eraser: ['EraserSled'],
  'service-drawer': ['ServiceDrawer'],
  'trial-record': ['TrialRecord'],
  'guide-shoe': ['GuideShoe'],
  'wooden-boat': ['WoodenBoat'],
  'boat-mast': ['BoatMast'],
  'bowl-and-cotton': ['Blue ceramic bowl', 'Folded cotton cloth', 'Liftable cloth edge'],
  'ratio-plate': ['RatioPlate'],
  'portrait-plate': ['PortraitPlate'],
  'hood-plate': ['Comparison label'],
  'inner-rail': ['InnerRail', 'InnerRailB'],
  'maker-plate': ['ProvenancePlate'],
};

/** Nodes the runtime moves, shows, hides or draws with its own material. */
export const MOVING_NODES: readonly string[] = [
  'TinA_Lid', 'TinB_Lid', 'LidHandle', 'LidCatch',
  'Left ground-glass leaf', 'Right ground-glass leaf',
  'WaxLine_TinA', 'WaxLine_Wingnut', 'WaxLine_TinB', 'WaxLine_Service', 'GlassHaze_Left', 'GlassHaze_Right',
  'PantographArmUpper', 'PantographArmFore', 'PantographFollower',
  'StylusCarriage', 'StylusArm', 'EraserSled',
  'ServiceDrawer', 'TrialRecord', 'GuideShoe',
  'WoodenBoat', 'BoatMast', 'Liftable cloth edge',
];

/** Lamp glass keeps its live glow and stays out of the static light bake. */
export const GLOW_NODES: readonly string[] = ['TaskLampGlass', 'TaskLampLining', 'HoodLampGlass'];

/** Every node the runtime looks up by name. */
export const REQUIRED_NODES: readonly string[] = [
  ...new Set([...Object.values(HOTSPOT_NODES).flat(), ...MOVING_NODES, ...GLOW_NODES, 'TinA', 'TinB', 'PencilRest']),
];

const LIVE: ReadonlySet<string> = new Set([...Object.values(HOTSPOT_NODES).flat(), ...MOVING_NODES, ...GLOW_NODES]);

/** Nodes kept out of the static merge and the static light bake. */
export function isLiveOutlineNode(name: string): boolean {
  return LIVE.has(name);
}

const HOTSPOT_BY_NODE: ReadonlyMap<string, string> = new Map(
  Object.entries(HOTSPOT_NODES).flatMap(([id, nodes]) => nodes.map((node) => [node, id] as const)),
);

export function hotspotForNode(name: string): string | undefined {
  return HOTSPOT_BY_NODE.get(name);
}
