import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../src/config/defaults";
import { effectivePrice, fundingSourceMap, type PricingContext } from "../src/pricing/engine";
import type { CatalogOffer, PriceSchedule, WorkloadProfile, WorkloadShares } from "../src/types";

function profile(
  shares: Partial<WorkloadShares>,
  options: Partial<WorkloadProfile> = {},
): WorkloadProfile {
  const input = shares.input ?? 0;
  const output = shares.output ?? 0;
  const cacheRead = shares.cacheRead ?? 0;
  const cacheWrite = shares.cacheWrite ?? 0;
  return {
    id: "test",
    shares: { input, output, cacheRead, cacheWrite },
    contextP95: options.contextP95 ?? null,
    timeMix: options.timeMix ?? null,
    monthly: options.monthly ?? null,
    provenance: "config",
    assumptions: [],
  };
}

function price(overrides: Partial<PriceSchedule> = {}): PriceSchedule {
  return {
    currency: "USD",
    unit: "per_1m_tokens",
    input: 1,
    output: 2,
    cacheRead: null,
    cacheWrite: null,
    ...overrides,
  };
}

function offer(overrides: Partial<CatalogOffer> = {}): CatalogOffer {
  return {
    id: "test/offer",
    sourceNativeModelId: "acme/model",
    modelId: "acme/model",
    provider: "openrouter",
    fundingSourceId: "openrouter",
    fundingClass: "payg",
    sourceId: "openrouter",
    sourceFetchedAt: "2026-01-02T00:00:00Z",
    fundable: true,
    price: price(),
    allowance: null,
    constraints: {},
    provenance: "api",
    ...overrides,
  };
}

function ctx(config = defaultConfig(), workload = profile({ input: 1 })): PricingContext {
  return { config, profile: workload, fundingSources: fundingSourceMap(config) };
}

function zeroFeeConfig(): ReturnType<typeof defaultConfig> {
  const config = defaultConfig();
  for (const source of config.funding.sources) source.feePercent = 0;
  return config;
}

describe("pay-as-you-go pricing", () => {
  test("applies the configured fee factor", () => {
    const config = defaultConfig();
    config.funding.sources = [
      {
        id: "openrouter",
        type: "payg",
        priority: 0,
        provider: "openrouter",
        providers: [],
        authoritativeSource: null,
        plan: null,
        planPriceUsd: null,
        period: null,
        allowanceSource: null,
        feePercent: 5.5,
      },
    ];
    const result = effectivePrice(
      offer({ price: price({ input: 0.05, output: 0.1, cacheRead: 0, cacheWrite: 0 }) }),
      ctx(config),
    );
    expect(result.effective.input).toBeCloseTo(0.05275, 8);
    expect(result.feePercent).toBe(5.5);
    expect(result.notes.join(" ")).toContain("5.50%");
  });

  test("a zero fee leaves the list price unchanged", () => {
    const config = defaultConfig();
    config.funding.sources = [
      {
        id: "openrouter",
        type: "payg",
        priority: 0,
        provider: "openrouter",
        providers: [],
        authoritativeSource: null,
        plan: null,
        planPriceUsd: null,
        period: null,
        allowanceSource: null,
        feePercent: 0,
      },
    ];
    const result = effectivePrice(
      offer({ price: price({ input: 0.05, output: 0.1, cacheRead: 0, cacheWrite: 0 }) }),
      ctx(config),
    );
    expect(result.effective.input).toBeCloseTo(0.05, 8);
  });
});

