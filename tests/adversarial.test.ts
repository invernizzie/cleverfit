import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildCatalog } from "../src/catalog/build";
import { evaluateCategories } from "../src/categories/engine";
import { loadConfig } from "../src/config/load";
import { parseConfig } from "../src/config/parse";
import { checkSetup, renderCheckHuman } from "../src/core/check";
import { refreshSources } from "../src/core/refresh";
import { generateReport } from "../src/core/report";
import { resolveProfile } from "../src/pricing/profile";
import { diffReports } from "../src/report/diff";
import { SnapshotStore } from "../src/snapshot/store";
import type {
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  CategoryEntry,
  CategoryResult,
  Recommendations,
  SourceStatus,
} from "../src/types";
import { importOpenCodeUsage } from "../src/usage/opencode";
import { terminalSafe } from "../src/util/text";
import {
  buildFixtureCatalog,
  fixedClock,
  installAllFixtures,
  loadedFor,
  tempDir,
  testConfig,
  writeFileAt,
} from "./helpers";

const STATUS: SourceStatus = {
  sourceId: "probe",
  status: "ok",
  lastSuccessAt: "2026-01-02T00:00:00Z",
  lastAttemptAt: "2026-01-02T00:00:00Z",
  snapshot: null,
  contentHash: null,
  error: null,
};

function manualConfig(overrides: Record<string, unknown> = {}) {
  return parseConfig(
    {
      catalog: { frontier_model: null },
      sources: [{ id: "manual", kind: "manual", enabled: true }],
      funding: {
        order: ["payg"],
        sources: [{ id: "openrouter", type: "payg", provider: "openrouter", fee_percent: 0 }],
      },
      categories: [
        {
          id: "workhorse",
          name: "Workhorse",
          intended_use: "probe",
          funding: ["payg"],
          selection: "best_score",
          min_score: 0,
          min_speed: 0,
          max_results: 10,
          cost_ceiling: { kind: "absolute", usd_per_1m_blended: 1000 },
        },
      ],
      calibration: { examples: {} },
      ...overrides,
    },
    "<probe>",
  );
}

function profileFor(config: ReturnType<typeof manualConfig>) {
  return resolveProfile(config, tempDir("adversarial-profile"), null, undefined);
}

async function refreshManual(config: ReturnType<typeof manualConfig>) {
  const dataDir = tempDir("adversarial-manual");
  const loaded = loadedFor(config, dataDir);
  const clock = fixedClock();
  const result = await refreshSources({ loaded, clock });
  return { dataDir, loaded, clock, ...result };
}

function model(id: string, name: string): CatalogModel {
  return {
    id,
    name,
    aliases: [id],
    sourceIds: ["probe"],
    capabilities: { tools: true },
    contextWindow: 200000,
  };
}

function offer(id: string, modelId: string, overrides: Partial<CatalogOffer> = {}): CatalogOffer {
  return {
    id,
    sourceNativeModelId: id,
    modelId,
    provider: "openrouter",
    fundingSourceId: "openrouter",
    fundingClass: "payg",
    sourceId: "probe",
    sourceFetchedAt: "2026-01-02T00:00:00Z",
    fundable: true,
    price: {
      currency: "USD",
      unit: "per_1m_tokens",
      input: 1,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
    },
    allowance: null,
    constraints: {},
    provenance: "api",
    ...overrides,
  };
}

function score(modelId: string, value: number, speed = 100): CatalogScore {
  return {
    modelId,
    source: "probe",
    scoreName: "artificial_analysis_intelligence_index",
    dimension: "headline",
    score: value,
    speedTokensPerSecond: speed,
    fetchedAt: "2026-01-02T00:00:00Z",
    provenance: "api",
  };
}

function catalog(models: CatalogModel[], offers: CatalogOffer[], scores: CatalogScore[]): Catalog {
  return {
    schemaVersion: 1,
    generatedAt: "2026-01-02T00:00:00Z",
    sources: [STATUS],
    models,
    offers,
    excludedOffers: [],
    scores,
    unresolved: [],
    unmatchedBenchmarks: [],
    warnings: [],
    counts: {
      models: models.length,
      offers: offers.length,
      fundableOffers: offers.filter((item) => item.fundable).length,
      referenceOnlyOffers: offers.filter((item) => !item.fundable).length,
      excludedOffers: 0,
      scores: scores.length,
      unresolved: 0,
      unscoredModels: 0,
    },
  };
}

