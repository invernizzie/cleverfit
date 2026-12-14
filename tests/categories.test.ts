import { describe, expect, test } from "bun:test";
import { evaluateCategories } from "../src/categories/engine";
import { resolveProfile } from "../src/pricing/profile";
import type { Catalog, CatalogModel, CatalogOffer, CatalogScore } from "../src/types";
import { buildFixtureCatalog, tempDir, testConfig } from "./helpers";

function profileFor(config = testConfig()) {
  return resolveProfile(config, tempDir("profile"), null, undefined);
}

function model(id: string, name: string, overrides: Partial<CatalogModel> = {}): CatalogModel {
  return {
    id,
    name,
    aliases: [id],
    sourceIds: ["test"],
    capabilities: { tools: true },
    contextWindow: 200000,
    ...overrides,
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
    ...overrides,
  };
}

function score(
  modelId: string,
  value: number,
  speed: number | null = 60,
  variant: string | null = null,
): CatalogScore {
  return {
    modelId,
    source: "test",
    scoreName: "artificial_analysis_intelligence_index",
    dimension: "headline",
    score: value,
    speedTokensPerSecond: speed,
    fetchedAt: "2026-01-02T00:00:00Z",
    provenance: "api",
    variant,
  };
}

function catalog(models: CatalogModel[], offers: CatalogOffer[], scores: CatalogScore[]): Catalog {
  return {
    schemaVersion: 1,
    generatedAt: "2026-01-02T00:00:00Z",
    sources: [],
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

describe("category engine with the fixture catalog", () => {
  test("evaluates the configured default categories and picks a sorted list", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories.map((category) => category.id)).toEqual([
      "free",
      "workhorse",
      "almost-frontier",
    ]);
    const free = result.categories[0];
    expect(free?.ranked[0]?.modelId).toBe("acme/free-model");
    const workhorse = result.categories[1];
    expect(workhorse?.ranked[0]?.modelId).toBe("acme/go-model");
    expect(workhorse?.thresholds.minScore).toBe(40);
    const almost = result.categories[2];
    // Automatic frontier 45: floor = max(45 - 25, 45 * 0.59) = 26.55.
    expect(almost?.ranked[0]?.modelId).toBe("acme/go-model");
    expect(almost?.thresholds.minScore).toBeCloseTo(26.55, 8);
  });

  test("the frontier scope excludes reference-only models", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.modelId).toBe("acme/go-model");
    expect(result.frontier?.score).toBe(45);
    expect(result.frontier?.scope).toBe("fundable");
    const all = evaluateCategories(
      testConfig((value) => {
        value.catalog.frontierScope = "all";
      }),
      fixture,
      profileFor(config),
    );
    expect(all.frontier?.modelId).toBe("acme/unfunded-model");
    expect(all.frontier?.score).toBe(90);
  });

  test("reference-only models never enter a category", async () => {
    const config = testConfig((value) => {
      value.categories[1]!.minScore = 0;
      value.categories[1]!.minSpeed = 0;
    });
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    for (const category of result.categories) {
      expect(category.ranked.some((entry) => entry.modelId === "acme/unfunded-model")).toBe(false);
    }
  });

  test("a free candidate at the floor wins over a higher-scoring subscription candidate", async () => {
    const config = testConfig((value) => {
      value.categories[1]!.minScore = null;
      value.categories[1]!.minSpeed = 0;
      value.categories[1]!.costCeiling = { kind: "absolute", usdPer1mBlended: 10, ratio: null };
    });
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    const workhorse = result.categories[1];
    expect(workhorse?.ranked[0]?.modelId).toBe("acme/free-model");
    expect(workhorse?.ranked.some((entry) => entry.modelId === "acme/go-model")).toBe(true);
  });

  test("when no free candidate qualifies the subscription candidate ranks first", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    const workhorse = result.categories[1];
    expect(workhorse?.ranked[0]?.modelId).toBe("acme/go-model");
    expect(workhorse?.ranked[0]?.fundingClass).toBe("subscription");
  });

  test("the workhorse floor is the median of scored fundable paid offers", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    const workhorse = result.categories[1];
    expect(workhorse?.thresholds.minScoreRule).toBe("median_fundable_paid");
    expect(workhorse?.thresholds.minScore).toBe(40);
    expect(result.workhorseFloor).toBe(40);
  });

  test("categories are independent and a model can appear in more than one", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    const free = result.categories[0]?.ranked.some((entry) => entry.modelId === "acme/free-model");
    const workhorse = result.categories[1]?.ranked.some(
      (entry) => entry.modelId === "acme/go-model",
    );
    const almost = result.categories[2]?.ranked.some((entry) => entry.modelId === "acme/go-model");
    expect(free).toBe(true);
    expect(workhorse).toBe(true);
    expect(almost).toBe(true);
  });

  test("calibration shows the expected placements", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.calibration.rows.length).toBe(3);
    expect(
      result.calibration.rows.find((row) => row.example === "Best free model")?.placement,
    ).toContain("free");
    expect(
      result.calibration.rows.find((row) => row.example === "acme/go-model")?.placement,
    ).toMatch(/workhorse|almost-frontier/);
  });

  test("a category with no qualifying model reports the closest candidates and failing dimension", async () => {
    const config = testConfig((value) => {
      value.categories[2]!.minSpeed = 500;
    });
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const result = evaluateCategories(config, fixture, profileFor(config));
    const almost = result.categories[2];
    expect(almost?.ranked.length).toBe(0);
    expect(almost?.closest.length).toBeGreaterThan(0);
    expect(almost?.closest[0]?.failingDimension).toBeDefined();
  });
});

