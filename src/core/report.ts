import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { evaluateCategories } from "../categories/engine";
import type { CleverfitConfig, LoadedConfig } from "../config/types";
import { resolveProfile } from "../pricing/profile";
import {
  BUBBLE_PLOT_FILENAME,
  buildBubblePlotData,
  renderBubblePlotSvg,
} from "../report/bubble-plot";
import { buildCoverage } from "../report/coverage";
import { diffReports } from "../report/diff";
import { renderDiffMarkdown, renderMarkdown } from "../report/markdown";
import { validateSourceKinds } from "../sources/registry";
import type {
  Catalog,
  CategoryThresholds,
  Recommendations,
  ReportDiff,
  SourceStatus,
  WorkloadProfile,
} from "../types";
import { modelVariantKey, nowIso } from "../util/text";
import { VERSION } from "../version";
import { ConfigError, RuntimeError } from "./errors";

export interface ReportOptions {
  loaded: LoadedConfig;
  profileId?: string | null;
  outputDir?: string | null;
  noDiff?: boolean;
  clock?: () => Date;
  envDefaultProfile?: string;
}

export interface ReportResult {
  recommendations: Recommendations;
  reportDir: string;
  reportPath: string;
  bubblePlotPath: string;
  recommendationsPath: string | null;
  diffPath: string | null;
  profile: WorkloadProfile;
  diff: ReportDiff;
}

