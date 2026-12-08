import type { CleverfitConfig } from "../config/types";
import type { Logger } from "../core/logging";
import type { NormalizedSourceData, RawSnapshot, SourceWarning } from "../types";

export interface FetchContext {
  url: string;
  timeoutMs: number;
  retries: number;
  userAgent: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  apiKey?: string;
  logger?: Logger;
  clock?: () => Date;
}

export interface NormalizeContext {
  sourceId: string;
  sourceKind: string;
  fetchedAt: string;
  config: CleverfitConfig;
  secrets: Record<string, string>;
  logger?: Logger;
}

export interface SourceAdapter {
  readonly kind: string;
  /** Provider id that this dedicated adapter owns, when it owns one. */
  readonly provider?: string;
  /** True when this adapter is authoritative for fundable offers for its provider. */
  readonly dedicated: boolean;
  fetch(ctx: FetchContext): Promise<RawSnapshot>;
  normalize(snapshot: RawSnapshot, ctx: NormalizeContext): Promise<NormalizedSourceData>;
}

export function emptyNormalized(): NormalizedSourceData {
  return { models: [], offers: [], scores: [], warnings: [] };
}

export function warning(
  sourceId: string,
  kind: SourceWarning["kind"],
  detail: string,
  recordIndex?: number,
): SourceWarning {
  return recordIndex === undefined
    ? { sourceId, kind, detail }
    : { sourceId, kind, detail, recordIndex };
}
