import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { CleverfitConfig } from "../config/types";
import { finiteNumber, recordValue } from "../sources/util";
import type { CatalogScore } from "../types";

export interface BudgetBenchmarkInput {
  modelId: string;
  score: number;
  speed: number | null;
  fetchedAt: string | null;
  source: string;
  scoreName: string;
  dimension: string;
  provenance: "manual";
  /** Raw reasoning-effort variant, when the benchmark row carries one. */
  variant?: string | null;
}

export interface BenchmarkLoadResult {
  scores: BudgetBenchmarkInput[];
  warnings: string[];
}

export function loadBenchmarkFiles(
  config: CleverfitConfig,
  configDir: string,
  generatedAt: string,
): BenchmarkLoadResult {
  const scores: BudgetBenchmarkInput[] = [];
  const warnings: string[] = [];
  for (const benchmark of config.benchmarks) {
    const path = isAbsolute(benchmark.path) ? benchmark.path : resolve(configDir, benchmark.path);
    if (!existsSync(path)) {
      warnings.push(`Benchmark file not found: ${path}`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      warnings.push(`Benchmark file ${path} is not valid JSON: ${(error as Error).message}`);
      continue;
    }
    const rows = Array.isArray(parsed) ? parsed : recordValue(parsed)?.scores;
    if (!Array.isArray(rows)) {
      warnings.push(`Benchmark file ${path} must contain an array or a "scores" array`);
      continue;
    }
    rows.forEach((row, index) => {
      const record = recordValue(row);
      if (!record) {
        warnings.push(`Benchmark file ${path}: row ${index + 1} is not a mapping`);
        return;
      }
      const modelId =
        typeof record.model_id === "string"
          ? record.model_id
          : typeof record.modelId === "string"
            ? record.modelId
            : null;
      const score = finiteNumber(record.score);
      if (!modelId || score === null) {
        warnings.push(
          `Benchmark file ${path}: row ${index + 1} needs model_id and a numeric score`,
        );
        return;
      }
      const speed = finiteNumber(record.speed) ?? finiteNumber(record.speed_tokens_per_second);
      scores.push({
        modelId,
        score,
        speed,
        fetchedAt:
          typeof record.fetched_at === "string"
            ? record.fetched_at
            : typeof record.fetchedAt === "string"
              ? record.fetchedAt
              : generatedAt,
        source: benchmark.source,
        scoreName: typeof record.score_name === "string" ? record.score_name : benchmark.scoreName,
        dimension: typeof record.dimension === "string" ? record.dimension : benchmark.dimension,
        provenance: "manual",
        variant: typeof record.variant === "string" ? record.variant : null,
      });
    });
  }
  return { scores, warnings };
}

export function benchmarkToCatalogScore(
  input: BudgetBenchmarkInput,
  modelId: string,
): CatalogScore {
  return {
    modelId,
    source: input.source,
    scoreName: input.scoreName,
    dimension: input.dimension,
    score: input.score,
    speedTokensPerSecond: input.speed,
    fetchedAt: input.fetchedAt ?? "",
    provenance: input.provenance,
    matchedBy: "benchmark-file",
    variant: input.variant ?? null,
  };
}