function entry(category: string, modelId: string, rank: number): CategoryEntry {
  return {
    rank,
    modelId,
    modelName: modelId,
    offerId: `offer/${modelId}`,
    offerNativeId: modelId,
    provider: "openrouter",
    fundingSourceId: "openrouter",
    fundingClass: "payg",
    score: 50,
    speed: 100,
    price: {
      available: true,
      fundingSourceId: "openrouter",
      fundingClass: "payg",
      list: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, blended: 1 },
      effective: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, blended: 1 },
      shares: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 },
      feePercent: 0,
      plan: {
        price: null,
        period: null,
        allowance: null,
        allowancePlan: null,
        outlay: null,
      },
      allowanceConsumption: null,
      exclusiveUse: true,
      sharedAllowance: false,
      monthly: { listCost: null, effectiveCost: null, tokens: null },
      cacheFallbacks: [],
      estimate: false,
      contextTier: { configured: false, aboveContextTokens: null, assumedAboveLargest: false },
      time: { weightedFactor: 1, peakFactor: null, peakShare: 0 },
      notes: [],
    },
    allowanceConsumption: null,
    constraints: [],
    evidence: [],
    ...{ category },
  } as unknown as CategoryEntry;
}

function recommendations(
  placements: Array<{ category: string; modelId: string; rank: number }>,
): Recommendations {
  const categories = new Map<string, CategoryResult>();
  for (const placement of placements) {
    const result =
      categories.get(placement.category) ??
      ({
        id: placement.category,
        name: placement.category,
        intendedUse: "probe",
        fundingOrder: ["payg"],
        selection: "best_score",
        thresholds: {
          minScore: null,
          minScoreRule: "none",
          minSpeed: null,
          minContext: null,
          minRateLimitRpm: null,
          scoreDelta: null,
          costCeiling: null,
          resolvedCeilingUsd: null,
          maxResults: 10,
        },
        selectedFundingClass: "payg",
        ranked: [],
        qualifyingCount: 0,
        alternatives: [],
        closest: [],
        excludedCount: 0,
        exclusions: [],
        notes: [],
      } satisfies CategoryResult);
    result.ranked.push(entry(placement.category, placement.modelId, placement.rank));
    result.qualifyingCount = result.ranked.length;
    categories.set(placement.category, result);
  }
  return {
    schemaVersion: 1,
    cleverfitVersion: "0.1.0",
    generatedAt: "2026-01-01T00:00:00Z",
    profile: {
      id: "agentic-coding",
      provenance: "example",
      shares: { input: 0.1, output: 0.02, cacheRead: 0.87, cacheWrite: 0.01 },
      contextP95: 120000,
      monthly: null,
      assumptions: [],
    },
    catalog: { schemaVersion: 1, generatedAt: "2026-01-01T00:00:00Z", sources: [] },
    thresholds: {},
    frontier: null,
    categories: [...categories.values()],
    calibration: { rows: [], notes: [] },
    coverage: {
      unmatchedModels: [],
      unscoredModels: [],
      staleSources: [],
      failedSources: [],
      missingCachePrices: [],
      excludedOffers: [],
      referenceOnlyOffers: [],
      unmatchedBenchmarks: [],
      warnings: [],
      counts: {},
      notes: [],
    },
    diff: {
      available: false,
      additions: [],
      removals: [],
      rankingMoves: [],
      priceChanges: [],
      scoreChanges: [],
      allowanceChanges: [],
      thresholdChanges: [],
      frontierChange: null,
      sourceChanges: [],
    },
  };
}

describe("deprecated models.dev rows", () => {
  test("deprecated free rows are skipped and the paid Go offer still resolves", async () => {
    const { catalog: built } = await buildFixtureCatalog();
    expect(built.offers.some((offer) => offer.id.includes("deprecated-free"))).toBe(false);
    const goOffer = built.offers.find(
      (offer) => offer.modelId === "acme/go-model" && offer.provider === "opencode-go",
    );
    expect(goOffer?.fundable).toBe(true);
    expect(goOffer?.fundingClass).toBe("subscription");
    const config = testConfig();
    const result = evaluateCategories(config, built, profileFor(config));
    const free = result.categories.find((category) => category.id === "free");
    expect(free?.ranked.some((entry) => entry.modelId === "acme/go-model")).toBe(false);
  });
});

