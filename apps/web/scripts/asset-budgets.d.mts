export interface AssetBudgetMeasurement {
  greatAtriumColdVisit: {
    files: Set<string>;
    gzipBytes: number;
  };
  apartmentColdVisit: {
    files: Set<string>;
    gzipBytes: number;
  };
  codexRoomColdVisit: {
    files: Set<string>;
    gzipBytes: number;
  };
}

export const CODEX_ROOM_COLD_TARGET_BYTES: 2800000;
export function measureAssetBudgets(distDir: string): AssetBudgetMeasurement;