describe("subscription pricing", () => {
  test("allocated rate = list × plan price / allowance", () => {
    const result = effectivePrice(
      offer({
        provider: "opencode-go",
        fundingSourceId: "go",
        fundingClass: "subscription",
        price: price({ input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: null }),
        allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
      }),
      ctx(defaultConfig(), profile({ input: 1 })),
    );
    expect(result.effective.input).toBeCloseTo(0.015, 8);
    expect(result.plan.outlay).toBe(10);
    expect(result.sharedAllowance).toBe(true);
    expect(result.exclusiveUse).toBe(true);
    expect(result.notes.join(" ")).toContain("not an incremental bill");
  });

  test("exclusive-use consumption is monthly list usage divided by allowance", () => {
    const result = effectivePrice(
      offer({
        provider: "opencode-go",
        fundingSourceId: "go",
        fundingClass: "subscription",
        price: price({ input: 24.79, output: 0, cacheRead: 0, cacheWrite: 0 }),
        allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
      }),
      ctx(
        defaultConfig(),
        profile(
          { input: 1 },
          {
            monthly: {
              inputTokens: 1_000_000,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        ),
      ),
    );
    expect(result.allowanceConsumption).toBeCloseTo(0.2479, 8);
    expect(result.monthly.listCost).toBeCloseTo(24.79, 6);
    expect(result.plan.outlay).toBe(10);
    expect(result.monthly.effectiveCost).toBe(10);
  });

  test("missing allowance makes the effective price unavailable, not zero", () => {
    const result = effectivePrice(
      offer({
        provider: "opencode-go",
        fundingSourceId: "go",
        fundingClass: "subscription",
        allowance: null,
      }),
      ctx(defaultConfig()),
    );
    expect(result.available).toBe(false);
    expect(result.unavailableReason).toContain("no published per-model monthly allowance");
  });

  test("allowance for a different plan is refused rather than guessed", () => {
    const result = effectivePrice(
      offer({
        provider: "opencode-go",
        fundingSourceId: "go",
        fundingClass: "subscription",
        allowance: { kind: "per_model_monthly_usd", amount: 200, plan: "go-plus" },
      }),
      ctx(defaultConfig()),
    );
    expect(result.available).toBe(false);
    expect(result.unavailableReason).toContain('plan "go-plus"');
  });

  test("consumption above one month is flagged", () => {
    const result = effectivePrice(
      offer({
        provider: "opencode-go",
        fundingSourceId: "go",
        fundingClass: "subscription",
        price: price({ input: 200, output: 0, cacheRead: 0, cacheWrite: 0 }),
        allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
      }),
      ctx(
        defaultConfig(),
        profile(
          { input: 1 },
          {
            monthly: {
              inputTokens: 1_000_000,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        ),
      ),
    );
    expect(result.allowanceConsumption).toBeCloseTo(2, 6);
    expect(result.notes.join(" ")).toContain("exceeds the monthly allowance");
  });
});

describe("cache fallbacks", () => {
  test("cache-read fallback defaults to 10% of input and flags the estimate", () => {
    const result = effectivePrice(
      offer({ price: price({ input: 1, output: 2, cacheRead: null, cacheWrite: 0 }) }),
      ctx(zeroFeeConfig(), profile({ cacheRead: 1 })),
    );
    expect(result.effective.cacheRead).toBeCloseTo(0.1, 8);
    expect(result.estimate).toBe(true);
    expect(result.cacheFallbacks[0]?.policy).toBe("fraction");
    expect(result.cacheFallbacks[0]?.direction).toContain("10.00% of input");
  });

  test("cache-write fallback defaults to the input price", () => {
    const result = effectivePrice(
      offer({ price: price({ input: 2, output: 3, cacheRead: 0, cacheWrite: null }) }),
      ctx(zeroFeeConfig(), profile({ cacheWrite: 1 })),
    );
    expect(result.effective.cacheWrite).toBeCloseTo(2, 8);
    expect(result.cacheFallbacks[0]?.policy).toBe("input");
    expect(result.cacheFallbacks[0]?.direction).toContain("actual may be higher");
  });

  test("exclude policy makes the offer unavailable for cost ranking", () => {
    const config = zeroFeeConfig();
    config.pricing.cacheReadUnknown = "exclude";
    const result = effectivePrice(
      offer({ price: price({ input: 1, output: 2, cacheRead: null, cacheWrite: 0 }) }),
      ctx(config, profile({ cacheRead: 0.5, input: 0.5 })),
    );
    expect(result.available).toBe(false);
    expect(result.unavailableReason).toContain("exclude");
  });

  test("a missing cache class with zero share is not an estimate", () => {
    const result = effectivePrice(
      offer({ price: price({ input: 1, output: 2, cacheRead: null, cacheWrite: null }) }),
      ctx(zeroFeeConfig(), profile({ input: 0.5, output: 0.5 })),
    );
    expect(result.available).toBe(true);
    expect(result.estimate).toBe(false);
    expect(result.cacheFallbacks.length).toBe(0);
  });

  test("manual fallback uses the configured value", () => {
    const config = zeroFeeConfig();
    config.pricing.cacheReadUnknown = "manual";
    config.pricing.cacheReadManual = 0.03;
    const result = effectivePrice(
      offer({ price: price({ input: 1, output: 2, cacheRead: null, cacheWrite: 0 }) }),
      ctx(config, profile({ cacheRead: 1 })),
    );
    expect(result.effective.cacheRead).toBeCloseTo(0.03, 8);
    expect(result.cacheFallbacks[0]?.policy).toBe("manual");
  });
});

describe("context tiers and time multipliers", () => {
  const tiered = price({
    input: 0.1,
    output: 0.4,
    cacheRead: 0.01,
    cacheWrite: 0.1,
    contextTiers: [
      { aboveContextTokens: 100000, input: 0.2, output: 0.8, cacheRead: 0.02, cacheWrite: 0.2 },
    ],
  });

  test("selects the tier matching context p95 and reports both prices", () => {
    const result = effectivePrice(
      offer({ price: tiered }),
      ctx(defaultConfig(), profile({ input: 1 }, { contextP95: 150000 })),
    );
    expect(result.list.input).toBeCloseTo(0.2, 8);
    expect(result.contextTier.aboveContextTokens).toBe(100000);
    expect(result.notes.join(" ")).toContain("Context tier above 100,000");
  });

  test("uses the base tier below the threshold", () => {
    const result = effectivePrice(
      offer({ price: tiered }),
      ctx(defaultConfig(), profile({ input: 1 }, { contextP95: 50000 })),
    );
    expect(result.list.input).toBeCloseTo(0.1, 8);
    expect(result.contextTier.aboveContextTokens).toBeNull();
  });

  test("flags context above the largest published tier", () => {
    const result = effectivePrice(
      offer({ price: tiered }),
      ctx(defaultConfig(), profile({ input: 1 }, { contextP95: 250000 })),
    );
    expect(result.contextTier.assumedAboveLargest).toBe(true);
    expect(result.notes.join(" ")).toContain("above the largest published tier");
  });

  test("weights time-of-day multipliers by the configured peak share and reports the peak", () => {
    const result = effectivePrice(
      offer({
        price: price({
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          timeMultipliers: [{ when: "peak", factor: 2 }],
        }),
      }),
      ctx(defaultConfig(), profile({ input: 1 }, { timeMix: { peakShare: 0.5 } })),
    );
    expect(result.time.peakFactor).toBe(2);
    expect(result.time.weightedFactor).toBeCloseTo(1.5, 8);
    expect(result.list.input).toBeCloseTo(1.5, 8);
  });
});

describe("workload blending", () => {
  test("computes the blend from configured shares and prices", () => {
    const result = effectivePrice(
      offer({ price: price({ input: 1, output: 3, cacheRead: 0.2, cacheWrite: 0.5 }) }),
      ctx(defaultConfig(), profile({ input: 0.5, output: 0.5, cacheRead: 0, cacheWrite: 0 })),
    );
    expect(result.list.blended).toBeCloseTo(2, 8);
  });

  test("free funding produces a zero effective price and no allowance", () => {
    const result = effectivePrice(
      offer({
        fundingClass: "free",
        fundingSourceId: "free",
        price: price({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
      }),
      ctx(defaultConfig(), profile({ input: 1 })),
    );
    expect(result.available).toBe(true);
    expect(result.effective.blended).toBe(0);
    expect(result.plan.outlay).toBeNull();
    expect(result.notes.join(" ")).toContain("Free offer");
  });

  test("deterministic output for identical inputs", () => {
    const config = defaultConfig();
    const workload = profile({ input: 0.2, cacheRead: 0.8 });
    const first = effectivePrice(offer(), ctx(config, workload));
    const second = effectivePrice(offer(), ctx(config, workload));
    expect(second).toEqual(first);
  });
});