describe("category ordering and tie-breaks", () => {
  test("unscored models sort after scored models in a category without a score criterion", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "free",
          name: "Free",
          intendedUse: "test",
          funding: ["free"],
          selection: "best_score",
          maxResults: 10,
          minScore: null,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
    const freePrice = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const fixture = catalog(
      [model("acme/scored", "Scored"), model("acme/unscored", "Unscored")],
      [
        offer("free/scored", "acme/scored", {
          fundingClass: "free",
          fundingSourceId: "free",
          provider: "opencode",
          price: freePrice,
        }),
        offer("free/unscored", "acme/unscored", {
          fundingClass: "free",
          fundingSourceId: "free",
          provider: "opencode",
          price: freePrice,
        }),
      ],
      [score("acme/scored", 20)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked.map((entry) => entry.modelId)).toEqual([
      "acme/scored",
      "acme/unscored",
    ]);
  });

  test("score ties break by lower effective price, then higher speed, then model id", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          funding: ["payg"],
          selection: "best_score",
          maxResults: 10,
          minScore: 0,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
    const fixture = catalog(
      [model("acme/a", "A"), model("acme/b", "B")],
      [
        offer("payg/a", "acme/a", {
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 0.2,
            output: 0.4,
            cacheRead: 0,
            cacheWrite: 0,
          },
        }),
        offer("payg/b", "acme/b", {
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 0.1,
            output: 0.2,
            cacheRead: 0,
            cacheWrite: 0,
          },
        }),
      ],
      [score("acme/a", 50, 100), score("acme/b", 50, 50)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked[0]?.modelId).toBe("acme/b");
  });

  test("score ties use price, then speed, then model id", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          funding: ["payg"],
          selection: "best_score",
          maxResults: 10,
          minScore: 0,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
    const base = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const fixture = catalog(
      [model("acme/a", "A"), model("acme/b", "B"), model("acme/c", "C"), model("acme/d", "D")],
      [
        offer("payg/a", "acme/a", { price: { ...base, input: 0.1, output: 0.2 } }),
        offer("payg/b", "acme/b", { price: { ...base, input: 0.2, output: 0.4 } }),
        offer("payg/c", "acme/c", { price: { ...base, input: 0.1, output: 0.2 } }),
        offer("payg/d", "acme/d", { price: { ...base, input: 0.1, output: 0.2 } }),
      ],
      [
        score("acme/a", 50, 50),
        score("acme/b", 50, 100),
        score("acme/c", 50, 100),
        score("acme/d", 50, 100),
      ],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked.map((entry) => entry.modelId)).toEqual([
      "acme/c",
      "acme/d",
      "acme/a",
      "acme/b",
    ]);
  });

  test("relative ceilings use the frontier list-price basis", () => {
    const config = testConfig((value) => {
      value.catalog.frontierPriceBasis = "list";
      value.categories = [
        {
          id: "almost-frontier",
          name: "Almost-frontier",
          intendedUse: "test",
          funding: ["subscription"],
          selection: "best_score_under_ceiling",
          maxResults: 10,
          minScore: 0,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: { kind: "fraction_of_frontier", usdPer1mBlended: null, ratio: 0.05 },
        },
      ];
      value.calibration.examples = {};
      value.funding.sources = [
        {
          id: "go",
          type: "subscription",
          priority: 0,
          provider: "opencode-go",
          providers: [],
          authoritativeSource: "opencode-go",
          plan: "go",
          planPriceUsd: 10,
          period: "month",
          allowanceSource: "api",
          feePercent: 0,
        },
      ];
      value.funding.order = ["subscription"];
    });
    const fixture = catalog(
      [model("acme/frontier", "Frontier")],
      [
        offer("go/frontier", "acme/frontier", {
          provider: "opencode-go",
          fundingClass: "subscription",
          fundingSourceId: "go",
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 100,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
          allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
        }),
      ],
      [score("acme/frontier", 50)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.listBlended).toBeCloseTo(10, 6);
    expect(result.frontier?.effectiveBlended).toBeCloseTo(1, 6);
    expect(result.categories[0]?.thresholds.resolvedCeilingUsd).toBeCloseTo(0.5, 6);
  });

  test("eligibility failures are recorded while pooled eligible candidates rank", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          funding: ["free", "subscription"],
          selection: "best_score",
          maxResults: 5,
          minScore: 0,
          minSpeed: 50,
          minContext: 100000,
          minRateLimitRpm: null,
          features: ["tools"],
          excludeTraining: true,
          requireZdr: true,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
      value.funding.sources = [
        {
          id: "free",
          type: "free",
          priority: 0,
          provider: null,
          providers: ["opencode"],
          authoritativeSource: null,
          plan: null,
          planPriceUsd: null,
          period: null,
          allowanceSource: null,
          feePercent: 0,
        },
        {
          id: "go",
          type: "subscription",
          priority: 1,
          provider: "opencode-go",
          providers: [],
          authoritativeSource: "opencode-go",
          plan: "go",
          planPriceUsd: 10,
          period: "month",
          allowanceSource: "api",
          feePercent: 0,
        },
      ];
      value.funding.order = ["free", "subscription"];
    });
    const freePrice = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const fixture = catalog(
      [
        model("acme/free", "Free", { contextWindow: 10000, capabilities: { tools: true } }),
        model("acme/go", "Go", { contextWindow: 200000, capabilities: { tools: true } }),
      ],
      [
        offer("free/free", "acme/free", {
          provider: "opencode",
          fundingClass: "free",
          fundingSourceId: "free",
          price: freePrice,
          constraints: { training: true, zdr: false },
        }),
        offer("go/go", "acme/go", {
          provider: "opencode-go",
          fundingClass: "subscription",
          fundingSourceId: "go",
          allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
          constraints: { training: false, zdr: true },
        }),
      ],
      [score("acme/free", 50), score("acme/go", 40)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const workhorse = result.categories[0];
    expect(workhorse?.ranked[0]?.modelId).toBe("acme/go");
    expect(workhorse?.excludedCount).toBeGreaterThan(0);
    expect(workhorse?.exclusions.some((exclusion) => exclusion.reason.includes("context"))).toBe(
      true,
    );
  });

  test("max_results limits the ranked list but keeps the qualifying count", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          funding: ["payg"],
          selection: "best_score",
          maxResults: 1,
          minScore: 0,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
    const fixture = catalog(
      [model("acme/a", "A"), model("acme/b", "B"), model("acme/c", "C")],
      [offer("payg/a", "acme/a"), offer("payg/b", "acme/b"), offer("payg/c", "acme/c")],
      [score("acme/a", 50), score("acme/b", 40), score("acme/c", 30)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked.length).toBe(1);
    expect(result.categories[0]?.qualifyingCount).toBe(3);
  });

  test("evaluation is deterministic", async () => {
    const config = testConfig();
    const { catalog: fixture } = await buildFixtureCatalog(config);
    const profile = profileFor(config);
    const first = evaluateCategories(config, fixture, profile);
    const second = evaluateCategories(config, fixture, profile);
    expect(second).toEqual(first);
  });
});

