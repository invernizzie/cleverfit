import { describe, expect, test } from "bun:test";
import { buildCatalog } from "../src/catalog/build";
import type { NormalizedSourceData } from "../src/types";
import { buildFixtureCatalog, testConfig } from "./helpers";

describe("catalog identity and funding", () => {
  test("merges exact canonical ids across sources and keeps offers separate", async () => {
    const { catalog } = await buildFixtureCatalog();
    const go = catalog.models.find((model) => model.id === "acme/go-model");
    expect(go).toBeDefined();
    expect(go?.sourceIds).toContain("opencode-go");
    expect(go?.sourceIds).toContain("openrouter");
    expect(go?.sourceIds).toContain("modelsdev");
    const offers = catalog.offers.filter((offer) => offer.modelId === "acme/go-model");
    expect(
      offers.some(
        (offer) => offer.provider === "opencode-go" && offer.fundingClass === "subscription",
      ),
    ).toBe(true);
    expect(
      offers.some((offer) => offer.provider === "openrouter" && offer.fundingClass === "payg"),
    ).toBe(true);
    expect(
      offers.some((offer) => offer.fundingClass !== null && offer.sourceId === "modelsdev"),
    ).toBe(false);
  });

  test("dedicated adapter authority suppresses general-catalog fundable duplicates", async () => {
    const { catalog } = await buildFixtureCatalog();
    const modelsdevOffers = catalog.offers.filter(
      (offer) => offer.sourceId === "modelsdev" && offer.provider === "openrouter",
    );
    expect(modelsdevOffers.length).toBeGreaterThan(0);
    expect(modelsdevOffers.every((offer) => !offer.fundable)).toBe(true);
    const goModelsdev = catalog.offers.filter(
      (offer) => offer.sourceId === "modelsdev" && offer.provider === "opencode-go",
    );
    expect(goModelsdev.every((offer) => !offer.fundable)).toBe(true);
  });

  test("unmapped providers are reference-only and excluded from funding", async () => {
    const { catalog } = await buildFixtureCatalog();
    const unfunded = catalog.offers.filter((offer) => offer.provider === "other");
    expect(unfunded.length).toBe(1);
    expect(unfunded[0]?.fundable).toBe(false);
    expect(unfunded[0]?.referenceOnlyReason).toContain("no configured funding source");
  });

  test("unresolved models keep fuzzy candidates and never merge silently", async () => {
    const config = testConfig();
    const data: NormalizedSourceData = {
      models: [
        {
          sourceNativeId: "mystery",
          canonicalId: null,
          name: "Go Model",
          contextWindow: 200000,
          capabilities: { tools: true },
        },
        {
          sourceNativeId: "known",
          canonicalId: "acme/go-model",
          name: "Go Model",
          contextWindow: 200000,
          capabilities: { tools: true },
        },
      ],
      offers: [],
      scores: [],
      warnings: [],
    };
    const { catalog } = await buildFixtureCatalog(config);
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "modelsdev",
          sourceKind: "modelsdev",
          status: {
            sourceId: "modelsdev",
            status: "ok",
            lastSuccessAt: "2026-01-02T00:00:00Z",
            lastAttemptAt: "2026-01-02T00:00:00Z",
            snapshot: null,
            contentHash: null,
            error: null,
          },
          data,
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
    });
    expect(built.catalog.models.length).toBe(1);
    expect(built.catalog.unresolved[0]?.name).toBe("Go Model");
    expect(built.catalog.unresolved[0]?.candidates.length).toBeGreaterThan(0);
    expect(built.catalog.unresolved[0]?.fundablePath).toBe(false);
    expect(catalog.models.some((model) => model.id === "mystery")).toBe(false);
  });

  test("configured aliases resolve an unknown native id", async () => {
    const config = testConfig((value) => {
      value.aliases["modelsdev:mystery"] = "acme/go-model";
    });
    const { catalog } = await buildFixtureCatalog(config);
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "modelsdev",
          sourceKind: "modelsdev",
          status: {
            sourceId: "modelsdev",
            status: "ok",
            lastSuccessAt: "2026-01-02T00:00:00Z",
            lastAttemptAt: "2026-01-02T00:00:00Z",
            snapshot: null,
            contentHash: null,
            error: null,
          },
          data: {
            models: [{ sourceNativeId: "mystery", canonicalId: null, name: "Mystery" }],
            offers: [],
            scores: [],
            warnings: [],
          },
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
    });
    expect(built.catalog.unresolved.length).toBe(0);
    expect(built.catalog.models[0]?.id).toBe("acme/go-model");
    expect(catalog.models.some((model) => model.id === "acme/go-model")).toBe(true);
  });

  test("canonical id matching is case-insensitive without fuzzy names", () => {
    const config = testConfig();
    const status = {
      sourceId: "x",
      status: "ok" as const,
      lastSuccessAt: null,
      lastAttemptAt: null,
      snapshot: null,
      contentHash: null,
      error: null,
    };
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "modelsdev",
          sourceKind: "modelsdev",
          status,
          data: {
            models: [
              { sourceNativeId: "a", canonicalId: "minimax/MiniMax-M4", name: "MiniMax-M4" },
              { sourceNativeId: "b", canonicalId: "minimax/minimax-m4", name: "MiniMax M4" },
            ],
            offers: [],
            scores: [],
            warnings: [],
          },
        },
      ],
      generatedAt: "2026-01-02T00:00:00Z",
    });
    expect(built.catalog.models.length).toBe(1);
    expect(built.catalog.models[0]?.aliases).toContain("minimax/MiniMax-M4");
    expect(built.catalog.models[0]?.aliases).toContain("minimax/minimax-m4");
  });

  test("scores carry source and date and unmatched benchmark rows are reported", async () => {
    const { catalog } = await buildFixtureCatalog();
    const score = catalog.scores.find(
      (item) =>
        item.modelId === "acme/go-model" &&
        item.scoreName === "artificial_analysis_intelligence_index",
    );
    expect(score?.score).toBe(45);
    expect(score?.source).toBe("artificial-analysis");
    expect(score?.fetchedAt).toBe("2026-01-02T00:00:00Z");
    expect(catalog.unmatchedBenchmarks.length).toBe(0);
  });

  test("every reasoning variant row survives per model+dimension; manual precedence applies within one variant only", () => {
    const config = testConfig();
    const status = {
      sourceId: "artificial-analysis",
      status: "ok" as const,
      lastSuccessAt: "2026-01-02T00:00:00Z",
      lastAttemptAt: "2026-01-02T00:00:00Z",
      snapshot: null,
      contentHash: null,
      error: null,
    };
    const headline = "artificial_analysis_intelligence_index";
    const at = "2026-01-02T00:00:00Z";
    const built = buildCatalog({
      config,
      sources: [
        {
          sourceId: "artificial-analysis",
          sourceKind: "artificial-analysis",
          status,
          data: {
            models: [
              {
                sourceNativeId: "fable",
                canonicalId: "anthropic/claude-fable-5.2",
                name: "Claude Fable 5.2",
              },
            ],
            offers: [],
            scores: [
              {
                sourceNativeModelId: "fable",
                displayName: "Claude Fable 5.2 (Max, Default Fallback)",
                slug: "fable-max",
                scoreName: headline,
                dimension: "headline",
                score: 65,
                speedTokensPerSecond: 108,
                fetchedAt: at,
                provenance: "api",
                variant: "Max, Default Fallback",
              },
              {
                sourceNativeModelId: "fable",
                displayName: "Claude Fable 5.2 (Low)",
                slug: "fable-low",
                scoreName: headline,
                dimension: "headline",
                score: 40,
                speedTokensPerSecond: 250,
                fetchedAt: at,
                provenance: "api",
                variant: "Low",
              },
              {
                sourceNativeModelId: "fable",
                displayName: "Claude Fable 5.2",
                slug: "fable",
                scoreName: headline,
                dimension: "headline",
                score: 45,
                speedTokensPerSecond: 90,
                fetchedAt: at,
                provenance: "api",
                variant: null,
              },
              // Manual Low loses on score but wins within the Low variant by provenance.
              {
                sourceNativeModelId: "fable",
                displayName: "Claude Fable 5.2 (Low)",
                slug: "fable-low",
                scoreName: headline,
                dimension: "headline",
                score: 35,
                speedTokensPerSecond: 240,
                fetchedAt: "2026-01-01T00:00:00Z",
                provenance: "manual",
                variant: "Low",
              },
            ],
            warnings: [],
          },
        },
      ],
      generatedAt: at,
    });
    const rows = built.catalog.scores.filter((score) => score.scoreName === headline);
    expect(rows.map((row) => row.variant)).toEqual([null, "Low", "Max, Default Fallback"]);
    expect(rows.find((row) => row.variant === "Max, Default Fallback")?.score).toBe(65);
    expect(rows.find((row) => row.variant === "Max, Default Fallback")?.speedTokensPerSecond).toBe(
      108,
    );
    const low = rows.find((row) => row.variant === "Low");
    expect(low?.score).toBe(35);
    expect(low?.provenance).toBe("manual");
    expect(rows.find((row) => row.variant === null)?.score).toBe(45);
    expect(built.catalog.counts.scores).toBe(3);
  });

  test("all offers reference one model and one funding source", async () => {
    const { catalog } = await buildFixtureCatalog();
    for (const offer of catalog.offers) {
      expect(catalog.models.some((model) => model.id === offer.modelId)).toBe(true);
      if (offer.fundable) expect(offer.fundingSourceId).not.toBeNull();
    }
  });
});