describe("F1 free funding with paid cache", () => {
  test("does not classify or price a cache-paid offer as free", async () => {
    const config = manualConfig({
      funding: {
        order: ["free", "payg"],
        sources: [
          { id: "free", type: "free", priority: 0, providers: ["opencode", "openrouter"] },
          { id: "openrouter", type: "payg", provider: "openrouter", fee_percent: 0, priority: 1 },
        ],
      },
      categories: [
        {
          id: "workhorse",
          name: "Workhorse",
          intended_use: "probe",
          funding: ["free", "payg"],
          selection: "best_score",
          min_score: 0,
          min_speed: 0,
          max_results: 10,
        },
      ],
      manual: {
        models: [{ id: "acme/cache-paid", name: "Cache Paid" }],
        offers: [
          {
            model_id: "acme/cache-paid",
            provider: "openrouter",
            input: 0,
            output: 0,
            cache_read: 100,
            cache_write: 100,
          },
        ],
        scores: [
          {
            model_id: "acme/cache-paid",
            score_name: "artificial_analysis_intelligence_index",
            dimension: "headline",
            score: 50,
            speed: 100,
          },
        ],
      },
    });
    const { catalog: built } = await refreshManual(config);
    const offer = built.offers.find((item) => item.modelId === "acme/cache-paid");
    expect(offer?.fundingClass).toBe("payg");
    const result = evaluateCategories(config, built, profileFor(config));
    const pick = result.categories[0]?.ranked[0];
    expect(pick?.fundingClass).toBe("payg");
    expect(pick?.price.effective.blended).toBeGreaterThan(0);
    expect(pick?.price.monthly.effectiveCost).toBeGreaterThan(0);
  });
});

describe("F2 negative prices", () => {
  test("rejects negative tiers, cache fallbacks, and manual cache prices", () => {
    expect(() =>
      parseConfig(
        {
          manual: {
            models: [{ id: "acme/negative", name: "Negative" }],
            offers: [
              {
                model_id: "acme/negative",
                provider: "openrouter",
                input: 1,
                output: 1,
                context_tiers: [{ above_context_tokens: 100000, input: -5 }],
              },
            ],
          },
        },
        "<test>",
      ),
    ).toThrow(/non-negative/);
    expect(() =>
      parseConfig({ pricing: { cache_read_unknown: "manual", cache_read_manual: -1 } }, "<test>"),
    ).toThrow(/non-negative/);
    expect(() =>
      parseConfig(
        {
          manual: {
            models: [{ id: "acme/negative", name: "Negative" }],
            offers: [
              {
                model_id: "acme/negative",
                provider: "openrouter",
                input: 1,
                output: 1,
                cache_read: -1,
              },
            ],
          },
        },
        "<test>",
      ),
    ).toThrow(/non-negative/);
  });

  test("source offers with negative tier prices are excluded with a reason", () => {
    const config = manualConfig();
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "probe",
          sourceKind: "modelsdev",
          status: STATUS,
          data: {
            models: [{ sourceNativeId: "bad", canonicalId: "acme/bad", name: "Bad" }],
            offers: [
              {
                sourceNativeModelId: "bad",
                provider: "openrouter",
                price: {
                  currency: "USD",
                  unit: "per_1m_tokens",
                  input: 1,
                  output: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                  contextTiers: [{ aboveContextTokens: 100000, input: -5 }],
                },
                provenance: "api",
              },
            ],
            scores: [
              {
                sourceNativeModelId: "bad",
                scoreName: "artificial_analysis_intelligence_index",
                dimension: "headline",
                score: 40,
                speedTokensPerSecond: 100,
                fetchedAt: "2026-01-02T00:00:00Z",
                provenance: "api",
              },
            ],
            warnings: [],
          },
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
    });
    expect(built.catalog.offers.length).toBe(0);
    expect(built.catalog.excludedOffers.length).toBe(1);
    expect(built.catalog.excludedOffers[0]?.reason).toContain("invalid price");
    expect(built.catalog.warnings.some((warning) => warning.kind === "malformed-record")).toBe(
      true,
    );
  });
});

