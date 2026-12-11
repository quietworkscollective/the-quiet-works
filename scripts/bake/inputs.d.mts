export interface BakeManifest {
  readonly sourceHash?: string;
  readonly runtimeModelHash?: string;
  readonly atlases: readonly { readonly encoding: string }[];
}

export interface BakeInputs {
  readonly hash: string;
  readonly files: readonly string[];
}

export function sourceInputs(root: string, space: string, privateRoot?: string): Promise<BakeInputs>;
export function assertSourceFresh(space: string, manifest: BakeManifest, actual: string): void;