export function readCatalog(dataDir: string): Catalog {
  const path = resolve(dataDir, "catalog.json");
  if (!existsSync(path)) {
    throw new RuntimeError(
      `No catalog found at ${path}; run \`cleverfit refresh\` first. \`report\` works offline from stored snapshots.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new RuntimeError(`Catalog ${path} is not valid JSON: ${(error as Error).message}`);
  }
  const catalog = parsed as Catalog;
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.models)) {
    throw new RuntimeError(`Catalog ${path} has an unsupported schema version`);
  }
  // Additive fields introduced after the first schemaVersion 1 catalogs.
  catalog.excludedOffers ??= [];
  catalog.warnings ??= [];
  catalog.unmatchedBenchmarks ??= [];
  catalog.scores ??= [];
  catalog.counts ??= {
    models: catalog.models.length,
    offers: catalog.offers?.length ?? 0,
    fundableOffers: 0,
    referenceOnlyOffers: 0,
    excludedOffers: 0,
    scores: 0,
    unresolved: 0,
    unscoredModels: 0,
  };
  catalog.counts.excludedOffers ??= catalog.excludedOffers.length;
  return catalog;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function within(parent: string, child: string): boolean {
  const root = resolve(parent);
  const target = resolve(child);
  return target === root || target.startsWith(`${root}${sep}`);
}

function previousReport(dataDir: string, allowedRoots: string[]): Recommendations | null {
  const latest = readJson(resolve(dataDir, "latest.json"));
  if (typeof latest !== "object" || latest === null) return null;
  const reportDir = (latest as { reportDir?: unknown }).reportDir;
  if (typeof reportDir !== "string") return null;
  const dir = isAbsolute(reportDir) ? reportDir : resolve(dataDir, reportDir);
  if (!allowedRoots.some((root) => within(root, dir))) return null;
  const recommendations = readJson(resolve(dir, "recommendations.json"));
  if (typeof recommendations !== "object" || recommendations === null) return null;
  const record = recommendations as Recommendations;
  if (record.schemaVersion !== 1 || !Array.isArray(record.categories)) return null;
  return record;
}

function thresholdMap(
  categories: Array<{ id: string; thresholds: CategoryThresholds }>,
): Record<string, CategoryThresholds> {
  const map: Record<string, CategoryThresholds> = {};
  for (const category of categories) map[category.id] = category.thresholds;
  return map;
}

function timestampDirectory(outputDir: string, generatedAt: string): string {
  const stamp = generatedAt.replace(/[:.]/g, "-");
  let candidate = resolve(outputDir, stamp);
  let counter = 2;
  while (existsSync(candidate)) {
    candidate = resolve(outputDir, `${stamp}-${counter}`);
    counter += 1;
  }
  return candidate;
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(resolve(path, ".."), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, path);
}

export async function generateReport(options: ReportOptions): Promise<ReportResult> {
  const { loaded } = options;
  const config = loaded.config;
  validateSourceKinds(config);
  const clock = options.clock ?? (() => new Date());
  const generatedAt = nowIso(clock);
  const catalog = readCatalog(loaded.paths.dataDir);
  const profile = resolveProfile(
    config,
    loaded.paths.dataDir,
    options.profileId,
    options.envDefaultProfile,
  );
  const evaluation = evaluateCategories(config, catalog, profile);
  const coverage = buildCoverage(config, catalog, evaluation, profile);
  const outputDir = options.outputDir ?? loaded.paths.outputDir;
  const previous = options.noDiff
    ? null
    : previousReport(loaded.paths.dataDir, [
        loaded.paths.dataDir,
        loaded.paths.outputDir,
        outputDir,
      ]);
  const currentSources: SourceStatus[] = catalog.sources;
  const diff: ReportDiff = options.noDiff
    ? {
        available: false,
        reason: "diff disabled with --no-diff",
        additions: [],
        removals: [],
        rankingMoves: [],
        priceChanges: [],
        scoreChanges: [],
        allowanceChanges: [],
        thresholdChanges: [],
        frontierChange: null,
        sourceChanges: [],
      }
    : diffReports(
        {
          categories: evaluation.categories,
          frontier: evaluation.frontier,
          thresholds: thresholdMap(evaluation.categories),
          sources: currentSources,
        },
        previous,
        config.coverage.priceChangeThresholdPercent,
      );

  const recommendations: Recommendations = {
    schemaVersion: 1,
    cleverfitVersion: VERSION,
    generatedAt,
    profile: {
      id: profile.id,
      provenance: profile.provenance,
      shares: profile.shares,
      contextP95: profile.contextP95 ?? null,
      monthly: profile.monthly ?? null,
      assumptions: profile.assumptions ?? [],
    },
    catalog: {
      schemaVersion: 1,
      generatedAt: catalog.generatedAt,
      sources: catalog.sources,
    },
    thresholds: thresholdMap(evaluation.categories),
    frontier: evaluation.frontier,
    categories: evaluation.categories,
    calibration: evaluation.calibration,
    coverage,
    diff,
  };

  const reportDir = timestampDirectory(outputDir, generatedAt);
  mkdirSync(reportDir, { recursive: true });
  const reportPath = resolve(reportDir, "report.md");
  const bubblePlotPath = resolve(reportDir, BUBBLE_PLOT_FILENAME);
  // Labelling inputs are keyed by (model, reasoning variant) end-to-end:
  // the frontier pick and each category's ranked entries name specific
  // variant points, not whole models.
  const labeledPointKeys = new Set<string>();
  if (evaluation.frontier) {
    labeledPointKeys.add(
      modelVariantKey(evaluation.frontier.modelId, evaluation.frontier.scoreVariant),
    );
  }
  // Category picks fall back inside the builder to each category's
  // highest-ranked plotted point, so a top pick the paid-only plot excludes
  // (e.g. free-only) does not silence the category's label.
  const categoryRankedPointKeys = evaluation.categories.map((category) =>
    category.ranked.map((entry) => modelVariantKey(entry.modelId, entry.scoreVariant)),
  );
  const bubblePlot = buildBubblePlotData({
    config,
    catalog,
    profile,
    labeledPointKeys,
    categoryRankedPointKeys,
  });
  const bubblePlotSvg = renderBubblePlotSvg(bubblePlot);
  const recommendationsPath = config.output.writeJson
    ? resolve(reportDir, "recommendations.json")
    : null;
  const diffPath = config.output.writeDiff && diff.available ? resolve(reportDir, "diff.md") : null;

  const markdown = renderMarkdown({
    recommendations,
    config,
    catalog,
    profile,
    evaluation,
    bubblePlot,
  });
  writeAtomic(reportPath, markdown);
  writeAtomic(bubblePlotPath, bubblePlotSvg);
  if (recommendationsPath) {
    writeAtomic(recommendationsPath, `${JSON.stringify(recommendations, null, 2)}\n`);
  }
  if (diffPath) {
    writeAtomic(diffPath, renderDiffMarkdown(diff));
  }
  const latestPath = resolve(loaded.paths.dataDir, "latest.json");
  mkdirSync(loaded.paths.dataDir, { recursive: true });
  writeAtomic(
    latestPath,
    `${JSON.stringify({ schemaVersion: 1, reportDir, generatedAt, profile: profile.id }, null, 2)}\n`,
  );

  return {
    recommendations,
    reportDir,
    reportPath,
    bubblePlotPath,
    recommendationsPath,
    diffPath,
    profile,
    diff,
  };
}

export function assertKnownProfile(
  config: CleverfitConfig,
  profileId: string,
  dataDir: string,
): void {
  if (
    !config.workloads[profileId] &&
    !existsSync(resolve(dataDir, "profiles", `${profileId}.json`))
  ) {
    throw new ConfigError(`Unknown workload profile "${profileId}"`);
  }
}
