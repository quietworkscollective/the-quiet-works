import { digestItem, openSealed, parseSealedFile } from '@tqw/engine';
import type { SealedFile, SealedItem } from '@tqw/engine';
import type { ItemId } from './contract.ts';
import sealedAnnexCodex from '../../../../../packages/engine/src/sealed/annex-codex.sealed.json';

const SEALED = parseSealedFile(sealedAnnexCodex);

export async function verifyInBundle(file: SealedFile, id: ItemId, token: string, signal: AbortSignal): Promise<SealedItem | null> {
  if (signal.aborted) return null;
  const entry = file.items[id];
  if (!entry) return null;
  const item = await openSealed(file, id, token);
  if (!item || signal.aborted || await digestItem(item) !== entry.digest) return null;
  return item;
}

export async function verify(id: ItemId, token: string, signal: AbortSignal): Promise<SealedItem | null> {
  return verifyInBundle(SEALED, id, token, signal);
}
