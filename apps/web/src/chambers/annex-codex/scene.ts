import type { OutlineViewId, ScenePose } from './contract.ts';
import { sceneHotspots, type BenchStateInternal } from './model.ts';

const STATION_VIEW: Readonly<Record<BenchStateInternal['station'], OutlineViewId>> = {
  pantograph: 'bench',
  'specimen-hood': 'hood',
  'service-drawer': 'drawer',
};

const PLATE_VIEW: Readonly<Record<string, OutlineViewId>> = {
  'ratio-plate': 'plate-ratio',
  'portrait-plate': 'plate-portrait',
  'hood-plate': 'plate-hood',
  'inner-rail': 'plate-rail',
  'maker-plate': 'plate-maker',
};

/** The view the camera rests at for a state: a close frame when one is held, else the station's. */
export function viewFor(state: BenchStateInternal): OutlineViewId {
  if (state.inspect) return state.inspect;
  if (state.frame === 'boat-close') return 'boat';
  if (state.frame === 'shoe-close') return 'shoe';
  if (state.frame === 'plate-close') return PLATE_VIEW[state.selectedObject] ?? STATION_VIEW[state.station];
  return STATION_VIEW[state.station];
}

/** What the scene shows for a state. The last request's cue is passed on only while it is the latest. */
export function sceneFor(state: BenchStateInternal): ScenePose {
  return {
    view: viewFor(state),
    set: {
      left: state.left, right: state.right, service: state.service, catch: state.catch,
      panesTogether: state.panesTogether, lids: state.lids, grip: state.grip, shoe: state.shoe,
      drawer: state.drawer, boat: state.boat, mast: state.mast, cloth: state.cloth,
    },
    cue: state.cue && state.cue.serial === state.actionSerial ? state.cue : null,
    hotspots: sceneHotspots(state),
    selected: state.selectedObject,
  };
}
