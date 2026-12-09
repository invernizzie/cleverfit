import type {
  Capabilities,
  Modalities,
  RawSnapshot,
  SourceWarning,
  SourceWarningKind,
  TimeMultiplier,
} from "../types";
import { contentHash, nowIso } from "../util/text";
import type { FetchContext } from "./types";

export function makeSnapshot(
  ctx: FetchContext,
  sourceId: string,
  url: string,
  body: unknown,
  rawText: string,
  contentType = "application/json",
): RawSnapshot {
  return {
    schemaVersion: 1,
    sourceId,
    url,
    fetchedAt: nowIso(ctx.clock),
    contentHash: contentHash(rawText),
    contentType,
    body,
    rawText,
  };
}

export class WarningCollector {
  private readonly sourceId: string;
  private readonly warnings: SourceWarning[] = [];
  private readonly limit: number;
  private suppressed = 0;

  constructor(sourceId: string, limit = 40) {
    this.sourceId = sourceId;
    this.limit = limit;
  }

  add(kind: SourceWarningKind, detail: string, recordIndex?: number): void {
    if (this.warnings.length >= this.limit) {
      this.suppressed += 1;
      return;
    }
    this.warnings.push(
      recordIndex === undefined
        ? { sourceId: this.sourceId, kind, detail }
        : { sourceId: this.sourceId, kind, detail, recordIndex },
    );
  }

  finish(): SourceWarning[] {
    if (this.suppressed > 0) {
      this.warnings.push({
        sourceId: this.sourceId,
        kind: "other",
        detail: `${this.suppressed} additional warnings were suppressed`,
      });
      this.suppressed = 0;
    }
    return [...this.warnings];
  }
}

export function parseModalities(value: unknown): Modalities | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const input = Array.isArray(record.input)
    ? record.input.filter((item): item is string => typeof item === "string")
    : [];
  const output = Array.isArray(record.output)
    ? record.output.filter((item): item is string => typeof item === "string")
    : [];
  if (input.length === 0 && output.length === 0) return null;
  return { input, output };
}

export function parseCapabilities(value: unknown): Capabilities | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const tools = record.tools;
  const result: Capabilities = {};
  if (typeof tools === "boolean") result.tools = tools;
  else if (typeof tools === "object" && tools !== null) {
    const supported = (tools as Record<string, unknown>).supported;
    if (typeof supported === "boolean") result.tools = supported;
  }
  if (typeof record.reasoning === "boolean") result.reasoning = record.reasoning;
  else if (typeof record.reasoning === "object" && record.reasoning !== null) {
    const supported = (record.reasoning as Record<string, unknown>).supported;
    if (typeof supported === "boolean") result.reasoning = supported;
  }
  if (typeof record.structured_output === "boolean")
    result.structuredOutput = record.structured_output;
  if (typeof record.attachment === "boolean") result.attachments = record.attachment;
  if (typeof record.streaming === "boolean") result.streaming = record.streaming;
  return Object.keys(result).length > 0 ? result : null;
}

function conditionPart(value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  const days = record.utc_days;
  if (typeof days === "object" && days !== null) {
    const inDays = (days as Record<string, unknown>).in;
    if (Array.isArray(inDays)) {
      parts.push(inDays.filter((day): day is string => typeof day === "string").join(","));
    }
  }
  const hours = record.utc_hours;
  if (typeof hours === "object" && hours !== null) {
    const h = hours as Record<string, unknown>;
    const gte = typeof h.gte === "string" ? h.gte : null;
    const lt = typeof h.lt === "string" ? h.lt : null;
    if (gte || lt) parts.push(`${gte ?? "00:00"}-${lt ?? "24:00"} UTC`);
  }
  const context = record.context;
  if (typeof context === "object" && context !== null) {
    const gt = (context as Record<string, unknown>).gt;
    if (typeof gt === "number") parts.push(`context > ${gt} tokens`);
  }
  return parts;
}

export function describeWhen(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "conditional";
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  parts.push(...conditionPart(record));
  if (Array.isArray(record.any)) {
    for (const item of record.any) {
      const sub = conditionPart(item);
      if (sub.length > 0) parts.push(sub.join(" "));
      if (
        typeof item === "object" &&
        item !== null &&
        Array.isArray((item as Record<string, unknown>).all)
      ) {
        for (const inner of (item as Record<string, unknown>).all as unknown[]) {
          parts.push(...conditionPart(inner));
        }
      }
    }
  }
  if (Array.isArray(record.all)) {
    for (const item of record.all) parts.push(...conditionPart(item));
  }
  return parts.length > 0 ? parts.join(", ") : "conditional";
}

export function parseMultipliers(value: unknown): TimeMultiplier[] {
  if (!Array.isArray(value)) return [];
  const result: TimeMultiplier[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const factor = typeof record.factor === "number" ? record.factor : null;
    if (factor === null || !Number.isFinite(factor) || factor <= 0) continue;
    result.push({ when: describeWhen(record.when), factor });
  }
  return result;
}

const CACHE_WRITE_PREFERENCE = ["5m", "30m", "1h", "12h"];

export function cacheWritePrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of CACHE_WRITE_PREFERENCE) {
    const candidate = record[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
  }
  for (const candidate of Object.values(record)) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
  }
  return null;
}

export function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function recordValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
