import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';
import type { ChamberId } from '@tqw/engine';

// Evaluate the same approval switch as the build, without importing room implementations.
const { module: registry } = await runnerImport<{
  CHAMBER_MODULES: Record<ChamberId, unknown>;
  isChamberOpenInBuild: (id: ChamberId, development: boolean) => boolean;
}>('./src/chambers/registry.ts', { configFile: false, root: fileURLToPath(new URL('.', import.meta.url)) });
const rooms = [
  ['exchange', '**/exchange.spec.ts'],
  ['apartment', '**/apartment.spec.ts'],
  ['apartment', '**/apartment-access.spec.ts'],
  ['apartment', '**/apartment-archive.spec.ts'],
  ['apartment', '**/apartment-frames.spec.ts'],
  ['apartment', '**/apartment-release.spec.ts'],
  ['apartment', '**/apartment-frames-authored.spec.ts'],
  ['apartment', '**/apartment-budget-authored.spec.ts'],
  ['codex-room', '**/codex-room.spec.ts'],
  ['codex-room', '**/codex-room-access.spec.ts'],
  ['codex-room', '**/codex-room-archive.spec.ts'],
  ['codex-room', '**/codex-room-frames.spec.ts'],
  ['codex-room', '**/codex-room-release.spec.ts'],
  ['outline-room', '**/outline-room.spec.ts'],
  ['great-atrium', '**/great-atrium.spec.ts'],
  ['great-atrium', '**/great-atrium-access.spec.ts'],
  ['great-atrium', '**/great-atrium-archive.spec.ts'],
  ['great-atrium', '**/great-atrium-frames.spec.ts'],
  ['great-atrium', '**/great-atrium-release.spec.ts'],
] as const;
const productionRoomIds = Object.keys(registry.CHAMBER_MODULES) as ChamberId[];
export const productionOpenRoomIds = productionRoomIds
  .filter((id) => registry.isChamberOpenInBuild(id, false));
export const productionOpenRoomCount = productionOpenRoomIds.length;
export const productionSealedRoomCount = productionRoomIds.length - productionOpenRoomCount;
export const releasedRoomSpecs = rooms.filter(([id]) => registry.isChamberOpenInBuild(id, false)).map(([, spec]) => spec);
export const sealedRoomSpecs = rooms.filter(([id]) => !registry.isChamberOpenInBuild(id, false)).map(([, spec]) => spec);