describe("pinned frontier model", () => {
  const NEON = "google/gemini-4-neon";
  const price = (input: number) => ({
    currency: "USD" as const,
    unit: "per_1m_tokens" as const,
    input,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  });

  // Hand-derived blends under the default agentic-coding shares (10% input,
  // all other priced classes $0): list blend = input * 0.10.
  function pinnedFixture(): Catalog {
    return catalog(
      [model(NEON, "Gemini 4 Neon"), model("acme/top", "Top"), model("acme/near", "Near")],
      [
        offer("payg/neon", NEON, { price: price(10) }),
        offer("payg/top", "acme/top", { price: price(20) }),
        offer("payg/near", "acme/near", { price: price(1) }),
      ],
      [score(NEON, 62, 113), score("acme/top", 65, 108), score("acme/near", 50, 60)],
    );
  }

  test("pinned anchor derives the floor and ceiling from the pinned model, not the top scorer", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = NEON;
    });
    const result = evaluateCategories(config, pinnedFixture(), profileFor(config));
    expect(result.frontier?.modelId).toBe(NEON);
    expect(result.frontier?.score).toBe(62);
    expect(result.frontier?.pinnedModelId).toBe(NEON);
    expect(result.frontier?.listBlended).toBeCloseTo(1, 6);
    expect(result.frontier?.notes.join("\n")).toContain(`pinned to ${NEON}`);
    expect(result.frontier?.notes.join("\n")).not.toContain("highest-scored");
    const almost = result.categories.find((category) => category.id === "almost-frontier");
    // max(62 - 25, 62 * 0.59) = 37; 1.00 * 0.12 = 0.12.
    expect(almost?.thresholds.minScore).toBeCloseTo(37, 8);
    expect(almost?.thresholds.resolvedCeilingUsd).toBeCloseTo(0.12, 6);
    expect(almost?.ranked.map((entry) => entry.modelId)).toEqual(["acme/near"]);
    expect(almost?.qualifyingCount).toBe(1);
  });

  test("default parameters yield at least 3 ranked almost-frontier qualifiers under the pinned anchor", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = NEON;
    });
    const freePrice = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const freeOffer = (id: string, modelId: string) =>
      offer(id, modelId, {
        provider: "opencode",
        fundingClass: "free",
        fundingSourceId: "free",
        price: freePrice,
      });
    const subOffer = (id: string, modelId: string, input: number) =>
      offer(id, modelId, {
        provider: "opencode-go",
        fundingClass: "subscription",
        fundingSourceId: "go",
        price: price(input),
        allowance: { kind: "per_model_monthly_usd" as const, amount: 100, plan: "go" },
      });
    const fixture = catalog(
      [
        model(NEON, "Gemini 4 Neon"),
        model("acme/free-top", "Free Top"),
        model("acme/sub-low", "Sub Low"),
        model("acme/sub-high", "Sub High"),
        model("acme/free-below", "Free Below"),
      ],
      [
        offer("payg/neon", NEON, { price: price(10) }),
        freeOffer("free/top", "acme/free-top"),
        subOffer("go/low", "acme/sub-low", 1),
        subOffer("go/high", "acme/sub-high", 4),
        freeOffer("free/below", "acme/free-below"),
      ],
      [
        score(NEON, 62, 113),
        score("acme/free-top", 41, 172),
        score("acme/sub-low", 37, 125),
        score("acme/sub-high", 40, 129),
        score("acme/free-below", 36, 100),
      ],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.modelId).toBe(NEON);
    const almost = result.categories.find((category) => category.id === "almost-frontier");
    // Default floor max(62 - 25, 62 * 0.59) = 37; ceiling 1.00 * 0.12 = 0.12.
    expect(almost?.thresholds.minScore).toBeCloseTo(37, 8);
    expect(almost?.thresholds.minSpeed).toBe(30);
    expect(almost?.thresholds.resolvedCeilingUsd).toBeCloseTo(0.12, 6);
    expect(almost?.qualifyingCount).toBeGreaterThanOrEqual(3);
    // Pooled order: free first, then subscription by effective price; the
    // score-36 free model is below the floor and stays out.
    expect(almost?.ranked.map((entry) => entry.modelId)).toEqual([
      "acme/free-top",
      "acme/sub-low",
      "acme/sub-high",
    ]);
  });

  test("null restores automatic highest-scored anchoring", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = null;
    });
    const result = evaluateCategories(config, pinnedFixture(), profileFor(config));
    expect(result.frontier?.modelId).toBe("acme/top");
    expect(result.frontier?.score).toBe(65);
    expect(result.frontier?.pinnedModelId).toBeUndefined();
    expect(result.frontier?.notes.join("\n")).toContain("automatic");
    expect(result.frontier?.notes.join("\n")).toContain("highest-scored");
    const almost = result.categories.find((category) => category.id === "almost-frontier");
    // max(65 - 25, 65 * 0.59) = 40; 2.00 * 0.12 = 0.24.
    expect(almost?.thresholds.minScore).toBeCloseTo(40, 8);
    expect(almost?.thresholds.resolvedCeilingUsd).toBeCloseTo(0.24, 6);
  });

  test("pinned anchor uses the same standard-offer selection as automatic anchoring", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = NEON;
    });
    const fixture = catalog(
      [model(NEON, "Gemini 4 Neon")],
      [
        offer("payg/neon", NEON, { price: price(10), variant: null }),
        offer("payg/neon:batch", NEON, { price: price(1), variant: "batch" }),
        offer("reference/neon", NEON, {
          price: price(1),
          fundable: false,
          fundingClass: null,
          fundingSourceId: null,
          variant: null,
        }),
      ],
      [score(NEON, 62, 113)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.offerId).toBe("payg/neon");
    expect(result.frontier?.listBlended).toBeCloseTo(1, 6);
    expect(result.frontier?.variant).toBeNull();
  });

  test("pinned model missing from the catalog yields the noted no-frontier path", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = NEON;
    });
    const fixture = catalog(
      [model("acme/top", "Top")],
      [offer("payg/top", "acme/top", { price: price(20) })],
      [score("acme/top", 65)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier).toBeNull();
    expect(result.frontierNote).toContain(NEON);
    expect(result.frontierNote).toContain("not present in the catalog");
    const almost = result.categories.find((category) => category.id === "almost-frontier");
    expect(almost?.thresholds.minScore).toBeNull();
    expect(almost?.thresholds.resolvedCeilingUsd).toBeNull();
  });

  test("pinned model with no score yields the noted no-frontier path", () => {
    const config = testConfig((value) => {
      value.catalog.frontierModel = NEON;
    });
    const fixture = catalog(
      [model(NEON, "Gemini 4 Neon"), model("acme/top", "Top")],
      [
        offer("payg/neon", NEON, { price: price(10) }),
        offer("payg/top", "acme/top", { price: price(20) }),
      ],
      [score("acme/top", 65)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier).toBeNull();
    expect(result.frontierNote).toContain(NEON);
    expect(result.frontierNote).toContain("no artificial_analysis_intelligence_index score");
  });

  test("pinned model outside the fundable scope yields no frontier; widening the scope admits it", () => {
    const fixture = catalog(
      [model(NEON, "Gemini 4 Neon"), model("acme/top", "Top")],
      [
        offer("reference/neon", NEON, {
          price: price(10),
          fundable: false,
          fundingClass: null,
          fundingSourceId: null,
        }),
        offer("payg/top", "acme/top", { price: price(20) }),
      ],
      [score(NEON, 62, 113), score("acme/top", 65, 108)],
    );
    const fundable = testConfig((value) => {
      value.catalog.frontierModel = NEON;
      value.catalog.frontierScope = "fundable";
    });
    const scopedOut = evaluateCategories(fundable, fixture, profileFor(fundable));
    expect(scopedOut.frontier).toBeNull();
    expect(scopedOut.frontierNote).toContain(NEON);
    expect(scopedOut.frontierNote).toContain("not fundable");

    const all = testConfig((value) => {
      value.catalog.frontierModel = NEON;
      value.catalog.frontierScope = "all";
    });
    const widened = evaluateCategories(all, fixture, profileFor(all));
    expect(widened.frontier?.modelId).toBe(NEON);
    expect(widened.frontier?.pinnedModelId).toBe(NEON);
  });
});

