import { describe, expect, test } from "bun:test";
import { artificialAnalysisAdapter } from "../src/sources/artificial-analysis";
import { manualAdapter } from "../src/sources/manual";
import { modelsDevAdapter } from "../src/sources/modelsdev";
import { openCodeGoAdapter } from "../src/sources/opencode-go";
import { openRouterAdapter } from "../src/sources/openrouter";
import type { FetchContext, NormalizeContext } from "../src/sources/types";
import type { RawSnapshot } from "../src/types";
import { fixedClock, readFixtureJson, testConfig } from "./helpers";

function snapshot(
  sourceId: string,
  body: unknown,
  fetchedAt = "2026-01-02T00:00:00Z",
): RawSnapshot {
  return {
    schemaVersion: 1,
    sourceId,
    url: `fixture://${sourceId}`,
    fetchedAt,
    contentHash: `sha256:fixture-${sourceId}`,
    contentType: "application/json",
    body,
  };
}

function normalizeContext(config = testConfig()): NormalizeContext {
  return {
    sourceId: "test-source",
    sourceKind: "test",
    fetchedAt: "2026-01-02T00:00:00Z",
    config,
    secrets: {},
  };
}

describe("models.dev adapter", () => {
  test("normalizes providers, models, prices, tiers, and free offers", async () => {
    const data = await modelsDevAdapter.normalize(
      snapshot("modelsdev", readFixtureJson("modelsdev", "api.json")),
      normalizeContext(),
    );
    expect(data.models.length).toBe(5);
    expect(data.offers.length).toBe(5);
    const paid = data.models.find((model) => model.sourceNativeId === "opencode/paid-model");
    expect(paid?.canonicalId).toBe("acme/paid-model");
    expect(paid?.contextWindow).toBe(200000);
    const paidOffer = data.offers.find(
      (offer) => offer.sourceNativeModelId === "opencode/paid-model",
    );
    expect(paidOffer?.price.input).toBe(0.1);
    expect(paidOffer?.price.cacheRead).toBe(0.01);
    expect(paidOffer?.price.contextTiers?.[0]?.aboveContextTokens).toBe(100000);
    const freeOffer = data.offers.find(
      (offer) => offer.sourceNativeModelId === "opencode/free-model",
    );
    expect(freeOffer?.price.input).toBe(0);
    expect(freeOffer?.price.output).toBe(0);
  });

  test("recognizes a -free native id as a free variant", async () => {
    const data = await modelsDevAdapter.normalize(
      snapshot("modelsdev", {
        opencode: {
          id: "opencode",
          name: "OpenCode",
          models: {
            "acme-model-free": {
              id: "acme-model-free",
              name: "Acme Free",
              cost: { input: 0, output: 0 },
              canonical_model_id: "acme/model",
            },
          },
        },
      }),
      normalizeContext(),
    );
    expect(data.offers[0]?.variant).toBe("free");
  });

  test("skips malformed records with warnings instead of crashing", async () => {
    const data = await modelsDevAdapter.normalize(
      snapshot("modelsdev", {
        broken: { models: { bad: null } },
        ok: {
          id: "ok",
          name: "OK",
          models: { model: { id: "model", name: "Model", cost: { input: 1, output: 2 } } },
        },
      }),
      normalizeContext(),
    );
    expect(data.models.length).toBe(1);
    expect(data.offers.length).toBe(1);
    expect(data.warnings.length).toBeGreaterThan(0);
  });
});

describe("OpenRouter adapter", () => {
  test("converts per-token strings, cache prices, variants, and capabilities", async () => {
    const data = await openRouterAdapter.normalize(
      snapshot("openrouter", readFixtureJson("openrouter", "models.json")),
      normalizeContext(),
    );
    expect(data.models.length).toBe(3);
    const go = data.models.find((model) => model.sourceNativeId === "acme/go-model");
    expect(go?.canonicalId).toBe("acme/go-model");
    expect(go?.capabilities?.tools).toBe(true);
    const free = data.models.find((model) => model.sourceNativeId === "acme/free-model:free");
    expect(free?.canonicalId).toBe("acme/free-model");
    const offer = data.offers.find((item) => item.sourceNativeModelId === "acme/go-model");
    expect(offer?.price.input).toBeCloseTo(0.2, 8);
    expect(offer?.price.output).toBeCloseTo(0.8, 8);
    expect(offer?.price.cacheRead).toBeCloseTo(0.02, 8);
  });
});

