import type { AnnexCodexRuntime } from './contract.ts';
import Chamber from './Chamber.tsx';
import { restore, snapshot, step, view } from './model.ts';
import { verify } from './sealed.ts';

export const abi = 1 as const;
export { restore, snapshot, step, verify, view };
export default Chamber;

export type RuntimeContract = AnnexCodexRuntime;
