import type { StationPicture } from './StationPanorama.tsx';
import tableUrl from '../assets/station-table.webp?url';
import tablePhoneUrl from '../assets/station-table-phone.webp?url';
import armUrl from '../assets/station-arm.webp?url';
import armPhoneUrl from '../assets/station-arm-phone.webp?url';
import repairUrl from '../assets/station-repair.webp?url';
import repairPhoneUrl from '../assets/station-repair-phone.webp?url';
import benchUrl from '../assets/station-bench.webp?url';
import benchPhoneUrl from '../assets/station-bench-phone.webp?url';
import closeInspectionDocumentsUrl from '../assets/station-close-inspection-documents.webp?url';

/** Path-traced from the room's source model at the rig's own cameras. A view without a picture shows the live hall. */
const SHARED = { stops: [-11, 3], gain: 1.5 } as const;
const DESKTOP_STATIONS: readonly StationPicture[] = [
  { ...SHARED, url: tableUrl, position: [0, 1.9, 0.85], heading: 0.0, bounds: [-92, 92, -56, 31] },
  { ...SHARED, url: armUrl, position: [-1.35, 2.05, -3.45], heading: -90.0, bounds: [-92, 92, -76, 10] },
  { ...SHARED, url: repairUrl, position: [3.3, 1.6, -3], heading: -34.08, bounds: [-92, 92, -65, 9] },
  { ...SHARED, url: benchUrl, position: [-3.3, 1.45, -0.75], heading: -86.19, bounds: [-92, 92, -55, 28] },
];
const PHONE_STATIONS: readonly StationPicture[] = [
  { ...SHARED, url: tablePhoneUrl, position: [0, 1.95, 1.3], heading: 0.0, bounds: [-92, 92, -60, 43] },
  { ...SHARED, url: armPhoneUrl, position: [-0.9, 2.5, -3.5], heading: -90.0, bounds: [-92, 92, -82, 11] },
  { ...SHARED, url: repairPhoneUrl, position: [3.6, 2, -2.9], heading: -38.85, bounds: [-92, 92, -74, 8] },
  { ...SHARED, url: benchPhoneUrl, position: [-3.3, 1.5, -0.75], heading: -86.19, bounds: [-92, 92, -60, 30] },
];
const CLOSE_VIEWS: readonly StationPicture[] = [
  { ...SHARED, url: closeInspectionDocumentsUrl, position: [0, 2.5, 0.6], heading: 0.0, bounds: [-53, 53, -51, 13] },
];

export const DESKTOP_PICTURES: readonly StationPicture[] = [...DESKTOP_STATIONS, ...CLOSE_VIEWS];
export const PHONE_PICTURES: readonly StationPicture[] = [...PHONE_STATIONS, ...CLOSE_VIEWS];

/** The pictures for a frame. The lighting workbench (`bake=off`) gets none: it exports the live hall's materials and lamps, which a shown picture replaces. */
export function picturesFor(phone: boolean, development: boolean, search: string): readonly StationPicture[] {
  if (development && new URLSearchParams(search).get('bake') === 'off') return [];
  return phone ? PHONE_PICTURES : DESKTOP_PICTURES;
}