describe("F3 usage shares round-trip", () => {
  test("imported rounded shares always satisfy the profile loader", () => {
    const dataDir = tempDir("adversarial-usage");
    const dbPath = resolve(dataDir, "opencode.db");
    const db = new Database(dbPath);
    db.run(`CREATE TABLE session (
      id TEXT PRIMARY KEY, model TEXT, tokens_input INTEGER, tokens_output INTEGER,
      tokens_cache_read INTEGER, tokens_cache_write INTEGER, time_created INTEGER
    )`);
    db.run("INSERT INTO session VALUES ('s1', ?, 68278, 6602, 9656, 623, ?)", [
      JSON.stringify({ id: "model", providerID: "opencode" }),
      Date.now() - 1000,
    ]);
    db.close();
    importOpenCodeUsage({ dbPath, dataDir, profileId: "local-usage" });
    const profile = resolveProfile(testConfig(), dataDir, "local-usage");
    const sum =
      profile.shares.input +
      profile.shares.output +
      profile.shares.cacheRead +
      profile.shares.cacheWrite;
    expect(Math.abs(sum - 1)).toBeLessThanOrEqual(1e-6);
  });
});

describe("F4 injection", () => {
  test("escapes HTML and control sequences in Markdown and terminal output", async () => {
    const hostile =
      "Evil <img src=x onerror=alert(1)> \nFAKE HEADING LINE \u001b[31mPWNED\u001b[0m";
    const config = testConfig((value) => {
      value.manual.models = [
        {
          id: "acme/hostile",
          name: hostile,
          family: null,
          creator: null,
          releaseDate: null,
          openWeights: null,
          contextWindow: 200000,
          maxOutput: 32000,
          modalities: null,
        },
      ];
      value.manual.offers = [
        {
          modelId: "acme/hostile",
          provider: "opencode",
          fundingSourceId: "free",
          currency: "USD",
          unit: "per_1m_tokens",
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          contextTiers: [],
          timeMultipliers: [],
          allowance: null,
          constraints: {},
        },
      ];
      value.manual.scores = [
        {
          modelId: "acme/hostile",
          scoreName: "artificial_analysis_intelligence_index",
          dimension: "headline",
          score: 99,
          speedTokensPerSecond: 100,
          fetchedAt: null,
        },
      ];
    });
    const dataDir = tempDir("adversarial-injection");
    installAllFixtures(dataDir);
    const loaded = loadedFor(config, dataDir, {
      secrets: { AA_API_KEY: "sk-real-sentinel-12345" },
    });
    const clock = fixedClock();
    await refreshSources({ loaded, offline: true, clock });
    const report = await generateReport({ loaded, clock, noDiff: true });
    const markdown = readFileSync(report.reportPath, "utf8");
    const json = readFileSync(report.recommendationsPath as string, "utf8");
    expect(markdown).not.toContain("<img");
    expect(markdown).not.toContain("\u001b");
    expect(markdown).toContain("&lt;img");
    expect(markdown).not.toContain("sk-real-sentinel-12345");
    expect(json).not.toContain("\u001b");
    expect(json).not.toContain("sk-real-sentinel-12345");
    expect(terminalSafe(hostile)).not.toContain("\u001b");
    expect(terminalSafe("a\nb\tc")).toBe("a b c");
    expect(markdown).not.toContain("\nFAKE HEADING LINE");
    expect(markdown).not.toContain("\r");
    expect(markdown).not.toContain("\t");
  });

  test("CLI human output contains no ANSI or OSC control sequences", async () => {
    const root = tempDir("adversarial-cli-injection");
    const configPath = resolve(root, "config.yaml");
    const dataDir = resolve(root, "data");
    const hostileYaml =
      "Evil <img src=x onerror=alert(1)> \\nFAKE PICK LINE \\rFAKE_PICK_CR \\tTAB_PICK \\u001b[31mANSI_PICK\\u001b[0m \\u001b]0;OSC_PICK\\u0007 <b>HTML_PICK</b>";
    const noPickYaml =
      "NoPick\\nFAKE_NOPICK_LINE\\rFAKE_NOPICK_CR\\tTAB_NOPICK \\u001b[34mANSI_NOPICK\\u001b[0m \\u001b]0;OSC_NOPICK\\u0007 <u>HTML_NOPICK</u>";
    writeFileSync(
      configPath,
      `sources:
  - id: manual
    kind: manual
    enabled: true
funding:
  order: [free]
  sources:
    - id: free
      type: free
      priority: 0
      providers: [opencode]
categories:
  - id: free
    name: "Free\\nFAKE CATEGORY LINE"
    intended_use: probe
    funding: [free]
    selection: best_score
    min_score: null
    min_speed: 0
    max_results: 5
  - id: nopick
    name: "${noPickYaml}"
    intended_use: probe
    funding: [free]
    selection: best_score
    min_score: 1000
    min_speed: 0
    max_results: 5
manual:
  models:
    - id: acme/hostile
      name: "${hostileYaml.replaceAll('"', '\\"')}"
  offers:
    - model_id: acme/hostile
      provider: opencode
      input: 0
      output: 0
      cache_read: 0
      cache_write: 0
  scores:
    - model_id: acme/hostile
      score_name: artificial_analysis_intelligence_index
      dimension: headline
      score: 99
      speed: 100
`,
      "utf8",
    );
    const cli = resolve(import.meta.dir, "..", "src", "cli", "index.ts");
    const env = {
      ...process.env,
      HOME: root,
      XDG_CONFIG_HOME: resolve(root, ".config"),
      NO_COLOR: "1",
    };
    const refresh = Bun.spawnSync(
      ["bun", cli, "refresh", "--config", configPath, "--data-dir", dataDir, "--quiet"],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    expect(refresh.exitCode).toBe(0);
    const report = Bun.spawnSync(
      ["bun", cli, "report", "--config", configPath, "--data-dir", dataDir],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    expect(report.exitCode).toBe(0);
    const stdout = report.stdout.toString();
    expect(stdout).toContain("no qualifying model");
    expect(stdout).toContain("NoPick");
    expect(stdout).not.toContain("\u001b");
    const forged = stdout.split("\n").filter((line) => line.trim().startsWith("FAKE"));
    expect(forged).toEqual([]);
    expect(stdout).not.toContain("\nFAKE PICK LINE");
    expect(stdout).not.toContain("\nFAKE CATEGORY LINE");
  });
  test("check terminal fields cannot forge lines with newlines", async () => {
    const { dataDir, loaded, catalog: built } = await buildFixtureCatalog();
    built.sources[0]!.error = "boom\n\tFAKE CHECK LINE";
    built.warnings.push({
      sourceId: "probe",
      kind: "other",
      detail: "warning\n\tFAKE WARNING LINE",
    });
    writeFileSync(resolve(dataDir, "catalog.json"), JSON.stringify(built));
    const text = renderCheckHuman(checkSetup(loaded, false));
    const forged = text.split("\n").filter((line) => line.trim().startsWith("FAKE"));
    expect(forged).toEqual([]);
    expect(text).not.toContain("\nFAKE");
    expect(text).not.toContain("\t");
  });
});

describe("F5 path traversal boundaries", () => {
  test("rejects unsafe source ids and profile ids", () => {
    expect(() =>
      parseConfig(
        {
          sources: [{ id: "../../escape", kind: "modelsdev", url: "https://example.test" }],
        },
        "<test>",
      ),
    ).toThrow(/source id/);
    expect(() =>
      new SnapshotStore(tempDir("traversal")).save("../escape", {
        sourceId: "../escape",
        url: "https://example.test",
        fetchedAt: "2026-01-01T00:00:00Z",
        contentType: "application/json",
        body: {},
        rawText: "{}",
      }),
    ).toThrow(/Unsafe source id/);
  });

  test("CLI rejects an unsafe profile id before touching the database", () => {
    const root = tempDir("adversarial-profile-cli");
    const cli = resolve(import.meta.dir, "..", "src", "cli", "index.ts");
    const result = Bun.spawnSync(
      [
        "bun",
        cli,
        "usage",
        "import",
        "--opencode",
        "--profile",
        "../escape",
        "--db",
        resolve(root, "missing.db"),
        "--data-dir",
        resolve(root, "data"),
      ],
      { env: { ...process.env, HOME: root }, stdout: "pipe", stderr: "pipe" },
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("Unsafe profile id");
  });

  test("ignores a latest.json pointer outside the data and output roots", async () => {
    const { dataDir, loaded } = await buildFixtureCatalog();
    const outside = tempDir("adversarial-outside");
    writeFileSync(
      resolve(outside, "recommendations.json"),
      JSON.stringify({ schemaVersion: 1, categories: [] }),
    );
    writeFileSync(
      resolve(dataDir, "latest.json"),
      JSON.stringify({ schemaVersion: 1, reportDir: outside, generatedAt: "2026-01-01T00:00:00Z" }),
    );
    const clock = fixedClock("2026-01-03T00:00:00Z");
    const report = await generateReport({ loaded, clock });
    expect(report.diff.available).toBe(false);
  });
});

describe("R2 old catalog compatibility", () => {
  test("a schemaVersion 1 catalog without excludedOffers still works", async () => {
    const { dataDir, loaded, catalog: built } = await buildFixtureCatalog();
    const legacy = JSON.parse(JSON.stringify(built)) as Record<string, unknown>;
    delete legacy.excludedOffers;
    const counts = legacy.counts as Record<string, unknown>;
    delete counts.excludedOffers;
    writeFileSync(resolve(dataDir, "catalog.json"), JSON.stringify(legacy));
    const check = checkSetup(loaded, false);
    expect(check.catalogPresent).toBe(true);
    const report = await generateReport({ loaded, clock: fixedClock(), noDiff: true });
    expect(report.recommendations.categories.length).toBeGreaterThan(0);
  });
});

describe("F6 coverage visibility", () => {
  test("invalid offers and catalog warnings appear in report and check", async () => {
    const config = manualConfig({
      benchmarks: [
        { path: "missing-scores.json", source: "local", score_name: "coding", dimension: "coding" },
      ],
    });
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "probe",
          sourceKind: "modelsdev",
          status: STATUS,
          data: {
            models: [{ sourceNativeId: "bad", canonicalId: "acme/bad", name: "Bad Price" }],
            offers: [
              {
                sourceNativeModelId: "bad",
                provider: "openrouter",
                price: {
                  currency: "USD",
                  unit: "per_1m_tokens",
                  input: 1,
                  output: 1,
                  cacheRead: -5,
                  cacheWrite: 0,
                },
                provenance: "api",
              },
            ],
            scores: [],
            warnings: [],
          },
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
      benchmarkWarnings: ["Benchmark file not found: missing-scores.json"],
    });
    expect(built.catalog.excludedOffers.length).toBe(1);
    const dataDir = tempDir("adversarial-coverage");
    const loaded = loadedFor(config, dataDir);
    writeFileSync(resolve(dataDir, "catalog.json"), JSON.stringify(built.catalog));
    const report = await generateReport({ loaded, clock: fixedClock(), noDiff: true });
    const markdown = readFileSync(report.reportPath, "utf8");
    expect(markdown).toContain("Catalog and source warnings");
    expect(markdown).toContain("invalid price");
    expect(markdown).toContain("Benchmark file not found");
    const check = checkSetup(loaded, false);
    expect(check.warnings.join(" ")).toContain("invalid price");
    expect(check.warnings.join(" ")).toContain("Benchmark file not found");
  });
});

describe("F7 manual funding for dedicated providers", () => {
  test("an explicitly funded manual OpenRouter offer is fundable beside the dedicated source", () => {
    const config = manualConfig({
      sources: [
        { id: "manual", kind: "manual", enabled: true },
        {
          id: "openrouter",
          kind: "openrouter",
          url: "https://example.test/api/v1/models",
          enabled: true,
        },
      ],
      funding: {
        order: ["payg"],
        sources: [
          {
            id: "openrouter",
            type: "payg",
            priority: 0,
            provider: "openrouter",
            authoritative_source: "openrouter",
            fee_percent: 0,
          },
        ],
      },
      manual: {
        models: [{ id: "acme/manual-openrouter", name: "Manual OpenRouter" }],
        offers: [
          {
            model_id: "acme/manual-openrouter",
            provider: "openrouter",
            funding_source: "openrouter",
            input: 1,
            output: 2,
            cache_read: 0,
            cache_write: 0,
          },
        ],
        scores: [],
      },
    });
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "manual",
          sourceKind: "manual",
          status: STATUS,
          data: {
            models: [
              {
                sourceNativeId: "acme/manual-openrouter",
                canonicalId: "acme/manual-openrouter",
                name: "Manual OpenRouter",
              },
            ],
            offers: [
              {
                sourceNativeModelId: "acme/manual-openrouter",
                provider: "openrouter",
                fundingSourceId: "openrouter",
                price: {
                  currency: "USD",
                  unit: "per_1m_tokens",
                  input: 1,
                  output: 2,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                provenance: "manual",
              },
            ],
            scores: [],
            warnings: [],
          },
        },
        {
          sourceId: "openrouter",
          sourceKind: "openrouter",
          status: { ...STATUS, sourceId: "openrouter" },
          data: { models: [], offers: [], scores: [], warnings: [] },
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
    });
    const offer = built.catalog.offers.find((item) => item.modelId === "acme/manual-openrouter");
    expect(offer?.fundable).toBe(true);
    expect(offer?.fundingSourceId).toBe("openrouter");
  });
});

