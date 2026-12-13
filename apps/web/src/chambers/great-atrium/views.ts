import type { FrameTarget } from './contract.ts';

/**
 * The framed views the camera rests at: the four stations and the close views of single fittings.
 * A station change shows the station's wide frame. A close view belongs to a fitting chosen at the
 * table, or to the press that needs the nearer look: the exposed leather at the low arm and the
 * turned spare at the repair anchor. The bench note is read within the bench frame.
 */
export type AtriumViewId =
  | 'table' | 'low-arm' | 'repair-anchor' | 'bench'
  | 'inspection-documents' | 'cover-pivot' | 'low-arm-stop' | 'repair-cuts';

export const ATRIUM_CLOSE_VIEWS: readonly AtriumViewId[] = [
  'inspection-documents', 'cover-pivot', 'low-arm-stop', 'repair-cuts',
];

export interface ViewPoses {
  readonly leather: 'folded' | 'exposed';
  readonly spare: 'sewn' | 'turned';
}

export function atriumViewId(frame: FrameTarget, poses: ViewPoses): AtriumViewId {
  const object = frame.object;
  if (object === 'office-inspection' || object === 'tomorrow-dispatch' || object === 'bracket') return 'inspection-documents';
  if (object === 'hinged-cover') return 'cover-pivot';
  if (object === 'low-arm' && poses.leather === 'exposed') return 'low-arm-stop';
  if (object === 'repair-tag' && poses.spare === 'turned') return 'repair-cuts';
  return frame.station === 'inspection-table' ? 'table' : frame.station;
}

/** The arrival view alone turns across the whole built arc; every other view keeps a small glance. */
export function isWideView(view: AtriumViewId): boolean {
  return view === 'table';
}