describe("OpenCode Go adapter", () => {
  test("reads plan-specific allowances, tiers, cache writes, and multipliers", async () => {
    const data = await openCodeGoAdapter.normalize(
      snapshot("opencode-go", readFixtureJson("opencode-go", "models.json")),
      normalizeContext(),
    );
    expect(data.models.length).toBe(3);
    const go = data.offers.find((offer) => offer.sourceNativeModelId === "go-model");
    expect(go?.allowance?.amount).toBe(100);
    expect(go?.allowance?.plan).toBe("go");
    expect(go?.fundingSourceId).toBe("go");
    const tier = data.offers.find((offer) => offer.sourceNativeModelId === "tier-model");
    expect(tier?.allowance?.amount).toBe(50);
    expect(tier?.price.input).toBe(0.1);
    expect(tier?.price.cacheWrite).toBe(0.2);
    expect(tier?.price.contextTiers?.[0]?.aboveContextTokens).toBe(100000);
    expect(tier?.price.contextTiers?.[0]?.input).toBe(0.2);
    expect(tier?.price.timeMultipliers?.[0]?.factor).toBe(2);
    expect(tier?.constraints?.zdr).toBe(true);
  });
});

describe("Artificial Analysis adapter", () => {
  test("fetches every page and normalizes headline and specialist scores", async () => {
    const pages: Record<string, unknown> = {
      "https://aa.test/models?page=1": readFixtureJson("artificial-analysis", "page1.json"),
      "https://aa.test/models?page=2": readFixtureJson("artificial-analysis", "page2.json"),
    };
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      return new Response(JSON.stringify(pages[url]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const ctx: FetchContext = {
      url: "https://aa.test/models",
      timeoutMs: 1000,
      retries: 0,
      userAgent: "cleverfit/test",
      fetchImpl,
      clock: fixedClock(),
      apiKey: "test-key",
    };
    const snap = await artificialAnalysisAdapter.fetch(ctx);
    expect(calls.length).toBe(2);
    const data = await artificialAnalysisAdapter.normalize(snap, normalizeContext());
    expect(
      data.scores.filter((score) => score.scoreName === "artificial_analysis_intelligence_index")
        .length,
    ).toBe(4);
    expect(data.scores.some((score) => score.dimension === "finance_and_accounting")).toBe(true);
    expect(
      data.warnings.some(
        (warning) => warning.kind === "null-index" && warning.detail.includes("across 2 page(s)"),
      ),
    ).toBe(true);
    const go = data.scores.find(
      (score) =>
        score.displayName === "Go Model" &&
        score.scoreName === "artificial_analysis_intelligence_index",
    );
    expect(go?.score).toBe(45);
    expect(go?.speedTokensPerSecond).toBe(80);
  });

  test("reads headline speed from performance_v3, preferring it over the legacy median", async () => {
    const model = (extra: Record<string, unknown>) => ({
      id: "aa-v3",
      name: "V3 Model",
      slug: "v3-model",
      evaluations: {
        artificial_analysis_intelligence_index: 50,
        artificial_analysis_coding_index: null,
        artificial_analysis_finance_and_accounting_index: 40,
      },
      ...extra,
    });
    const data = await artificialAnalysisAdapter.normalize(
      snapshot("artificial-analysis", {
        pages: [
          {
            data: [
              model({
                performance: { median_output_tokens_per_second: 80 },
                performance_v3: { mean_output_tokens_per_second: 62 },
              }),
            ],
          },
        ],
      }),
      normalizeContext(),
    );
    const headline = data.scores.find(
      (score) => score.scoreName === "artificial_analysis_intelligence_index",
    );
    expect(headline?.speedTokensPerSecond).toBe(62);
    const specialist = data.scores.find(
      (score) => score.scoreName === "artificial_analysis_finance_and_accounting_index",
    );
    expect(specialist?.speedTokensPerSecond).toBeNull();
  });

  test("falls back to the legacy performance median for stored snapshots without performance_v3", async () => {
    const data = await artificialAnalysisAdapter.normalize(
      snapshot("artificial-analysis", {
        pages: [
          {
            data: [
              {
                id: "aa-legacy",
                name: "Legacy Model",
                slug: "legacy-model",
                evaluations: { artificial_analysis_intelligence_index: 50 },
                performance: { median_output_tokens_per_second: 80 },
              },
              {
                id: "aa-legacy-null-v3",
                name: "Legacy Null V3 Model",
                slug: "legacy-null-v3-model",
                evaluations: { artificial_analysis_intelligence_index: 50 },
                performance_v3: null,
                performance: { median_output_tokens_per_second: 71 },
              },
            ],
          },
        ],
      }),
      normalizeContext(),
    );
    expect(data.scores.find((score) => score.slug === "legacy-model")?.speedTokensPerSecond).toBe(
      80,
    );
    expect(
      data.scores.find((score) => score.slug === "legacy-null-v3-model")?.speedTokensPerSecond,
    ).toBe(71);
  });

  test("keeps speed null, never zero, when performance_v3 and legacy performance carry no speed", async () => {
    const entry = (id: string, extra: Record<string, unknown>) => ({
      id,
      name: `Model ${id}`,
      slug: id,
      evaluations: { artificial_analysis_intelligence_index: 50 },
      ...extra,
    });
    const data = await artificialAnalysisAdapter.normalize(
      snapshot("artificial-analysis", {
        pages: [
          {
            data: [
              entry("null-fields", {
                performance_v3: { mean_output_tokens_per_second: null },
                performance: { median_output_tokens_per_second: null },
              }),
              entry("null-v3-only", { performance_v3: null }),
              entry("no-performance", {}),
            ],
          },
        ],
      }),
      normalizeContext(),
    );
    const headline = data.scores.filter(
      (score) => score.scoreName === "artificial_analysis_intelligence_index",
    );
    expect(headline.length).toBe(3);
    expect(headline.every((score) => score.speedTokensPerSecond === null)).toBe(true);
  });

  test("requires an API key instead of inventing scores", async () => {
    const ctx: FetchContext = {
      url: "https://aa.test/models",
      timeoutMs: 1000,
      retries: 0,
      userAgent: "cleverfit/test",
      clock: fixedClock(),
    };
    await expect(artificialAnalysisAdapter.fetch(ctx)).rejects.toThrow(/API key/);
  });
});

describe("malformed source records", () => {
  test("OpenRouter skips invalid entries and warns", async () => {
    const data = await openRouterAdapter.normalize(
      snapshot("openrouter", {
        data: [null, { id: "x" }, { id: "y", pricing: { prompt: "bad", completion: "1" } }],
      }),
      normalizeContext(),
    );
    expect(data.models.length).toBe(2);
    expect(data.offers.length).toBe(0);
    expect(data.warnings.length).toBeGreaterThanOrEqual(2);
  });

  test("OpenCode Go skips entries without a usable cost schedule", async () => {
    const data = await openCodeGoAdapter.normalize(
      snapshot("opencode-go", {
        data: [null, { id: "x" }, { id: "y", cost: { text: {} } }],
      }),
      normalizeContext(),
    );
    expect(data.models.length).toBe(2);
    expect(data.offers.length).toBe(0);
    expect(data.warnings.length).toBeGreaterThanOrEqual(2);
  });

  test("Artificial Analysis skips malformed pages and model entries", async () => {
    const data = await artificialAnalysisAdapter.normalize(
      snapshot("artificial-analysis", {
        pages: [{ data: [null, { name: null }] }, { nope: true }],
      }),
      normalizeContext(),
    );
    expect(data.scores.length).toBe(0);
    expect(data.warnings.length).toBeGreaterThanOrEqual(2);
  });
});

describe("manual adapter", () => {
  test("uses configured models, offers, and scores with manual provenance", async () => {
    const config = testConfig((value) => {
      value.manual.models = [
        {
          id: "acme/custom",
          name: "Custom",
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
          modelId: "acme/custom",
          provider: "acme",
          fundingSourceId: "go",
          currency: "USD",
          unit: "per_1m_tokens",
          input: 1,
          output: 2,
          cacheRead: 0.1,
          cacheWrite: null,
          contextTiers: [],
          timeMultipliers: [],
          allowance: { kind: "per_model_monthly_usd", amount: 50, plan: "go" },
          constraints: { training: false, zdr: true },
        },
      ];
      value.manual.scores = [
        {
          modelId: "acme/custom",
          scoreName: "artificial_analysis_intelligence_index",
          dimension: "headline",
          score: 41,
          speedTokensPerSecond: 70,
          fetchedAt: null,
        },
      ];
    });
    const data = await manualAdapter.normalize(
      snapshot("manual", { manual: true }),
      normalizeContext(config),
    );
    expect(data.models[0]?.canonicalId).toBe("acme/custom");
    expect(data.offers[0]?.provenance).toBe("manual");
    expect(data.offers[0]?.allowance?.amount).toBe(50);
    expect(data.scores[0]?.score).toBe(41);
  });
});