describe("F8 frontier price anchor", () => {
  test("uses a fundable standard interactive offer, not a reference or batch offer", () => {
    const config = manualConfig({
      categories: [
        {
          id: "almost-frontier",
          name: "Almost-frontier",
          intended_use: "probe",
          funding: ["payg"],
          selection: "best_score",
          min_score: 0,
          min_speed: 0,
          max_results: 10,
          cost_ceiling: { kind: "fraction_of_frontier", ratio: 0.05 },
        },
      ],
      calibration: { examples: {} },
    });
    const fixture = catalog(
      [model("acme/frontier", "Frontier")],
      [
        offer("standard", "acme/frontier", {
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 100,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
          variant: null,
        }),
        offer("batch", "acme/frontier", {
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 50,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
          variant: "batch",
        }),
        offer("reference", "acme/frontier", {
          fundable: false,
          fundingClass: null,
          fundingSourceId: null,
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 10,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
        }),
      ],
      [score("acme/frontier", 50)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.offerId).toBe("standard");
    expect(result.frontier?.listBlended).toBeCloseTo(10, 6);
    expect(result.frontier?.variant).toBeNull();
    expect(result.categories[0]?.thresholds.resolvedCeilingUsd).toBeCloseTo(0.5, 6);
  });
});

describe("F9 alias cycles", () => {
  test("rejects cycles and ignores self-maps", () => {
    expect(() => parseConfig({ aliases: { a: "b", b: "a" } }, "<test>")).toThrow(/alias cycle/i);
    const config = parseConfig({ aliases: { solo: "solo" } }, "<test>");
    expect(config.aliases.solo).toBeUndefined();
  });
});

describe("F10 diff placement correctness", () => {
  test("reports new category membership as an addition and emits only real moves", () => {
    const previous = recommendations([
      { category: "workhorse", modelId: "acme/a", rank: 1 },
      { category: "almost-frontier", modelId: "acme/a", rank: 2 },
    ]);
    const current = recommendations([
      { category: "workhorse", modelId: "acme/a", rank: 1 },
      { category: "almost-frontier", modelId: "acme/a", rank: 1 },
    ]);
    const diff = diffReports(
      {
        categories: current.categories,
        frontier: current.frontier,
        thresholds: current.thresholds,
        sources: [],
      },
      previous,
      2,
    );
    expect(
      diff.additions.some((item) => item.detail.includes("New placement in almost-frontier")),
    ).toBe(false);
    expect(diff.rankingMoves).toContainEqual(
      expect.objectContaining({ from: "almost-frontier #2", to: "almost-frontier #1" }),
    );

    const newPlacement = diffReports(
      {
        categories: recommendations([
          { category: "workhorse", modelId: "acme/a", rank: 1 },
          { category: "almost-frontier", modelId: "acme/a", rank: 1 },
        ]).categories,
        frontier: null,
        thresholds: {},
        sources: [],
      },
      recommendations([{ category: "workhorse", modelId: "acme/a", rank: 1 }]),
      2,
    );
    expect(
      newPlacement.additions.some((item) =>
        item.detail.includes("New placement in almost-frontier"),
      ),
    ).toBe(true);
    expect(newPlacement.rankingMoves.every((item) => item.from !== item.to)).toBe(true);
  });
});

describe("F11 empty source usability", () => {
  test("a successful empty response exits successfully with a warning", async () => {
    const config = testConfig();
    config.sources = config.sources.filter(
      (source) => source.id === "modelsdev" || source.id === "manual",
    );
    const dataDir = tempDir("adversarial-empty");
    const loaded = loadedFor(config, dataDir);
    const result = await refreshSources({
      loaded,
      clock: fixedClock(),
      fetchImpl: (async () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof fetch,
    });
    expect(result.catalog.counts.models).toBe(0);
    expect(result.warnings.join(" ")).toContain("empty catalog");
  });

  test("manual data counts as usable when a network source is empty", async () => {
    const config = testConfig((value) => {
      value.sources = value.sources.filter(
        (source) => source.id === "modelsdev" || source.id === "manual",
      );
      value.manual.models = [
        {
          id: "acme/manual",
          name: "Manual",
          family: null,
          creator: null,
          releaseDate: null,
          openWeights: null,
          contextWindow: 100000,
          maxOutput: 10000,
          modalities: null,
        },
      ];
      value.manual.offers = [
        {
          modelId: "acme/manual",
          provider: "openrouter",
          fundingSourceId: "openrouter",
          currency: "USD",
          unit: "per_1m_tokens",
          input: 1,
          output: 2,
          cacheRead: 0,
          cacheWrite: 0,
          contextTiers: [],
          timeMultipliers: [],
          allowance: null,
          constraints: {},
        },
      ];
    });
    const dataDir = tempDir("adversarial-manual-usable");
    const loaded = loadedFor(config, dataDir);
    const result = await refreshSources({
      loaded,
      clock: fixedClock(),
      fetchImpl: (async () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof fetch,
    });
    expect(result.catalog.offers.some((offer) => offer.modelId === "acme/manual")).toBe(true);
  });
});

describe("R5 empty manual source", () => {
  test("an empty manual-only refresh succeeds with an empty-catalog warning", async () => {
    const config = testConfig((value) => {
      value.sources = value.sources.filter((source) => source.id === "manual");
    });
    const dataDir = tempDir("empty-manual");
    const loaded = loadedFor(config, dataDir);
    const result = await refreshSources({ loaded, clock: fixedClock() });
    expect(result.catalog.counts.models).toBe(0);
    expect(result.warnings.join(" ")).toContain("empty catalog");
  });

  test("the empty-catalog warning names the enabled manual source id", async () => {
    const config = testConfig((value) => {
      value.sources = [
        { id: "local-manual", kind: "manual", url: null, apiKeyEnv: null, enabled: true },
      ];
    });
    const dataDir = tempDir("empty-local-manual");
    const loaded = loadedFor(config, dataDir);
    const result = await refreshSources({ loaded, clock: fixedClock() });
    expect(result.warnings.join(" ")).toContain('Source "local-manual"');
  });
});

describe("R6 empty environment config path", () => {
  test("an empty CLEVERFIT_CONFIG falls back to default discovery", () => {
    const root = tempDir("empty-env-config");
    const configPath = resolve(root, ".config", "cleverfit", "config.yaml");
    writeFileAt(configPath, "general:\n  data_dir: from-default\n");
    for (const value of ["", "   ", "\t"]) {
      const loaded = loadConfig({
        env: {
          HOME: root,
          XDG_CONFIG_HOME: resolve(root, ".config"),
          XDG_DATA_HOME: resolve(root, ".local", "share"),
          CLEVERFIT_CONFIG: value,
        },
        cwd: root,
      });
      expect(loaded.configFileLoaded).toBe(true);
      expect(loaded.paths.configFile).toBe(configPath);
    }
  });

  test("cleverfit init works with an empty CLEVERFIT_CONFIG", () => {
    const root = tempDir("empty-env-init");
    const cli = resolve(import.meta.dir, "..", "src", "cli", "index.ts");
    const result = Bun.spawnSync(["bun", cli, "init"], {
      env: {
        ...process.env,
        HOME: root,
        XDG_CONFIG_HOME: resolve(root, ".config"),
        XDG_DATA_HOME: resolve(root, ".local", "share"),
        CLEVERFIT_CONFIG: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(existsSync(resolve(root, ".config", "cleverfit", "config.yaml"))).toBe(true);
  });
});

describe("F12 explicit config path", () => {
  test("a missing explicit --config is a config error", () => {
    const root = tempDir("adversarial-config");
    const missing = resolve(root, "does-not-exist.yaml");
    const cli = resolve(import.meta.dir, "..", "src", "cli", "index.ts");
    const result = Bun.spawnSync(
      ["bun", cli, "check", "--config", missing, "--data-dir", resolve(root, "data"), "--json"],
      { env: { ...process.env, HOME: root }, stdout: "pipe", stderr: "pipe" },
    );
    expect(result.exitCode).toBe(2);
    const output = `${result.stdout.toString()}${result.stderr.toString()}`;
    expect(output).toContain(missing);
  });
});
