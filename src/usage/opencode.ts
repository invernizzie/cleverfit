import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ConfigError, errorMessage, RuntimeError } from "../core/errors";
import type { MonthlyTokens, WorkloadShares } from "../types";
import { isSafeId, nowIso } from "../util/text";

export interface UsageImportOptions {
  dbPath: string;
  dataDir: string;
  profileId: string;
  days?: number;
  clock?: () => Date;
}

export interface UsageImportResult {
  profilePath: string;
  profileId: string;
  sessions: number;
  windowFrom: string;
  windowTo: string;
  monthly: MonthlyTokens;
  shares: WorkloadShares;
}

interface Row {
  model: string | null;
  tokens_input: number | null;
  tokens_output: number | null;
  tokens_cache_read: number | null;
  tokens_cache_write: number | null;
  time_created: number | null;
}

interface ModelAggregate {
  modelId: string;
  provider: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface MonthAggregate {
  month: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

function parseModel(value: string | null): { modelId: string; provider: string | null } | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as { id?: unknown; providerID?: unknown };
    const id = typeof parsed.id === "string" ? parsed.id : null;
    const provider = typeof parsed.providerID === "string" ? parsed.providerID : null;
    if (id) return { modelId: id, provider };
    return null;
  } catch {
    return { modelId: trimmed, provider: null };
  }
}

function monthOf(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 7);
}

/**
 * Convert token totals into shares that sum exactly to one at 1e-6 precision.
 * Uses the largest-remainder method after scaling to integer millionths.
 */
export function normalizeShares(values: number[]): WorkloadShares {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  }
  const scale = 1_000_000;
  const scaled = values.map((value) => Math.floor((value / total) * scale));
  const fractions = values.map((value, index) => ({
    index,
    fraction: (value / total) * scale - (scaled[index] ?? 0),
  }));
  let remainder = scale - scaled.reduce((sum, value) => sum + value, 0);
  fractions.sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  let cursor = 0;
  while (remainder > 0) {
    const target = fractions[cursor % fractions.length];
    if (target) scaled[target.index] = (scaled[target.index] ?? 0) + 1;
    remainder -= 1;
    cursor += 1;
  }
  return {
    input: (scaled[0] ?? 0) / scale,
    output: (scaled[1] ?? 0) / scale,
    cacheRead: (scaled[2] ?? 0) / scale,
    cacheWrite: (scaled[3] ?? 0) / scale,
  };
}

/** Read only aggregate session token columns. Message and part tables are never queried. */
export function importOpenCodeUsage(options: UsageImportOptions): UsageImportResult {
  if (!isSafeId(options.profileId)) {
    throw new ConfigError(
      `Unsafe profile id "${options.profileId}"; profile ids must match ^[A-Za-z0-9][A-Za-z0-9._-]*$`,
    );
  }
  if (!existsSync(options.dbPath)) {
    throw new RuntimeError(
      `OpenCode database not found at ${options.dbPath}; pass --db <path> or run from a machine with OpenCode installed.`,
    );
  }
  const days = options.days ?? 30;
  const clock = options.clock ?? (() => new Date());
  const now = clock();
  const from = now.getTime() - days * 86_400_000;
  let db: Database;
  try {
    db = new Database(options.dbPath, { readonly: true });
  } catch (error) {
    throw new RuntimeError(`Could not open OpenCode database read-only: ${errorMessage(error)}`);
  }
  let rows: Row[];
  try {
    rows = db
      .query(
        "SELECT model, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, time_created FROM session WHERE time_created >= ?",
      )
      .all(from) as Row[];
  } catch (error) {
    db.close();
    throw new RuntimeError(
      `Could not read aggregate session tokens from the OpenCode database: ${errorMessage(error)}. The supported schema stores session token totals in the session table.`,
    );
  }
  db.close();

  const models = new Map<string, ModelAggregate>();
  const months = new Map<string, MonthAggregate>();
  let sessions = 0;
  for (const row of rows) {
    if (!row.model || !row.time_created) continue;
    const parsed = parseModel(row.model);
    if (!parsed) continue;
    const input = row.tokens_input ?? 0;
    const output = row.tokens_output ?? 0;
    const cacheRead = row.tokens_cache_read ?? 0;
    const cacheWrite = row.tokens_cache_write ?? 0;
    if (input + output + cacheRead + cacheWrite <= 0) continue;
    sessions += 1;
    const key = `${parsed.provider ?? "unknown"}/${parsed.modelId}`;
    const model = models.get(key) ?? {
      modelId: parsed.modelId,
      provider: parsed.provider,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    model.inputTokens += input;
    model.outputTokens += output;
    model.cacheReadTokens += cacheRead;
    model.cacheWriteTokens += cacheWrite;
    models.set(key, model);

    const monthKey = monthOf(row.time_created);
    const month = months.get(monthKey) ?? {
      month: monthKey,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    month.inputTokens += input;
    month.outputTokens += output;
    month.cacheReadTokens += cacheRead;
    month.cacheWriteTokens += cacheWrite;
    months.set(monthKey, month);
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  for (const model of models.values()) {
    inputTokens += model.inputTokens;
    outputTokens += model.outputTokens;
    cacheReadTokens += model.cacheReadTokens;
    cacheWriteTokens += model.cacheWriteTokens;
  }
  const total = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  if (sessions === 0 || total <= 0) {
    throw new RuntimeError(
      `No OpenCode usage found in the ${days}-day window ending ${now.toISOString()}. Nothing was written.`,
    );
  }
  const shares = normalizeShares([inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens]);
  const monthly: MonthlyTokens = {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  };
  const windowFrom = new Date(from).toISOString();
  const windowTo = now.toISOString();
  const profile = {
    schemaVersion: 1,
    id: options.profileId,
    shares,
    contextP95: null,
    timeMix: null,
    monthly,
    provenance: "local-usage",
    assumptions: [
      `Derived from ${sessions} OpenCode sessions between ${windowFrom} and ${windowTo} (rolling ${days}-day window).`,
      "Only aggregate session token columns were read; prompts, responses, messages, parts, and tool output were never queried or copied.",
      "Reasoning tokens are recorded separately by OpenCode and are not added to output tokens to avoid double counting.",
      "Per-model and per-month aggregates are included in this profile but the report uses the aggregate mix and monthly volume.",
    ],
    source: { kind: "opencode", database: "local OpenCode session aggregates", readOnly: true },
    models: [...models.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, model]) => ({
        key,
        modelId: model.modelId,
        provider: model.provider,
        inputTokens: model.inputTokens,
        outputTokens: model.outputTokens,
        cacheReadTokens: model.cacheReadTokens,
        cacheWriteTokens: model.cacheWriteTokens,
      })),
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    generatedAt: nowIso(clock),
  };
  const dir = resolve(options.dataDir, "profiles");
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `${options.profileId}.json`);
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
  return {
    profilePath: path,
    profileId: options.profileId,
    sessions,
    windowFrom,
    windowTo,
    monthly,
    shares,
  };
}
