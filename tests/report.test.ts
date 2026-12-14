import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { evaluateCategories } from "../src/categories/engine";
import { resolveProfile } from "../src/pricing/profile";
import { buildCoverage } from "../src/report/coverage";
import { diffReports } from "../src/report/diff";
import { renderMarkdown } from "../src/report/markdown";
import type {
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  Recommendations,
  ReportDiff,
} from "../src/types";
import { buildFixtureReport, readRecommendations, tempDir, testConfig } from "./helpers";

const GOLDEN = resolve(import.meta.dir, "golden", "report.md");

describe("report output", () => {
  test("golden Markdown report is stable", async () => {
    const result = await buildFixtureReport();
    const markdown = readFileSync(result.reportPath, "utf8");
    if (process.env.UPDATE_GOLDEN === "1") {
      mkdirSync(resolve(import.meta.dir, "golden"), { recursive: true });
      writeFileSync(GOLDEN, markdown, "utf8");
    }
    expect(existsSync(GOLDEN)).toBe(true);
    expect(markdown).toBe(readFileSync(GOLDEN, "utf8"));
  });

  test("bubble plot is written beside report.md and embedded with a caption", async () => {
    const result = await buildFixtureReport();
    expect(result.bubblePlotPath.endsWith("/bubble-plot.svg")).toBe(true);
    expect(existsSync(result.bubblePlotPath)).toBe(true);
    const svg = readFileSync(result.bubblePlotPath, "utf8");
    expect(svg.startsWith(`<?xml version="1.0" encoding="UTF-8"?>`)).toBe(true);
    expect(svg).toContain('data-model-id="acme/go-model"');
    // Free-only models are excluded from the paid bubble plot.
    expect(svg).not.toContain('data-model-id="acme/free-model"');
    expect(svg).toContain('data-model-id="acme/or-only"');
    expect(svg.toLowerCase()).not.toContain("asinh");
    expect(svg).not.toContain("<script");
    const markdown = readFileSync(result.reportPath, "utf8");
    expect(markdown).toContain("## Model landscape");
    expect(markdown).toContain("](bubble-plot.svg)");
    expect(markdown).toContain("Bubble plot of effective blended price in USD per 1M tokens");
    expect(markdown).toContain("(x, log scale");
    expect(markdown).not.toContain("asinh");
    expect(markdown).toContain("only free fundable offers (free offerings are excluded");
    expect(markdown).toContain("headline AA Intelligence Index (y)");
    expect(markdown).toContain("USD per 1M tokens");
    expect(markdown).toContain("catalog generated 2026-01-02T00:00:00Z");
    expect(markdown).toContain("with no headline AA Intelligence Index score");
  });

  test("recommendations.json carries the versioned schema and ranked evidence", async () => {
    const result = await buildFixtureReport();
    expect(result.recommendationsPath).not.toBeNull();
    const data = readRecommendations(result.recommendationsPath as string) as Recommendations;
    expect(data.schemaVersion).toBe(1);
    expect(data.cleverfitVersion).toBeDefined();
    expect(data.profile.id).toBe("agentic-coding");
    expect(data.catalog.schemaVersion).toBe(1);
    expect(data.thresholds.workhorse?.minScore).toBe(40);
    expect(data.frontier?.modelId).toBe("acme/go-model");
    expect(data.categories.length).toBe(3);
    const workhorse = data.categories.find((category) => category.id === "workhorse");
    expect(workhorse?.ranked[0]?.modelId).toBe("acme/go-model");
    expect(workhorse?.ranked[0]?.fundingClass).toBe("subscription");
    expect(workhorse?.ranked[0]?.price.effective.blended).toBeGreaterThan(0);
    expect(workhorse?.ranked[0]?.evidence.length).toBeGreaterThan(0);
    expect(data.coverage.counts.unscoredModels).toBeGreaterThan(0);
    expect(data.diff.available).toBe(false);
  });

  test("report Markdown includes every required section", async () => {
    const result = await buildFixtureReport();
    const markdown = readFileSync(result.reportPath, "utf8");
    for (const heading of [
      "# cleverfit report",
      "## Source status",
      "## Model landscape",
      "## Free",
      "## Workhorse",
      "## Almost-frontier",
      "## Frontier and calibration",
      "## Change diff",
      "## Coverage",
      "## Methodology",
      "## Attribution and licenses",
    ]) {
      expect(markdown).toContain(heading);
    }
    expect(markdown).toContain("| # | Model | Provider | Offer |");
    expect(markdown).toContain("| opencode | <code>opencode/free-model</code> |");
    expect(markdown).toContain(
      "Free covers OpenCode Console (opencode) and OpenRouter, not OpenCode Go",
    );
    expect(markdown).toContain("Offer opencode opencode/free-model");
    expect(markdown).toContain("Artificial Analysis");
    expect(markdown).toContain("models.dev");
    expect(markdown).toContain("exclusive use");
    expect(markdown).toContain("not an incremental bill");
  });

  test("reports are deterministic apart from timestamps and paths", async () => {
    const config = testConfig();
    const first = await buildFixtureReport(config);
    const second = await buildFixtureReport(config);
    expect(readFileSync(second.reportPath, "utf8")).toBe(readFileSync(first.reportPath, "utf8"));
    expect(readFileSync(second.bubblePlotPath, "utf8")).toBe(
      readFileSync(first.bubblePlotPath, "utf8"),
    );
  });

  test("a pinned frontier is named in the run assumptions and frontier notes", async () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = "acme/go-model";
    });
    const result = await buildFixtureReport(config);
    const markdown = readFileSync(result.reportPath, "utf8");
    expect(markdown).toContain("frontier model: `acme/go-model`");
    expect(markdown).toContain("pinned to acme/go-model");
    const data = readRecommendations(result.recommendationsPath as string) as Recommendations;
    expect(data.frontier?.pinnedModelId).toBe("acme/go-model");
  });

  test("a pinned frontier missing from the catalog is named in the no-frontier report path", async () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = "google/gemini-4-neon";
    });
    const result = await buildFixtureReport(config);
    const markdown = readFileSync(result.reportPath, "utf8");
    expect(markdown).toContain("frontier model: `google/gemini-4-neon`");
    expect(markdown).toContain("No frontier model could be determined");
    expect(markdown).toContain("google/gemini-4-neon");
    expect(markdown).toContain("not present in the catalog");
    const data = readRecommendations(result.recommendationsPath as string) as Recommendations;
    expect(data.frontier).toBeNull();
  });

  test("report has no selected-class or other-class alternatives wording", async () => {
    const result = await buildFixtureReport();
    const markdown = readFileSync(result.reportPath, "utf8");
    expect(markdown).not.toContain("Selected class");
    expect(markdown).not.toContain("Alternatives from other funding classes");
    const data = readRecommendations(result.recommendationsPath as string) as Recommendations;
    expect(data.categories.every((category) => !("selectedFundingClass" in category))).toBe(true);
  });

  test("report tables append the short reasoning variant in parentheses and keep the offer-variant wording distinct", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = "openai/gpt-6.1-terra";
    });
    const model: CatalogModel = {
      id: "openai/gpt-6.1-terra",
      name: "GPT-6.1 Terra",
      aliases: ["openai/gpt-6.1-terra"],
      sourceIds: ["test"],
      capabilities: { tools: true },
      contextWindow: 200000,
    };
    const offer: CatalogOffer = {
      id: "openrouter/gpt-6.1-terra/openrouter",
      sourceNativeModelId: "openai/gpt-6.1-terra",
      modelId: model.id,
      provider: "openrouter",
      fundingSourceId: "openrouter",
      fundingClass: "payg",
      sourceId: "openrouter",
      sourceFetchedAt: "2026-01-02T00:00:00Z",
      fundable: true,
      price: {
        currency: "USD",
        unit: "per_1m_tokens",
        input: 0.1,
        output: 0.4,
        cacheRead: 0,
        cacheWrite: 0,
      },
      allowance: null,
      constraints: {},
      provenance: "api",
    };
    const score = (value: number, speed: number, variant: string): CatalogScore => ({
      modelId: model.id,
      source: "test",
      scoreName: "artificial_analysis_intelligence_index",
      dimension: "headline",
      score: value,
      speedTokensPerSecond: speed,
      fetchedAt: "2026-01-02T00:00:00Z",
      provenance: "api",
      variant,
    });
    const catalog: Catalog = {
      schemaVersion: 1,
      generatedAt: "2026-01-02T00:00:00Z",
      sources: [],
      models: [model],
      offers: [offer],
      excludedOffers: [],
      scores: [score(51, 67, "Max, Default Fallback"), score(30, 150, "Low")],
      unresolved: [],
      unmatchedBenchmarks: [],
      warnings: [],
      counts: {
        models: 1,
        offers: 1,
        fundableOffers: 1,
        referenceOnlyOffers: 0,
        excludedOffers: 0,
        scores: 2,
        unresolved: 0,
        unscoredModels: 0,
      },
    };
    const profile = resolveProfile(config, tempDir("variant-report"), null, undefined);
    const evaluation = evaluateCategories(config, catalog, profile);
    const workhorse = evaluation.categories.find((category) => category.id === "workhorse");
    expect(workhorse?.ranked[0]?.scoreVariant).toBe("Max, Default Fallback");
    expect(evaluation.frontier?.scoreVariant).toBe("Max, Default Fallback");
    expect(evaluation.frontier?.pinnedModelId).toBe("openai/gpt-6.1-terra");
    expect(evaluation.frontier?.variant).toBeNull();

    const thresholds: Recommendations["thresholds"] = {};
    for (const category of evaluation.categories) thresholds[category.id] = category.thresholds;
    const recommendations: Recommendations = {
      schemaVersion: 1,
      cleverfitVersion: "0.1.0",
      generatedAt: "2026-01-02T00:00:00Z",
      profile: {
        id: profile.id,
        provenance: profile.provenance,
        shares: profile.shares,
        contextP95: profile.contextP95 ?? null,
        monthly: profile.monthly ?? null,
        assumptions: profile.assumptions ?? [],
      },
      catalog: { schemaVersion: 1, generatedAt: catalog.generatedAt, sources: catalog.sources },
      thresholds,
      frontier: evaluation.frontier,
      categories: evaluation.categories,
      calibration: evaluation.calibration,
      coverage: buildCoverage(config, catalog, evaluation, profile),
      diff: {
        available: false,
        reason: "test",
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
    const markdown = renderMarkdown({ recommendations, config, catalog, profile, evaluation });
    expect(markdown).toContain("**GPT-6.1 Terra (Max)**");
    expect(markdown).toContain("**Recommended pick:** GPT-6.1 Terra (Max)");
    expect(markdown).toContain("| Offer variant |");
    expect(markdown).not.toContain("| Variant |");
    expect(markdown).toContain("Frontier benchmark pinned to openai/gpt-6.1-terra");
    expect(markdown).toContain("Reasoning-effort variant: Max, Default Fallback");
  });

  test("a category with rank_by_funding false is labelled eligibility-only and named in the methodology", async () => {
    const result = await buildFixtureReport();
    const markdown = readFileSync(result.reportPath, "utf8");
    // Opted-out header: funding classes are an eligibility allow-list only
    // and the selection strategy is primary.
    expect(markdown).toContain(
      "Funding classes: `free`, `subscription`, `payg` (eligibility only) · Selection: `best_score_under_ceiling` (primary)",
    );
    // An enabled category keeps the funding-order header unchanged.
    expect(markdown).toContain(
      "Funding order: `free` → `subscription` → `payg` · Selection: `best_score_under_ceiling` · Qualifying:",
    );
    const methodology = markdown.slice(markdown.indexOf("## Methodology"));
    expect(methodology).toContain("Almost-frontier");
    expect(methodology).toContain("not a ranking key");
    expect(methodology).toContain("never");
    expect(methodology).toContain("relative shortfall");
    expect(methodology).toContain("closest first");
    const data = readRecommendations(result.recommendationsPath as string) as Recommendations;
    expect(data.schemaVersion).toBe(1);
    expect(
      data.categories.find((category) => category.id === "almost-frontier")?.rankByFunding,
    ).toBe(false);
    expect(data.categories.find((category) => category.id === "workhorse")?.rankByFunding).toBe(
      true,
    );
    expect(data.categories.find((category) => category.id === "free")?.rankByFunding).toBe(true);
  });

  test("secrets never appear in reports or JSON", async () => {
    const config = testConfig();
    const result = await buildFixtureReport(config);
    const markdown = readFileSync(result.reportPath, "utf8");
    const json = readFileSync(result.recommendationsPath as string, "utf8");
    const forbidden = [
      "sk-sentinel-secret",
      "AA_API_KEY=secret",
      "prompt-sentinel",
      "message-sentinel",
    ];
    for (const value of forbidden) {
      expect(markdown).not.toContain(value);
      expect(json).not.toContain(value);
    }
  });
});