describe("mixed funding-class ranking", () => {
  const flatPrice = (input: number) => ({
    currency: "USD" as const,
    unit: "per_1m_tokens" as const,
    input,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  });
  const freePrice = flatPrice(0);

  function mixedConfig() {
    return testConfig((value) => {
      value.categories = [
        {
          id: "mixed",
          name: "Mixed",
          intendedUse: "test",
          funding: ["free", "subscription", "payg"],
          selection: "best_score_under_ceiling",
          maxResults: 10,
          minScore: 0,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
  }

  test("ranks free first in price order, then subscription, then payg even when payg undercuts subscription", () => {
    const config = mixedConfig();
    const fixture = catalog(
      [
        model("acme/free-a", "Free A"),
        model("acme/free-b", "Free B"),
        model("acme/sub-c", "Sub C"),
        model("acme/payg-d", "Payg D"),
      ],
      [
        offer("free/a", "acme/free-a", {
          provider: "opencode",
          fundingClass: "free",
          fundingSourceId: "free",
          price: freePrice,
        }),
        offer("free/b", "acme/free-b", {
          provider: "opencode",
          fundingClass: "free",
          fundingSourceId: "free",
          price: freePrice,
        }),
        offer("go/c", "acme/sub-c", {
          provider: "opencode-go",
          fundingClass: "subscription",
          fundingSourceId: "go",
          price: flatPrice(50),
          allowance: { kind: "per_model_monthly_usd" as const, amount: 100, plan: "go" },
        }),
        offer("payg/d", "acme/payg-d", { price: flatPrice(0.1) }),
      ],
      [
        score("acme/free-a", 40, 50),
        score("acme/free-b", 30, 50),
        score("acme/sub-c", 90, 50),
        score("acme/payg-d", 95, 50),
      ],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.modelId)).toEqual([
      "acme/free-a",
      "acme/free-b",
      "acme/sub-c",
      "acme/payg-d",
    ]);
    expect(category?.qualifyingCount).toBe(4);
    expect("selectedFundingClass" in (category ?? {})).toBe(false);
  });

  test("representative offer prefers an already-paid subscription offer over a cheaper payg offer of the same model", () => {
    const config = mixedConfig();
    const fixture = catalog(
      [model("acme/shared", "Shared")],
      [
        offer("go/shared", "acme/shared", {
          provider: "opencode-go",
          fundingClass: "subscription",
          fundingSourceId: "go",
          price: flatPrice(50),
          allowance: { kind: "per_model_monthly_usd" as const, amount: 100, plan: "go" },
        }),
        offer("payg/shared", "acme/shared", { price: flatPrice(1) }),
      ],
      [score("acme/shared", 60, 60)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.length).toBe(1);
    expect(category?.ranked[0]?.offerId).toBe("go/shared");
    expect(category?.ranked[0]?.fundingClass).toBe("subscription");
  });

  test("alternatives are exact-one-failure near misses, excluding ranked models and two-failure candidates", () => {
    const config = testConfig((value) => {
      value.categories = [
        {
          id: "mixed",
          name: "Mixed",
          intendedUse: "test",
          funding: ["subscription", "payg"],
          selection: "best_score",
          maxResults: 10,
          minScore: 50,
          minSpeed: 40,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: { kind: "absolute", usdPer1mBlended: 10, ratio: null },
        },
      ];
      value.calibration.examples = {};
    });
    const fixture = catalog(
      [
        model("acme/ranked", "Ranked"),
        model("acme/one-fail", "One Fail"),
        model("acme/two-fail", "Two Fail"),
      ],
      [
        offer("payg/ranked", "acme/ranked", { price: flatPrice(1) }),
        offer("go/ranked", "acme/ranked", {
          provider: "opencode-go",
          fundingClass: "subscription",
          fundingSourceId: "go",
          price: flatPrice(1),
          allowance: null,
        }),
        offer("payg/one-fail", "acme/one-fail", { price: flatPrice(1) }),
        offer("payg/two-fail", "acme/two-fail", { price: flatPrice(1) }),
      ],
      [
        score("acme/ranked", 60, 60),
        score("acme/one-fail", 55, 10),
        score("acme/two-fail", 40, 10),
      ],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.modelId)).toEqual(["acme/ranked"]);
    expect(category?.alternatives.length).toBe(1);
    const nearMiss = category?.alternatives[0];
    expect(nearMiss?.entry.modelId).toBe("acme/one-fail");
    expect(nearMiss?.failingDimension).toBe("speed");
    expect(nearMiss?.detail).toContain("below the floor");
    expect(nearMiss?.entry.fundingClass).toBe("payg");
    expect(
      category?.exclusions.some(
        (e) => e.modelId === "acme/two-fail" && e.reason.includes("below the category floor"),
      ),
    ).toBe(true);
  });
});

describe("unknown speed under a positive speed floor", () => {
  function speedFloorConfig(
    selection: "best_score" | "lowest_price" | "fastest",
    funding: Array<"payg" | "free"> = ["payg"],
  ) {
    return testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test",
          funding,
          selection,
          maxResults: 10,
          minScore: null,
          minSpeed: 40,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
    });
  }

  test("unknown speed passes a positive floor and can rank first on score", () => {
    const config = speedFloorConfig("best_score");
    const fixture = catalog(
      [model("acme/unknown", "Unknown"), model("acme/known", "Known")],
      [offer("payg/unknown", "acme/unknown"), offer("payg/known", "acme/known")],
      [score("acme/unknown", 90, null), score("acme/known", 50, 120)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.modelId)).toEqual(["acme/unknown", "acme/known"]);
    const top = category?.ranked[0];
    expect(top?.speed).toBeNull();
    expect(top?.evidence.join("\n")).toContain("unmeasured");
    expect(top?.evidence.join("\n")).toContain("floor was not applied");
  });

  test("a known speed below the floor is still excluded", () => {
    const config = speedFloorConfig("best_score");
    const fixture = catalog(
      [model("acme/slow", "Slow"), model("acme/unknown", "Unknown")],
      [offer("payg/slow", "acme/slow"), offer("payg/unknown", "acme/unknown")],
      [score("acme/slow", 90, 10), score("acme/unknown", 50, null)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.modelId)).toEqual(["acme/unknown"]);
    expect(category?.excludedCount).toBe(1);
    expect(
      category?.exclusions.some(
        (exclusion) =>
          exclusion.modelId === "acme/slow" && exclusion.reason.includes("below the floor"),
      ),
    ).toBe(true);
  });

  test("unknown speed can rank first under lowest_price on price", () => {
    const config = speedFloorConfig("lowest_price");
    const fixture = catalog(
      [model("acme/unknown", "Unknown"), model("acme/known", "Known")],
      [
        offer("payg/unknown", "acme/unknown", {
          price: {
            currency: "USD",
            unit: "per_1m_tokens",
            input: 0.05,
            output: 0.1,
            cacheRead: 0,
            cacheWrite: 0,
          },
        }),
        offer("payg/known", "acme/known"),
      ],
      [score("acme/unknown", 30, null), score("acme/known", 90, 120)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked[0]?.modelId).toBe("acme/unknown");
  });

  test("unknown speed sorts last under fastest", () => {
    const config = speedFloorConfig("fastest");
    const fixture = catalog(
      [model("acme/unknown", "Unknown"), model("acme/fast", "Fast"), model("acme/mid", "Mid")],
      [
        offer("payg/unknown", "acme/unknown"),
        offer("payg/fast", "acme/fast"),
        offer("payg/mid", "acme/mid"),
      ],
      [score("acme/unknown", 90, null), score("acme/fast", 50, 120), score("acme/mid", 60, 60)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.categories[0]?.ranked.map((entry) => entry.modelId)).toEqual([
      "acme/fast",
      "acme/mid",
      "acme/unknown",
    ]);
  });

  test("an unknown-speed candidate ranks in pooled funding order with its speed evidence", () => {
    const config = speedFloorConfig("best_score", ["payg", "free"]);
    const freePrice = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const fixture = catalog(
      [model("acme/known", "Known"), model("acme/unknown", "Unknown")],
      [
        offer("payg/known", "acme/known"),
        offer("free/unknown", "acme/unknown", {
          fundingClass: "free",
          fundingSourceId: "free",
          provider: "opencode",
          price: freePrice,
        }),
      ],
      [score("acme/known", 50, 120), score("acme/unknown", 80, null)],
    );
    const result = evaluateCategories(config, fixture, profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.modelId)).toEqual(["acme/known", "acme/unknown"]);
    const unknown = category?.ranked.find((entry) => entry.modelId === "acme/unknown");
    expect(unknown?.speed).toBeNull();
    expect(unknown?.evidence.join("\n")).toContain("floor was not applied");
  });
});

describe("reasoning variants as standalone entries", () => {
  function variantConfig(overrides: (config: ReturnType<typeof testConfig>) => void = () => {}) {
    return testConfig((value) => {
      value.categories = [
        {
          id: "workhorse",
          name: "Workhorse",
          intendedUse: "test variants",
          funding: ["payg"],
          selection: "best_score",
          maxResults: 10,
          minScore: null,
          minSpeed: 0,
          minContext: null,
          minRateLimitRpm: null,
          features: [],
          excludeTraining: false,
          requireZdr: false,
          deniedRegions: [],
          scoreDelta: null,
          scoreFraction: null,
          costCeiling: null,
        },
      ];
      value.calibration.examples = {};
      overrides(value);
    });
  }

  function terraCatalog(): Catalog {
    return catalog(
      [model("openai/gpt-6.1-terra", "GPT-6.1 Terra")],
      [offer("openrouter/gpt-6.1-terra/openrouter", "openai/gpt-6.1-terra")],
      [
        score("openai/gpt-6.1-terra", 51, 67, "Max, Default Fallback"),
        score("openai/gpt-6.1-terra", 45, 90, null),
        score("openai/gpt-6.1-terra", 30, 150, "Low"),
      ],
    );
  }

  test("variants rank as separate entries sharing one offer price, each with its own score and speed", () => {
    const config = variantConfig();
    const result = evaluateCategories(config, terraCatalog(), profileFor(config));
    const ranked = result.categories[0]?.ranked ?? [];
    expect(ranked.map((entry) => entry.scoreVariant)).toEqual([
      "Max, Default Fallback",
      null,
      "Low",
    ]);
    expect(ranked.map((entry) => entry.modelId)).toEqual([
      "openai/gpt-6.1-terra",
      "openai/gpt-6.1-terra",
      "openai/gpt-6.1-terra",
    ]);
    expect(new Set(ranked.map((entry) => entry.offerId)).size).toBe(1);
    expect(new Set(ranked.map((entry) => entry.price.effective.blended)).size).toBe(1);
    expect(ranked.map((entry) => entry.score)).toEqual([51, 45, 30]);
    expect(ranked.map((entry) => entry.speed)).toEqual([67, 90, 150]);
    expect(ranked[0]?.evidence.join("\n")).toContain('reasoning variant "Max, Default Fallback"');
  });

  test("a null-variant model still produces exactly one unlabelled-suffix entry", () => {
    const fixture = catalog(
      [model("acme/solo", "Solo")],
      [offer("openrouter/solo/openrouter", "acme/solo")],
      [score("acme/solo", 42, 80)],
    );
    const config = variantConfig();
    const result = evaluateCategories(config, fixture, profileFor(config));
    const ranked = result.categories[0]?.ranked ?? [];
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.scoreVariant).toBeNull();
    expect(result.frontier?.scoreVariant).toBeNull();
  });

  test("score-view speed comes from the same variant's rows, never another variant's", () => {
    const fixture = catalog(
      [model("acme/two-speeds", "Two Speeds")],
      [offer("openrouter/two-speeds/openrouter", "acme/two-speeds")],
      [
        score("acme/two-speeds", 60, null, "Max"),
        {
          ...score("acme/two-speeds", 58, 120, "Max"),
          scoreName: "artificial_analysis_coding_index",
          dimension: "coding",
        },
        score("acme/two-speeds", 40, 90, "Low"),
      ],
    );
    const config = variantConfig();
    const result = evaluateCategories(config, fixture, profileFor(config));
    const ranked = result.categories[0]?.ranked ?? [];
    const max = ranked.find((entry) => entry.scoreVariant === "Max");
    const low = ranked.find((entry) => entry.scoreVariant === "Low");
    // Max headline has no speed: falls back to Max's own coding row (120),
    // while Low keeps its own headline speed (90).
    expect(max?.speed).toBe(120);
    expect(low?.speed).toBe(90);
  });

  test("the frontier anchors on the highest-scoring variant entry and names it", () => {
    const fixture = catalog(
      [model("openai/gpt-6.1-terra", "GPT-6.1 Terra"), model("acme/other", "Other")],
      [
        offer("openrouter/gpt-6.1-terra/openrouter", "openai/gpt-6.1-terra"),
        offer("openrouter/other/openrouter", "acme/other"),
      ],
      [
        score("openai/gpt-6.1-terra", 51, 67, "Max, Default Fallback"),
        score("openai/gpt-6.1-terra", 30, 150, "Low"),
        score("acme/other", 50, 80),
      ],
    );
    const config = variantConfig();
    const result = evaluateCategories(config, fixture, profileFor(config));
    expect(result.frontier?.modelId).toBe("openai/gpt-6.1-terra");
    expect(result.frontier?.score).toBe(51);
    expect(result.frontier?.scoreVariant).toBe("Max, Default Fallback");
    // The offer-variant field stays about the price anchor offer.
    expect(result.frontier?.variant).toBeNull();
    expect(result.frontier?.notes.join("\n")).toContain(
      "Reasoning-effort variant: Max, Default Fallback",
    );
  });

  test("closest candidates are per (model, variant)", () => {
    const config = variantConfig((value) => {
      value.categories[0]!.minScore = 40;
    });
    const result = evaluateCategories(config, terraCatalog(), profileFor(config));
    const closest = result.categories[0]?.closest ?? [];
    expect(closest.map((candidate) => candidate.scoreVariant)).toEqual(["Low"]);
    expect(closest[0]?.modelId).toBe("openai/gpt-6.1-terra");
  });

  test("calibration by base model id flags its placed variant entry", () => {
    const config = variantConfig((value) => {
      value.calibration.examples = { workhorse: ["openai/gpt-6.1-terra"] };
    });
    const result = evaluateCategories(config, terraCatalog(), profileFor(config));
    const row = result.calibration.rows.find((item) => item.example === "openai/gpt-6.1-terra");
    expect(row?.placement).toContain("workhorse");
    expect(row?.score).toBe(51);
    expect(row?.scoreVariant).toBe("Max, Default Fallback");
  });

  test("a pinned frontier model anchors on its highest-scoring variant row", () => {
    const config = variantConfig((value) => {
      value.catalog.frontierModel = "openai/gpt-6.1-terra";
    });
    const result = evaluateCategories(config, terraCatalog(), profileFor(config));
    expect(result.frontier?.modelId).toBe("openai/gpt-6.1-terra");
    expect(result.frontier?.pinnedModelId).toBe("openai/gpt-6.1-terra");
    expect(result.frontier?.score).toBe(51);
    expect(result.frontier?.scoreVariant).toBe("Max, Default Fallback");
    expect(result.frontier?.notes.join("\n")).toContain(
      "Frontier benchmark pinned to openai/gpt-6.1-terra.",
    );
  });

  test("pooled ranking keeps one representative entry per (model, variant) across funding classes", () => {
    const freePrice = {
      currency: "USD" as const,
      unit: "per_1m_tokens" as const,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    const fixture = catalog(
      [model("openai/gpt-6.1-terra", "GPT-6.1 Terra")],
      [
        offer("openrouter/gpt-6.1-terra/openrouter", "openai/gpt-6.1-terra"),
        offer("opencode/gpt-6.1-terra/free", "openai/gpt-6.1-terra", {
          fundingClass: "free",
          fundingSourceId: "free",
          provider: "opencode",
          price: freePrice,
        }),
      ],
      [score("openai/gpt-6.1-terra", 51, 67, "Max"), score("openai/gpt-6.1-terra", 30, 150, "Low")],
    );
    const config = variantConfig((value) => {
      value.categories[0]!.funding = ["free", "payg"];
    });
    const result = evaluateCategories(config, fixture, profileFor(config));
    const ranked = result.categories[0]?.ranked ?? [];
    // Pooled representative per (model, variant): funding order picks the
    // free offer for both variants; entries stay separate per variant.
    expect(ranked.map((entry) => entry.scoreVariant)).toEqual(["Max", "Low"]);
    expect(ranked.map((entry) => entry.fundingClass)).toEqual(["free", "free"]);
    expect(new Set(ranked.map((entry) => entry.offerId)).size).toBe(1);
    expect("selectedFundingClass" in (result.categories[0] ?? {})).toBe(false);
  });

  test("near-miss alternatives are per (model, variant)", () => {
    const config = variantConfig((value) => {
      value.categories[0]!.minScore = 40;
    });
    const result = evaluateCategories(config, terraCatalog(), profileFor(config));
    const category = result.categories[0];
    expect(category?.ranked.map((entry) => entry.scoreVariant)).toEqual([
      "Max, Default Fallback",
      null,
    ]);
    const low = category?.alternatives.find(
      (alternative) => alternative.entry.scoreVariant === "Low",
    );
    expect(low?.entry.modelId).toBe("openai/gpt-6.1-terra");
    expect(low?.entry.score).toBe(30);
    expect(low?.failingDimension).toBe("score");
    expect(low?.detail).toContain("below the category floor");
  });
});
