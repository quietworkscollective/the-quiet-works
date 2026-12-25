import type { SealedFile } from '@tqw/engine';
import { CODEX_ROOM_RECORDS, type RecordId } from '../contract.ts';
import { tokenForRecord } from '../sealed.ts';
import { sealChamber } from '../../../../../../packages/engine/src/sealed/seal.ts';

/** Authenticated test masters. Bodies and print strings are synthetic fixtures. */
export async function createCodexAuthenticatedFixtureBundle(): Promise<SealedFile> {
  const fieldForId: Partial<Record<RecordId, Record<string, string>>> = {
    'codex-room-index': { indexBoard: 'synthetic index fixture' },
    'codex-room-leaf-1974': { registerCover: 'synthetic cover fixture', insideCoverSchedule: 'synthetic schedule fixture', leaf1: 'synthetic leaf fixture' },
    'codex-room-leaf-1972': { leaf2: 'synthetic middle fixture' },
    'codex-room-leaf-1976': { leaf3: 'synthetic back fixture' },
    'codex-room-corrected-duplicate': { duplicate: 'synthetic duplicate fixture' },
    'codex-room-repaired-binding': { guardNote: 'synthetic guard fixture' },
  };
  const sources = CODEX_ROOM_RECORDS.map(({ id, kind }) => ({
    token: tokenForRecord(id as RecordId),
    item: { id, kind, title: `fixture ${id}`, body: ['synthetic test body'], ...(fieldForId[id as RecordId] ? { fields: fieldForId[id as RecordId] } : {}) },
  }));
  return (await sealChamber('codex-room', sources, { iterations: 1_000 })).file;
}
