/**
 * The chambers along the corridor: identity, URL, status and the words on their doors and
 * notice-board clippings. Narrative data only. How each door looks lives with its chamber in
 * apps/web (`chambers/<id>/door.ts`), because every chamber introduces its own door.
 *
 * Order is corridor order from the entrance. IDs are immutable (MASTER_BLUEPRINT §8): saved
 * state and deep links depend on them.
 */

export type ChamberId = 'certification-office' | 'apartment' | 'tomorrow-engine' | 'codex-room' | 'great-atrium' | 'exchange' | 'outline-room';

/** `open`: the door opens into a playable chamber. `sealed`: the door exists, locked, not yet built. */
export type ChamberStatus = 'open' | 'sealed';

export interface Clipping {
  /** Newspaper-style headline, uppercase, at most 48 characters. */
  headline: string;
  /** One sentence under the headline, at most 110 characters. */
  dek: string;
  /** Small print: an issuing department, with a notice number where the room has one. */
  dateline: string;
}

export interface ChamberEntry {
  id: ChamberId;
  /** URL path segment: `https://unheld.space/<slug>`. */
  slug: string;
  title: string;
  /** Lettering on the door plaque, uppercase. */
  plaque: string;
  /** Optional second line below the plaque title. */
  plaqueSubtitle?: string;
  /** The year the department was "installed" into the building; its door comes from that era. */
  era: string;
  status: ChamberStatus;
  side: 'left' | 'right';
  clipping: Clipping;
  /** Read by assistive tech on the door's DOM equivalent and in text mode. */
  doorDescription: string;
  /** How many papers (memos) and secrets the room holds, for the per-room counts (ADR 0003). */
  findings: { papers: number; secrets: number };
}

export const CHAMBERS: readonly ChamberEntry[] = [
  {
    id: 'certification-office',
    slug: 'certification-office',
    title: 'The Certification Office',
    plaque: 'CERTIFICATION OFFICE',
    era: '1971',
    status: 'open',
    side: 'right',
    clipping: {
      headline: 'OFFICE SEEKS EVIDENCE OF COMPETENCE',
      dek: 'Applicants report that the stamp works beautifully, though nobody has yet been approved.',
      dateline: 'Notice No. 001 · Department of Certification',
    },
    doorDescription:
      'A steel-framed door from 1971 with a wired-glass panel and a service hatch. Light leaks around its edges.',
    findings: { papers: 7, secrets: 5 },
  },
  {
    id: 'apartment',
    slug: 'apartment',
    title: 'The Apartment',
    plaque: 'FLAT 4',
    era: 'present day',
    status: 'open',
    side: 'left',
    clipping: {
      headline: 'RESIDENTIAL ROOM NOW OPEN',
      dek: 'A furnished apartment is available to inspect; the corridor remains a corridor.',
      dateline: 'Notice No. 000 · Residential Wing',
    },
    doorDescription: 'A painted panelled timber door with a brass number 4, an opaque upper pane and a plain doormat.',
    findings: { papers: 0, secrets: 0 },
  },
  {
    id: 'tomorrow-engine',
    slug: 'tomorrow-engine',
    title: 'The Tomorrow Engine',
    plaque: 'TOMORROW ENGINE · PLANT ROOM',
    era: '1928',
    status: 'open',
    side: 'left',
    clipping: {
      headline: 'ENGINE WILL FINISH EVERYTHING BY TOMORROW',
      dek: '',
      dateline: 'Notice No. 002 · Plant and Machinery',
    },
    doorDescription: 'A riveted green steel door with a valve wheel and the plate TOMORROW ENGINE · PLANT ROOM.',
    findings: { papers: 0, secrets: 0 },
  },
  {
    id: 'codex-room',
    slug: 'codex-room',
    title: 'The Codex Room',
    plaque: 'THE CODEX ROOM',
    plaqueSubtitle: 'Dispatch register and amendments',
    era: '1976',
    status: 'open',
    side: 'right',
    clipping: {
      headline: 'AMENDMENTS KEPT IN WORKING ORDER',
      dek: 'The Codex Room keeps the dispatch register and its amendments.',
      dateline: 'Certification Office',
    },
    doorDescription: 'A narrow timber door has a plain brass lever and a shallow panel rubbed smooth beside it. The plaque sits at reading height. A dark glazed strip shows the lectern lamp’s shade inside. Turning the lever withdraws the latch and opens the door inward. No seal or key is needed.',
    findings: { papers: 3, secrets: 0 },
  },
  {
    id: 'great-atrium',
    slug: 'great-atrium',
    title: 'The Great Atrium',
    plaque: 'THE GREAT ATRIUM',
    era: 'unfinished',
    status: 'open',
    side: 'right',
    clipping: {
      headline: 'MONUMENT REMAINS UNFINISHED, AS PLANNED',
      dek: 'The plan leaves the centre open.',
      dateline: 'Notice No. 003 · Office of Works',
    },
    doorDescription: 'Tall bronze-and-glass double doors with ring pulls; a slack chain rests on one leaf, clear of the other leaf’s swing.',
    findings: { papers: 0, secrets: 0 },
  },
  {
    id: 'exchange',
    slug: 'the-exchange',
    title: 'The Exchange',
    plaque: 'THE EXCHANGE',
    era: 'night shift',
    status: 'open',
    side: 'right',
    clipping: {
      headline: 'ANNEX ROOM NOW OPEN',
      dek: 'The Exchange is available from bay six.',
      dateline: 'Notice No. 004 · Annex Records',
    },
    doorDescription: 'A tall black lacquer door with cream enamel bands, a small engaged lamp, and a brass push plate.',
    findings: { papers: 0, secrets: 0 },
  },
  {
    id: 'outline-room',
    slug: 'outline-room',
    title: 'The Outline Room',
    plaque: 'THE OUTLINE ROOM',
    era: 'undated',
    status: 'open',
    side: 'left',
    clipping: {
      headline: 'THE OUTLINE ROOM',
      dek: '',
      dateline: '',
    },
    doorDescription: 'A repaired oxblood enamel door with ground-glass panes, a brass lever, and the plaque THE OUTLINE ROOM.',
    findings: { papers: 0, secrets: 0 },
  },
];

export function chamberById(id: ChamberId): ChamberEntry {
  const entry = CHAMBERS.find((c) => c.id === id);
  if (!entry) throw new Error(`Unknown chamber: ${id}`);
  return entry;
}

export function chamberBySlug(slug: string): ChamberEntry | undefined {
  return CHAMBERS.find((c) => c.slug === slug);
}

export function isChamberId(value: string): value is ChamberId {
  return CHAMBERS.some((c) => c.id === value);
}
