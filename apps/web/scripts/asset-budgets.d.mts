export interface AssetBudgetMeasurement {
  greatAtriumColdVisit: {
    files: Set<string>;
    gzipBytes: number;
  };
  apartmentColdVisit: {
    files: Set<string>;
    gzipBytes: number;
  };
}

export function measureAssetBudgets(distDir: string): AssetBudgetMeasurement;