describe("diff engine", () => {
  function baseRecommendations(): Recommendations {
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
      categories: [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          fundingOrder: ["payg"],
          rankByFunding: true,
          selection: "best_score",
          thresholds: {
            minScore: 30,
            minScoreRule: "fixed",
            minSpeed: 40,
            minContext: null,
            minRateLimitRpm: null,
            scoreDelta: null,
            costCeiling: null,
            resolvedCeilingUsd: 0.5,
            maxResults: 10,
          },
          ranked: [
            {
              rank: 1,
              modelId: "acme/a",
              modelName: "A",
              scoreVariant: null,
              offerId: "offer/a",
              offerNativeId: "a",
              provider: "openrouter",
              fundingSourceId: "openrouter",
              fundingClass: "payg",
              score: 40,
              speed: 100,
              price: {
                available: true,
                fundingSourceId: "openrouter",
                fundingClass: "payg",
                list: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0, blended: 0.1 },
                effective: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0, blended: 0.1 },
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
                contextTier: {
                  configured: false,
                  aboveContextTokens: null,
                  assumedAboveLargest: false,
                },
                time: { weightedFactor: 1, peakFactor: null, peakShare: 0 },
                notes: [],
              },
              allowanceConsumption: null,
              constraints: [],
              evidence: [],
            },
          ],
          qualifyingCount: 1,
          alternatives: [],
          closest: [],
          excludedCount: 0,
          exclusions: [],
          notes: [],
        },
      ],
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

  test("detects additions, removals, price, score, threshold, and source changes", () => {
    const previous = baseRecommendations();
    const current: Recommendations = JSON.parse(JSON.stringify(previous));
    current.generatedAt = "2026-01-02T00:00:00Z";
    current.categories[0]!.ranked = [
      {
        ...current.categories[0]!.ranked[0]!,
        modelId: "acme/b",
        modelName: "B",
        offerId: "offer/b",
        score: 45,
        price: {
          ...current.categories[0]!.ranked[0]!.price,
          effective: { ...current.categories[0]!.ranked[0]!.price.effective, blended: 0.2 },
        },
      },
    ];
    current.thresholds = {
      workhorse: {
        ...previous.categories[0]!.thresholds,
        minScore: 35,
      },
    };
    current.catalog.sources = [
      {
        sourceId: "openrouter",
        status: "stale",
        lastSuccessAt: "2026-01-01T00:00:00Z",
        lastAttemptAt: "2026-01-02T00:00:00Z",
        snapshot: null,
        contentHash: null,
        error: "timeout",
      },
    ];
    const diff: ReportDiff = diffReports(
      {
        categories: current.categories,
        frontier: current.frontier,
        thresholds: current.thresholds,
        sources: current.catalog.sources,
      },
      previous,
      2,
    );
    expect(diff.available).toBe(true);
    expect(diff.additions[0]?.modelId).toBe("acme/b");
    expect(diff.removals[0]?.modelId).toBe("acme/a");
    expect(diff.thresholdChanges.some((change) => change.field === "minScore")).toBe(true);
    expect(diff.sourceChanges[0]?.sourceId).toBe("openrouter");
  });

  test("detects ranking moves, price, score, and allowance changes for the same model", () => {
    const previous = baseRecommendations();
    const current: Recommendations = JSON.parse(JSON.stringify(previous));
    const entry = current.categories[0]!.ranked[0]!;
    entry.rank = 2;
    entry.score = 42;
    entry.price.effective.blended = 0.12;
    entry.price.plan = {
      price: 10,
      period: "month",
      allowance: 100,
      allowancePlan: "go",
      outlay: 10,
    };
    entry.allowanceConsumption = 0.25;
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
    expect(diff.rankingMoves[0]?.from).toBe("workhorse #1");
    expect(diff.rankingMoves[0]?.to).toBe("workhorse #2");
    expect(diff.priceChanges[0]?.from).toBe(0.1);
    expect(diff.priceChanges[0]?.to).toBe(0.12);
    expect(diff.scoreChanges[0]?.from).toBe(40);
    expect(diff.scoreChanges[0]?.to).toBe(42);
    expect(diff.allowanceChanges[0]?.to).toBe(25);
  });

  test("diff placements are per (model, variant): a variant swap is an addition plus a removal", () => {
    const previous = baseRecommendations();
    previous.categories[0]!.ranked[0]!.scoreVariant = "Low";
    const current: Recommendations = JSON.parse(JSON.stringify(previous));
    current.categories[0]!.ranked[0]!.scoreVariant = "Max";
    current.categories[0]!.ranked[0]!.score = 55;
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
    expect(diff.rankingMoves).toHaveLength(0);
    expect(diff.additions[0]?.modelId).toBe("acme/a");
    expect(diff.additions[0]?.scoreVariant).toBe("Max");
    expect(diff.removals[0]?.modelId).toBe("acme/a");
    expect(diff.removals[0]?.scoreVariant).toBe("Low");
  });

  test("a first run reports no previous recommendations", () => {
    const diff = diffReports(
      {
        categories: [],
        frontier: null,
        thresholds: {},
        sources: [],
      },
      null,
      2,
    );
    expect(diff.available).toBe(false);
    expect(diff.reason).toContain("first run");
  });
});
