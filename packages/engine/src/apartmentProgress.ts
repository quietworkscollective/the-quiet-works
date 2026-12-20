export const APARTMENT_ID = 'apartment' as const;

export const APARTMENT_RECORDS = [
  { id: 'missed-call', kind: 'memo', title: 'Missed call', token: 'apartment-missed-call' },
  { id: 'unpaid-bill', kind: 'memo', title: 'Unpaid bill', token: 'apartment-unpaid-bill' },
  { id: 'bent-house-key-note', kind: 'memo', title: 'Key and latch', token: 'apartment-bent-house-key-note' },
  { id: 'under-saucer', kind: 'memo', title: 'Saucer note', token: 'apartment-under-saucer' },
  { id: 'apartment-service-card', kind: 'memo', title: 'Service card', token: 'apartment-service-card' },
  { id: 'apartment-shopping-list', kind: 'memo', title: 'Shopping list', token: 'apartment-shopping-list' },
  { id: 'bent-house-key', kind: 'specimen', title: 'Bent house key', token: 'apartment-bent-house-key' },
  { id: 'repair-patch', kind: 'specimen', title: 'Repair patch', token: 'apartment-repair-patch' },
  { id: 'saucer-inscription', kind: 'secret', title: 'Saucer inscription', token: 'apartment-saucer-inscription' },
  { id: 'apartment-tin-packing', kind: 'secret', title: 'Tin packing', token: 'apartment-tin-packing' },
  { id: 'phone-message', kind: 'line', title: 'Correspondence', token: 'apartment-phone-message' },
  { id: 'a-transmission-recorded', kind: 'payoff', title: 'Message passage recorded; content not recorded', token: 'apartment-a-transmission-recorded' },
] as const;

export type ApartmentRecordId = (typeof APARTMENT_RECORDS)[number]['id'];
export type ApartmentFindingKind = (typeof APARTMENT_RECORDS)[number]['kind'];
export type ApartmentCupPose = 'seated' | 'raised' | 'turned';

export interface ApartmentSnapshotV1 {
  readonly version: 1;
  readonly flapOpen: boolean;
  readonly tested: boolean;
  readonly wheelAngle: number;
  readonly shutterOpen: boolean;
  readonly repairCoverOpen: boolean;
  readonly phoneUp: boolean;
  readonly cupPose: ApartmentCupPose;
  readonly listOpen: boolean;
  readonly cushionUp: boolean;
  readonly billOpen: boolean;
  readonly servicePapersOpen: boolean;
  readonly saucerNoteOpen: boolean;
  readonly tablePlateRaised: boolean;
  readonly serviceTagTurned: boolean;
  readonly found: readonly ApartmentRecordId[];
}

const BY_ID = new Map<string, (typeof APARTMENT_RECORDS)[number]>(APARTMENT_RECORDS.map((record) => [record.id, record]));

export function isApartmentRecordId(value: unknown): value is ApartmentRecordId {
  return typeof value === 'string' && BY_ID.has(value);
}

export function apartmentRecord(value: string): (typeof APARTMENT_RECORDS)[number] | null {
  return BY_ID.get(value) ?? null;
}

export function initialApartmentSnapshot(): ApartmentSnapshotV1 {
  return {
    version: 1,
    flapOpen: false,
    tested: false,
    wheelAngle: 0,
    shutterOpen: false,
    repairCoverOpen: false,
    phoneUp: false,
    cupPose: 'seated',
    listOpen: false,
    cushionUp: false,
    billOpen: false,
    servicePapersOpen: false,
    saucerNoteOpen: false,
    tablePlateRaised: false,
    serviceTagTurned: false,
    found: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function orderedIds(values: Iterable<unknown>): ApartmentRecordId[] {
  const retained = new Set<ApartmentRecordId>();
  for (const value of values) if (isApartmentRecordId(value)) retained.add(value);
  return APARTMENT_RECORDS.filter(({ id }) => retained.has(id)).map(({ id }) => id);
}

/** Normalizes both save representations without deriving a physical pose from found records. */
export function normalizeApartmentSnapshot(value: unknown, externalFindings: readonly unknown[] = []): ApartmentSnapshotV1 {
  const raw = isRecord(value) ? value : {};
  const found = orderedIds([...(Array.isArray(raw['found']) ? raw['found'] : []), ...externalFindings]);
  const tested = raw['tested'] === true || found.includes('a-transmission-recorded');
  const normalizedFound = tested && !found.includes('a-transmission-recorded')
    ? orderedIds([...found, 'a-transmission-recorded'])
    : found;
  const initial = initialApartmentSnapshot();
  const poseKeys = [
    'flapOpen', 'tested', 'wheelAngle', 'shutterOpen', 'repairCoverOpen', 'phoneUp', 'cupPose',
    'listOpen', 'cushionUp', 'billOpen', 'servicePapersOpen', 'saucerNoteOpen', 'tablePlateRaised', 'serviceTagTurned',
  ] as const;
  const validPose = raw['version'] === 1
    && poseKeys.every((key) => Object.hasOwn(raw, key))
    && poseKeys.filter((key) => key !== 'wheelAngle' && key !== 'cupPose').every((key) => typeof raw[key] === 'boolean')
    && (raw['cupPose'] === 'seated' || raw['cupPose'] === 'raised' || raw['cupPose'] === 'turned')
    && typeof raw['wheelAngle'] === 'number' && Number.isInteger(raw['wheelAngle'])
    && raw['wheelAngle'] >= 0 && raw['wheelAngle'] <= 345 && raw['wheelAngle'] % 15 === 0;

  if (!validPose) return { ...initial, tested, found: normalizedFound };

  const flapOpen = raw['flapOpen'] as boolean;
  const cupPose = raw['cupPose'] as ApartmentCupPose;
  return {
    version: 1,
    flapOpen,
    tested,
    wheelAngle: raw['wheelAngle'] as number,
    shutterOpen: flapOpen && raw['shutterOpen'] === true,
    repairCoverOpen: flapOpen && raw['repairCoverOpen'] === true,
    phoneUp: raw['phoneUp'] as boolean,
    cupPose,
    listOpen: raw['listOpen'] as boolean,
    cushionUp: raw['cushionUp'] as boolean,
    billOpen: raw['billOpen'] as boolean,
    servicePapersOpen: flapOpen && raw['servicePapersOpen'] === true,
    saucerNoteOpen: cupPose !== 'seated',
    tablePlateRaised: raw['tablePlateRaised'] as boolean,
    serviceTagTurned: flapOpen && raw['serviceTagTurned'] === true,
    found: normalizedFound,
  };
}
