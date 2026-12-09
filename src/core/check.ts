import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { LoadedConfig } from "../config/types";
import { validateSourceKinds } from "../sources/registry";
import type { Catalog } from "../types";
import { daysBetween, formatPercent, terminalField } from "../util/text";
import { readCatalog } from "./report";

export interface CheckSourceView {
  sourceId: string;
  status: string;
  lastSuccessAt: string | null;
  ageDays: number | null;
  stale: boolean;
  error: string | null;
  snapshot: string | null;
}

export interface CheckResult {
  ok: boolean;
  exitCode: 0 | 1 | 2;
  strict: boolean;
  configFile: string | null;
  dataDir: string;
  catalogPresent: boolean;
  catalogGeneratedAt: string | null;
  sources: CheckSourceView[];
  coverage: {
    models: number;
    offers: number;
    fundableOffers: number;
    scores: number;
    unmatchedModels: number;
    unresolvedFundableModels: number;
    unscoredFundableModels: number;
    missingCachePrices: number;
    invalidOffers: number;
  };
  warnings: string[];
  failures: string[];
}

function snapshotDirectories(dataDir: string): string[] {
  const dir = resolve(dataDir, "snapshots");
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export function checkSetup(loaded: LoadedConfig, strict: boolean, now = new Date()): CheckResult {
  validateSourceKinds(loaded.config);
  const warnings: string[] = [...loaded.warnings];
  const failures: string[] = [];
  let catalog: Catalog | null = null;
  try {
    catalog = readCatalog(loaded.paths.dataDir);
  } catch {
    catalog = null;
  }
  const sources: CheckSourceView[] = [];
  if (!catalog) {
    const dirs = snapshotDirectories(loaded.paths.dataDir);
    failures.push(
      dirs.length > 0
        ? `No usable catalog.json under ${loaded.paths.dataDir} although snapshots exist for: ${dirs.join(", ")}. Run \`cleverfit refresh --offline\`.`
        : `No catalog or snapshots under ${loaded.paths.dataDir}. Run \`cleverfit refresh\` first.`,
    );
    return {
      ok: false,
      exitCode: 1,
      strict,
      configFile: loaded.paths.configFile,
      dataDir: loaded.paths.dataDir,
      catalogPresent: false,
      catalogGeneratedAt: null,
      sources: [],
      coverage: {
        models: 0,
        offers: 0,
        fundableOffers: 0,
        scores: 0,
        unmatchedModels: 0,
        unresolvedFundableModels: 0,
        unscoredFundableModels: 0,
        missingCachePrices: 0,
        invalidOffers: 0,
      },
      warnings,
      failures,
    };
  }

  const fundableOffers = catalog.offers.filter((offer) => offer.fundable);
  const fundableModelIds = new Set(fundableOffers.map((offer) => offer.modelId));
  const scoredModelIds = new Set(
    catalog.scores
      .filter((score) => score.scoreName === loaded.config.catalog.scoreName)
      .map((score) => score.modelId),
  );
  const unscoredFundableModels = [...fundableModelIds].filter((id) => !scoredModelIds.has(id));
  const unresolvedFundable = catalog.unresolved.filter(
    (model) => model.fundablePath === true && model.candidates.length > 0,
  );
  const missingCachePrices = fundableOffers.filter(
    (offer) =>
      offer.price.cacheRead === null ||
      offer.price.cacheRead === undefined ||
      offer.price.cacheWrite === null ||
      offer.price.cacheWrite === undefined,
  );

  for (const source of catalog.sources) {
    const age = source.lastSuccessAt === null ? null : daysBetween(source.lastSuccessAt, now);
    const isManual = source.sourceId === "manual";
    const stale =
      source.status === "stale" ||
      source.status === "skipped" ||
      source.status === "failed" ||
      (!isManual && age !== null && age > loaded.config.coverage.snapshotFreshnessDays);
    sources.push({
      sourceId: source.sourceId,
      status: source.status,
      lastSuccessAt: source.lastSuccessAt,
      ageDays: age === null ? null : Math.max(0, Math.round(age * 10) / 10),
      stale,
      error: source.error,
      snapshot: source.snapshot,
    });
    if (source.status === "stale" || source.status === "skipped") {
      warnings.push(
        `Source "${source.sourceId}" is ${source.status}${source.error ? `: ${source.error}` : ""}; last success ${source.lastSuccessAt ?? "never"}.`,
      );
    }
    if (source.status === "failed") {
      warnings.push(
        `Source "${source.sourceId}" failed${source.error ? `: ${source.error}` : ""}.`,
      );
    }
    if (!isManual && age !== null && age > loaded.config.coverage.snapshotFreshnessDays) {
      warnings.push(
        `Source "${source.sourceId}" snapshot is ${age.toFixed(1)} days old (freshness window ${loaded.config.coverage.snapshotFreshnessDays} days).`,
      );
    }
    if (strict && stale) {
      failures.push(
        `Strict: source "${source.sourceId}" is ${source.status} or older than the freshness window.`,
      );
    }
  }
  if (unscoredFundableModels.length > 0) {
    warnings.push(
      `${unscoredFundableModels.length} fundable model(s) have no ${loaded.config.catalog.scoreName} score; they are recorded as unscored coverage.`,
    );
  }
  if (catalog.unresolved.length > 0) {
    warnings.push(
      `${catalog.unresolved.length} model record(s) are unresolved and stay out of recommendations; ${unresolvedFundable.length} are actionable fundable-provider candidate matches that strict mode treats as failures.`,
    );
  }
  if (strict && unresolvedFundable.length > 0) {
    failures.push(
      `Strict: ${unresolvedFundable.length} unresolved model record(s) belong to fundable providers. Add an exact alias or canonical id.`,
    );
  }
  if (missingCachePrices.length > 0) {
    warnings.push(
      `${missingCachePrices.length} fundable offer(s) have a missing cache price; pricing uses the configured fallback and flags the estimate.`,
    );
  }
  for (const warning of catalog.warnings) {
    warnings.push(`Source ${warning.sourceId}: ${warning.detail}`);
  }
  const ok = failures.length === 0;
  return {
    ok,
    exitCode: ok ? 0 : 1,
    strict,
    configFile: loaded.paths.configFile,
    dataDir: loaded.paths.dataDir,
    catalogPresent: true,
    catalogGeneratedAt: catalog.generatedAt,
    sources,
    coverage: {
      models: catalog.models.length,
      offers: catalog.offers.length,
      fundableOffers: fundableOffers.length,
      scores: catalog.scores.length,
      unmatchedModels: catalog.unresolved.length,
      unresolvedFundableModels: unresolvedFundable.length,
      unscoredFundableModels: unscoredFundableModels.length,
      missingCachePrices: missingCachePrices.length,
      invalidOffers: catalog.excludedOffers.length,
    },
    warnings,
    failures,
  };
}

export function renderCheckHuman(result: CheckResult): string {
  const lines: string[] = [];
  lines.push(`cleverfit check${result.strict ? " --strict" : ""}`);
  lines.push(
    `Config: ${terminalField(result.configFile ?? "(built-in defaults; no config file)")}`,
  );
  lines.push(`Data:   ${terminalField(result.dataDir)}`);
  if (!result.catalogPresent) {
    lines.push("Catalog: missing or unusable");
  } else {
    lines.push(`Catalog: ${result.catalogGeneratedAt}`);
  }
  lines.push("");
  if (result.sources.length > 0) {
    lines.push("| Source | Status | Last success | Age (days) | Snapshot | Error |");
    lines.push("|---|---|---|---:|---|---|");
    for (const source of result.sources) {
      lines.push(
        `| ${terminalField(source.sourceId)} | ${terminalField(source.status)}${source.stale ? " (stale)" : ""} | ${terminalField(source.lastSuccessAt ?? "never")} | ${source.ageDays ?? "n/a"} | ${terminalField(source.snapshot ?? "—")} | ${terminalField(source.error ?? "—")} |`,
      );
    }
    lines.push("");
  }
  lines.push(
    `Coverage: ${result.coverage.models} models, ${result.coverage.offers} offers (${result.coverage.fundableOffers} fundable), ${result.coverage.scores} scores, ${result.coverage.unmatchedModels} unmatched, ${result.coverage.unresolvedFundableModels} unresolved fundable, ${result.coverage.unscoredFundableModels} unscored fundable, ${result.coverage.missingCachePrices} estimated cache prices, ${result.coverage.invalidOffers} invalid offers excluded.`,
  );
  lines.push(
    `Estimated cache-price share of fundable offers: ${formatPercent(
      result.coverage.fundableOffers === 0
        ? 0
        : result.coverage.missingCachePrices / result.coverage.fundableOffers,
    )}`,
  );
  lines.push("");
  if (result.warnings.length > 0) {
    lines.push("Warnings:");
    for (const warning of result.warnings) lines.push(`- ${terminalField(warning)}`);
    lines.push("");
  }
  if (result.failures.length > 0) {
    lines.push("Failures:");
    for (const failure of result.failures) lines.push(`- ${terminalField(failure)}`);
    lines.push("");
  }
  lines.push(result.ok ? "Status: ok" : "Status: failed");
  return `${lines.join("\n")}\n`;
}
