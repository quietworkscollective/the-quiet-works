interface SealedRecordHashes {
  readonly title: string;
  readonly from?: string;
  readonly label: string;
  readonly body: readonly string[];
  readonly fields: Readonly<Record<string, string>>;
}

export const CODEX_ROOM_RECORD_SHA256: Readonly<Record<string, SealedRecordHashes>>;
export const CODEX_ROOM_PRINT_SHA256: Readonly<Record<string, string>>;
export function normalizeSealedLine(value: string): string;
