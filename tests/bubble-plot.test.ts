import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../src/config/defaults";
import type { CleverfitConfig } from "../src/config/types";
import {
  BUBBLE_PLOT_FILENAME,
  type BubblePlotData,
  type BubblePoint,
  bubblePlotAltText,
  bubblePlotCaption,
  buildBubblePlotData,
  canonicalLabCasing,
  computeParetoFrontier,
  computePriceScale,
  contrastRatio,
  darkenForContrast,
  deriveLab,
  HEADLINE_SCORE_NAME,
  labGroupKey,
  log10ToPrice,
  niceStep,
  priceScaleValue,
  radiusForSpeed,
  renderBubblePlotSvg,
  shortenModelLabel,
  UNKNOWN_SPEED_RADIUS_PX,
  xmlEscape,
} from "../src/report/bubble-plot";
import type {
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  PriceSchedule,
  WorkloadProfile,
} from "../src/types";
import { modelVariantKey } from "../src/util/text";
import { testConfig } from "./helpers";

const FETCHED = "2026-01-02T00:00:00Z";

function profile(): WorkloadProfile {
  // Input-only shares make the blended price hand-computable: it is the
  // effective input price, with no cache fallbacks involved.
  return {
    id: "test",
    shares: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 },
    provenance: "config",
  };
}

function model(id: string, name = id): CatalogModel {
  return { id, name, aliases: [], sourceIds: [] };
}

function price(input: number): PriceSchedule {
  return {
    currency: "USD",
    unit: "per_1m_tokens",
    input,
    output: input * 2,
    cacheRead: input / 10,
    cacheWrite: input,
  };
}

function offer(
  partial: Partial<CatalogOffer> &
    Pick<
      CatalogOffer,
      "id" | "modelId" | "provider" | "fundingSourceId" | "fundingClass" | "price"
    >,
): CatalogOffer {
  return {
    sourceNativeModelId: partial.modelId,
    sourceId: partial.provider,
    sourceFetchedAt: FETCHED,
    fundable: true,
    allowance: null,
    constraints: {},
    provenance: "api",
    ...partial,
  };
}

function score(
  partial: Partial<CatalogScore> & Pick<CatalogScore, "modelId" | "scoreName" | "score">,
): CatalogScore {
  return {
    source: "artificial-analysis",
    dimension: "headline",
    speedTokensPerSecond: null,
    fetchedAt: FETCHED,
    provenance: "api",
    ...partial,
  };
}

function headline(
  modelId: string,
  value: number,
  speed: number | null = null,
  variant: string | null = null,
): CatalogScore {
  return score({
    modelId,
    scoreName: HEADLINE_SCORE_NAME,
    score: value,
    speedTokensPerSecond: speed,
    variant,
  });
}

function catalog(parts: {
  models: CatalogModel[];
  offers?: CatalogOffer[];
  scores?: CatalogScore[];
}): Catalog {
  const offers = parts.offers ?? [];
  const scores = parts.scores ?? [];
  return {
    schemaVersion: 1,
    generatedAt: FETCHED,
    sources: [],
    models: parts.models,
    offers,
    excludedOffers: [],
    scores,
    unresolved: [],
    unmatchedBenchmarks: [],
    warnings: [],
    counts: {
      models: parts.models.length,
      offers: offers.length,
      fundableOffers: offers.filter((entry) => entry.fundable).length,
      referenceOnlyOffers: offers.filter((entry) => !entry.fundable).length,
      excludedOffers: 0,
      scores: scores.length,
      unresolved: 0,
      unscoredModels: 0,
    },
  };
}

function paygOffer(id: string, modelId: string, input: number): CatalogOffer {
  return offer({
    id,
    modelId,
    provider: "openrouter",
    fundingSourceId: "openrouter",
    fundingClass: "payg",
    price: price(input),
  });
}

function build(
  cat: Catalog,
  config: CleverfitConfig = testConfig(),
  labeledModelIds?: string[],
): BubblePlotData {
  return buildBubblePlotData({ config, catalog: cat, profile: profile(), labeledModelIds });
}

describe("bubble scale math", () => {
  test("bubble area is proportional to speed (radius grows with sqrt)", () => {
    expect(radiusForSpeed(25)).toBe(10);
    expect(radiusForSpeed(100)).toBe(20);
    expect(radiusForSpeed(400)).toBe(40);
    const area = (speed: number) => Math.PI * radiusForSpeed(speed) ** 2;
    expect(area(400) / area(100)).toBeCloseTo(4, 10);
    expect(area(100) / area(25)).toBeCloseTo(4, 10);
  });

  test("non-positive or non-finite speed has no known radius", () => {
    expect(radiusForSpeed(0)).toBe(0);
    expect(radiusForSpeed(-10)).toBe(0);
    expect(radiusForSpeed(Number.NaN)).toBe(0);
    expect(radiusForSpeed(Number.POSITIVE_INFINITY)).toBe(0);
  });

  test("log10 price scale: equal ratios are equal distances, round-trips, and $0 has no position", () => {
    expect(priceScaleValue(0.1)).toBeCloseTo(-1, 12);
    expect(priceScaleValue(1)).toBeCloseTo(0, 12);
    expect(priceScaleValue(10)).toBeCloseTo(1, 12);
    expect(priceScaleValue(100)).toBeCloseTo(2, 12);
    // A 10x step always spans exactly one log10 unit, wherever it starts.
    expect(priceScaleValue(1) - priceScaleValue(0.1)).toBeCloseTo(1, 12);
    expect(priceScaleValue(10) - priceScaleValue(1)).toBeCloseTo(1, 12);
    expect(priceScaleValue(100) - priceScaleValue(10)).toBeCloseTo(1, 12);
    expect(priceScaleValue(2) - priceScaleValue(0.2)).toBeCloseTo(1, 12);
    for (const value of [0.0031, 0.02, 0.5, 2.5, 15, 250]) {
      expect(log10ToPrice(priceScaleValue(value))).toBeCloseTo(value, 8);
    }
    expect(priceScaleValue(0)).toBeNaN();
    expect(priceScaleValue(-3)).toBeNaN();
    expect(priceScaleValue(Number.NaN)).toBeNaN();
    expect(priceScaleValue(Number.POSITIVE_INFINITY)).toBeNaN();
  });

  test("price axis ticks are true 1/2/5 prices anchored on powers of ten, never $0", () => {
    const ticksOf = (prices: number[]) =>
      computePriceScale(prices.map((priceUsdPer1m) => ({ priceUsdPer1m }))).ticks.map((tick) =>
        tick.toPrecision(6),
      );
    expect(ticksOf([0.1055, 10.55])).toEqual(
      [
        "0.100000",
        "0.200000",
        "0.500000",
        "1.00000",
        "2.00000",
        "5.00000",
        "10.0000",
        "20.0000",
        "50.0000",
        "100.000",
      ].map((v) => Number(v).toPrecision(6)),
    );
    expect(ticksOf([])).toEqual([0.1, 0.2, 0.5, 1, 2, 5, 10].map((v) => v.toPrecision(6)));
    expect(ticksOf([1])).toEqual([1, 2, 5, 10].map((v) => v.toPrecision(6)));
    for (const tick of computePriceScale([{ priceUsdPer1m: 0.1055 }, { priceUsdPer1m: 10.55 }])
      .ticks) {
      expect(tick).toBeGreaterThan(0);
      // Mantissa is 1, 2, or 5 in some decade.
      const mantissa = tick / 10 ** Math.floor(Math.log10(tick));
      expect([1, 2, 5]).toContain(Number(mantissa.toPrecision(6)));
    }
  });

  test("niceStep follows the 1/2/5 series", () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(3, 5)).toBe(0.5);
    expect(niceStep(0.0877, 5)).toBe(0.02);
    expect(niceStep(0)).toBe(1);
  });
});

describe("bubble data builder", () => {
  test("one bubble per model using paid funding order, then lowest price, then offer id (free offers excluded)", () => {
    const free = offer({
      id: "opencode/free-x/free",
      modelId: "acme/multi",
      provider: "opencode",
      fundingSourceId: "free",
      fundingClass: "free",
      price: price(0.9),
    });
    const subscription = offer({
      id: "opencode-go/multi/go",
      modelId: "acme/multi",
      provider: "opencode-go",
      fundingSourceId: "go",
      fundingClass: "subscription",
      price: price(0.2),
      allowance: { kind: "per_model_monthly_usd", amount: 10, plan: "go" },
    });
    const paygCheap = paygOffer("openrouter/multi/openrouter", "acme/multi", 0.01);
    const paygTie = paygOffer("aaa/multi/openrouter", "acme/multi", 0.01);
    const cat = catalog({
      models: [model("acme/multi", "Multi")],
      offers: [paygCheap, subscription, paygTie, free],
      scores: [headline("acme/multi", 42, 100)],
    });
    const data = build(cat);
    expect(data.points).toHaveLength(1);
    // Free offerings are excluded from the plot: the best *paid* fundable
    // offer wins, by funding order (subscription before payg) then price.
    expect(data.points[0]?.offerId).toBe("opencode-go/multi/go");
    expect(data.points[0]?.fundingClass).toBe("subscription");
    // Subscription effective input price: $0.20 list x $10 plan / $10 allowance.
    expect(data.points[0]?.priceUsdPer1m).toBeCloseTo(0.2, 10);
    expect(data.points[0]?.score).toBe(42);
    expect(data.points[0]?.speed).toBe(100);
    expect(data.points[0]?.radiusPx).toBe(20);
  });

  test("a per-category rank_by_funding opt-out does not move bubbles", () => {
    const cat = catalog({
      models: [model("acme/multi", "Multi"), model("acme/other", "Other")],
      offers: [
        offer({
          id: "opencode-go/multi/go",
          modelId: "acme/multi",
          provider: "opencode-go",
          fundingSourceId: "go",
          fundingClass: "subscription",
          price: price(0.2),
          allowance: { kind: "per_model_monthly_usd", amount: 10, plan: "go" },
        }),
        paygOffer("openrouter/multi/openrouter", "acme/multi", 0.01),
        paygOffer("openrouter/other/openrouter", "acme/other", 1),
      ],
      scores: [headline("acme/multi", 42, 100), headline("acme/other", 30, 25)],
    });
    const enabled = testConfig((value) => {
      for (const category of value.categories) category.rankByFunding = true;
    });
    const optedOut = testConfig((value) => {
      for (const category of value.categories) category.rankByFunding = false;
    });
    const enabledData = build(cat, enabled);
    const optedOutData = build(cat, optedOut);
    // Positions and the selected paid offer stay on the global funding order;
    // a category opt-out changes category ranking, never bubble placement.
    expect(optedOutData.points).toEqual(enabledData.points);
    expect(renderBubblePlotSvg(optedOutData)).toBe(renderBubblePlotSvg(enabledData));
  });

  test("within one funding class the lowest effective price wins", () => {
    const cat = catalog({
      models: [model("acme/two")],
      offers: [
        paygOffer("openrouter/two/openrouter", "acme/two", 2),
        paygOffer("aaa/two/openrouter", "acme/two", 1),
      ],
      scores: [headline("acme/two", 30, 25)],
    });
    const data = build(cat);
    expect(data.points).toHaveLength(1);
    expect(data.points[0]?.offerId).toBe("aaa/two/openrouter");
    // OpenRouter PAYG adds the configured 5.5% fee: $1.00 input -> $1.055 blended.
    expect(data.points[0]?.priceUsdPer1m).toBeCloseTo(1.055, 10);
  });

  test("null headline, missing fundable offer, and unavailable price are omitted and counted", () => {
    const unavailableSub = offer({
      id: "opencode-go/broken/go",
      modelId: "acme/broken",
      provider: "opencode-go",
      fundingSourceId: "go",
      fundingClass: "subscription",
      price: price(0.5),
      // No allowance: the subscription effective price is unavailable.
    });
    const referenceOnly = offer({
      id: "other/ref/reference",
      modelId: "acme/ref",
      provider: "other",
      fundingSourceId: null,
      fundingClass: null,
      price: price(0.5),
      fundable: false,
    });
    const cat = catalog({
      models: [
        model("acme/no-headline"),
        model("acme/ref"),
        model("acme/broken"),
        model("acme/ok"),
      ],
      offers: [
        paygOffer("openrouter/no-headline/openrouter", "acme/no-headline", 1),
        referenceOnly,
        unavailableSub,
        paygOffer("openrouter/ok/openrouter", "acme/ok", 1),
      ],
      scores: [
        score({
          modelId: "acme/no-headline",
          scoreName: "artificial_analysis_coding_index",
          dimension: "coding",
          score: 88,
          speedTokensPerSecond: 200,
        }),
        headline("acme/ref", 50, 90),
        headline("acme/broken", 55, 80),
        headline("acme/ok", 60, 70),
      ],
    });
    const data = build(cat);
    expect(data.points.map((point) => point.modelId)).toEqual(["acme/ok"]);
    expect(data.totalModels).toBe(4);
    expect(data.omittedNoHeadlineScore).toBe(1);
    expect(data.omittedNoFundableOffer).toBe(1);
    expect(data.omittedFreeOnlyModels).toBe(0);
    expect(data.omittedNoAvailablePrice).toBe(1);
    const caption = bubblePlotCaption(data);
    expect(caption).toContain("1 plotted of 4 model-variant points from 4 catalog models");
    expect(caption).toContain("1 with no headline AA Intelligence Index score");
    expect(caption).toContain("1 with a headline score but no fundable offer");
    expect(caption).toContain(
      "1 with paid fundable offers but no available positive effective price",
    );
    expect(caption).toContain("0 with a headline score but only free fundable offers");
  });

  test("free-only models are omitted and counted separately; a paid $0 offer is an unavailable-price omission", () => {
    const freeOffer = (id: string, modelId: string) =>
      offer({
        id,
        modelId,
        provider: "opencode",
        fundingSourceId: "free",
        fundingClass: "free",
        price: price(0.4),
      });
    const unavailableSub = offer({
      id: "opencode-go/freeplus/go",
      modelId: "acme/free-plus-unavailable",
      provider: "opencode-go",
      fundingSourceId: "go",
      fundingClass: "subscription",
      price: price(0.5),
      // No allowance: the paid effective price is unavailable.
    });
    const cat = catalog({
      models: [
        model("acme/free-only", "Free Only"),
        model("acme/free-plus-zero", "Free Plus Zero"),
        model("acme/free-plus-unavailable", "Free Plus Unavailable"),
        model("acme/ok-paid", "OK Paid"),
      ],
      offers: [
        freeOffer("opencode/free-only/free", "acme/free-only"),
        freeOffer("opencode/free-plus-zero/free", "acme/free-plus-zero"),
        paygOffer("openrouter/free-plus-zero/openrouter", "acme/free-plus-zero", 0),
        freeOffer("opencode/free-plus-unavailable/free", "acme/free-plus-unavailable"),
        unavailableSub,
        freeOffer("opencode/ok-paid/free", "acme/ok-paid"),
        paygOffer("openrouter/ok-paid/openrouter", "acme/ok-paid", 1),
      ],
      scores: [
        headline("acme/free-only", 50, 25),
        headline("acme/free-plus-zero", 50, 25),
        headline("acme/free-plus-unavailable", 50, 25),
        headline("acme/ok-paid", 50, 25),
      ],
    });
    const data = build(cat);
    expect(data.points.map((point) => point.modelId)).toEqual(["acme/ok-paid"]);
    expect(data.points[0]?.fundingClass).toBe("payg");
    expect(data.totalModels).toBe(4);
    expect(data.omittedFreeOnlyModels).toBe(1);
    // Models that DO have a paid fundable offer, but no positive available
    // paid price ($0, or an unavailable subscription price), are not free-only.
    expect(data.omittedNoAvailablePrice).toBe(2);
    expect(data.omittedNoHeadlineScore).toBe(0);
    expect(data.omittedNoFundableOffer).toBe(0);
    const accounted =
      data.points.length +
      data.omittedNoHeadlineScore +
      data.omittedNoFundableOffer +
      data.omittedFreeOnlyModels +
      data.omittedNoAvailablePrice;
    expect(accounted).toBe(data.totalModelVariants);
    expect(data.totalModelVariants).toBe(data.totalModels);
    const caption = bubblePlotCaption(data);
    expect(caption).toContain(
      "1 with a headline score but only free fundable offers (free offerings are excluded from this plot)",
    );
    expect(caption).toContain("selected best paid fundable offer");
    expect(caption).toContain(
      "(x, log scale; tick labels are true prices; the best paid offer is shared by all variants of a model)",
    );
    expect(bubblePlotAltText(data)).toContain("1 model-variant points plotted, 3 omitted");
  });

  test("unknown speed is plotted hollow, and speed falls back like the tables", () => {
    const cat = catalog({
      models: [model("acme/no-speed"), model("acme/fallback-speed"), model("acme/bad-speed")],
      offers: [
        paygOffer("openrouter/no-speed/openrouter", "acme/no-speed", 1),
        paygOffer("openrouter/fallback-speed/openrouter", "acme/fallback-speed", 1),
        paygOffer("openrouter/bad-speed/openrouter", "acme/bad-speed", 1),
      ],
      scores: [
        headline("acme/no-speed", 40, null),
        headline("acme/fallback-speed", 45, null),
        score({
          modelId: "acme/fallback-speed",
          scoreName: "artificial_analysis_coding_index",
          dimension: "coding",
          score: 44,
          speedTokensPerSecond: 120,
        }),
        headline("acme/bad-speed", 35, Number.NaN),
      ],
    });
    const data = build(cat);
    const byId = new Map(data.points.map((point) => [point.modelId, point]));
    expect(byId.get("acme/no-speed")?.speed).toBeNull();
    expect(byId.get("acme/no-speed")?.radiusPx).toBe(UNKNOWN_SPEED_RADIUS_PX);
    expect(byId.get("acme/bad-speed")?.speed).toBeNull();
    expect(byId.get("acme/fallback-speed")?.speed).toBe(120);
    expect(byId.get("acme/fallback-speed")?.radiusPx).toBeCloseTo(2 * Math.sqrt(120), 10);
    expect(data.unknownSpeedCount).toBe(2);
    expect(bubblePlotCaption(data)).toContain(
      "2 plotted model-variant point(s) have unknown speed",
    );
  });

  test("output is deterministic regardless of catalog array order", () => {
    const make = (reverse: boolean) => {
      const models = [model("acme/b"), model("acme/a"), model("acme/c")];
      const offers = [
        paygOffer("openrouter/b/openrouter", "acme/b", 3),
        paygOffer("openrouter/a/openrouter", "acme/a", 1),
        paygOffer("openrouter/c/openrouter", "acme/c", 2),
      ];
      const scores = [
        headline("acme/b", 30, 50),
        headline("acme/a", 60, 100),
        headline("acme/c", 45, 75),
      ];
      const order = <T>(items: T[]): T[] => (reverse ? [...items].reverse() : items);
      return catalog({ models: order(models), offers: order(offers), scores: order(scores) });
    };
    const first = build(make(false), testConfig(), ["acme/a"]);
    const second = build(make(true), testConfig(), ["acme/a"]);
    expect(second.points).toEqual(first.points);
    expect(second.points.map((point) => point.modelId)).toEqual(["acme/a", "acme/b", "acme/c"]);
    expect(renderBubblePlotSvg(second)).toBe(renderBubblePlotSvg(first));
  });
});

describe("Pareto frontier computation", () => {
  const pt = (modelId: string, priceUsdPer1m: number, score: number) => ({
    modelId,
    priceUsdPer1m,
    score,
  });

  test("a point is on the frontier unless another point is no pricier and no lower scoring with one strict", () => {
    const points = [
      pt("cheapest", 0.5, 5),
      pt("a", 1, 10),
      pt("b", 2, 20),
      pt("c", 3, 30),
      pt("dominated-same-price", 2, 15),
      pt("dominated-pricier-lower", 4, 25),
      pt("tie-with-c", 3, 30),
      pt("dominated-by-cheapest-tie-score", 2, 5),
    ];
    expect(computeParetoFrontier(points).map((point) => point.modelId)).toEqual([
      "cheapest",
      "a",
      "b",
      "c",
      "tie-with-c",
    ]);
  });

  test("identical price and score do not dominate each other; empty input is empty", () => {
    expect(computeParetoFrontier([])).toEqual([]);
    const points = [pt("x", 1, 10), pt("y", 1, 10), pt("z", 1, 9)];
    expect(computeParetoFrontier(points).map((point) => point.modelId)).toEqual(["x", "y"]);
  });

  test("builder marks frontier points onParetoFrontier and labeled, and carries lab + display label", () => {
    const cat = catalog({
      models: [
        model("anthropic/fable", "Anthropic: Claude Fable 5.2"),
        model("acme/mid", "Mid Model"),
        model("acme/expensive", "Expensive Model"),
        model("acme/expensive-tie", "Expensive Tie"),
        model("acme/dominated", "Dominated Model"),
      ],
      offers: [
        paygOffer("openrouter/fable/openrouter", "anthropic/fable", 0.1),
        paygOffer("openrouter/mid/openrouter", "acme/mid", 1),
        paygOffer("openrouter/expensive/openrouter", "acme/expensive", 10),
        paygOffer("openrouter/expensive-tie/openrouter", "acme/expensive-tie", 10),
        paygOffer("openrouter/dominated/openrouter", "acme/dominated", 2),
      ],
      scores: [
        headline("anthropic/fable", 10, 25),
        headline("acme/mid", 30, 25),
        headline("acme/expensive", 50, 25),
        headline("acme/expensive-tie", 50, 25),
        headline("acme/dominated", 20, 25),
      ],
    });
    const data = build(cat);
    const byId = new Map(data.points.map((point) => [point.modelId, point]));
    expect(byId.get("anthropic/fable")?.onParetoFrontier).toBe(true);
    expect(byId.get("anthropic/fable")?.labeled).toBe(true);
    expect(byId.get("anthropic/fable")?.lab).toBe("Anthropic");
    expect(byId.get("anthropic/fable")?.displayLabel).toBe("Claude Fable 5.2");
    expect(byId.get("acme/mid")?.onParetoFrontier).toBe(true);
    expect(byId.get("acme/expensive")?.onParetoFrontier).toBe(true);
    expect(byId.get("acme/expensive-tie")?.onParetoFrontier).toBe(true);
    expect(byId.get("acme/dominated")?.onParetoFrontier).toBe(false);
    expect(byId.get("acme/dominated")?.labeled).toBe(false);
    expect(byId.get("acme/mid")?.lab).toBe("acme");
    // Explicit labeledModelIds (category picks) still label non-frontier points.
    const picked = build(cat, testConfig(), ["acme/dominated"]);
    expect(picked.points.find((point) => point.modelId === "acme/dominated")?.labeled).toBe(true);
  });
});

describe("frontier and category-lead labelling", () => {
  // One catalog pinning the pruned labelling heuristic: without category
  // leads, only Pareto-frontier bubbles are labelled — near-frontier points
  // and sole points of frontier-less labs stay unlabelled.
  // Effective prices are input x 1.055, so input ratios are price ratios.
  function pruningCatalog(): Catalog {
    const entries: Array<[string, string, number, number]> = [
      ["frontierlab/cheap", "FrontierLab: Cheap Frontier", 1, 50],
      ["frontierlab/mid", "FrontierLab: Mid Frontier", 5, 55],
      ["frontierlab/top", "FrontierLab: Top Frontier", 10, 60],
      ["frontierlab/near", "FrontierLab: Near", 1.5, 47],
      ["frontierlab/edge", "FrontierLab: Edge", 2, 45],
      ["frontierlab/just-outside", "FrontierLab: Just Outside", 2, 44],
      ["frontierlab/far", "FrontierLab: Far", 20, 30],
      ["onlylab/winner", "OnlyLab: Winner", 1.2, 44],
      ["onlylab/loser", "OnlyLab: Loser", 16, 49],
      ["tiescorelab/winner", "TieScoreLab: Winner", 160, 59],
      ["tiescorelab/loser", "TieScoreLab: Loser", 2, 30],
      ["tiepricelab/winner", "TiePriceLab: Winner", 1.5, 40],
      ["tiepricelab/loser", "TiePriceLab: Loser", 4, 40],
      ["tieidlab/aaa", "TieIdLab: Aaa", 2, 35],
      ["tieidlab/bbb", "TieIdLab: Bbb", 2, 35],
    ];
    return catalog({
      models: entries.map(([id, name]) => model(id, name)),
      offers: entries.map(([id, , input]) => paygOffer(`openrouter/${id}/openrouter`, id, input)),
      scores: entries.map(([id, , , score]) => headline(id, score, 25)),
    });
  }

  test("builder labels only frontier bubbles when no category leads are supplied", () => {
    const data = build(pruningCatalog());
    const byId = new Map(data.points.map((point) => [point.modelId, point]));
    for (const id of ["frontierlab/cheap", "frontierlab/mid", "frontierlab/top"]) {
      expect(byId.get(id)?.onParetoFrontier).toBe(true);
      expect(byId.get(id)?.labeled).toBe(true);
    }
    // Near-frontier, far, and frontier-less-lab points are all unlabelled:
    // no near-frontier band and no per-lab guarantee any more.
    for (const id of [
      "frontierlab/near",
      "frontierlab/edge",
      "frontierlab/just-outside",
      "frontierlab/far",
      "onlylab/winner",
      "onlylab/loser",
      "tiescorelab/winner",
      "tiepricelab/winner",
      "tieidlab/aaa",
    ]) {
      expect(byId.get(id)?.onParetoFrontier).toBe(false);
      expect(byId.get(id)?.labeled).toBe(false);
    }
    expect(data.points.filter((point) => point.labeled)).toHaveLength(3);
  });

  test("caption, alt text, and SVG description state the frontier-plus-leads rule and total", () => {
    const data = build(pruningCatalog());
    const caption = bubblePlotCaption(data);
    expect(caption).toContain("3 bubble(s) are labelled in total");
    expect(caption).toContain("3 Pareto-frontier model-variant point(s)");
    expect(caption).toContain("category leads");
    expect(caption).toContain("highest-ranked plotted model");
    expect(caption).not.toContain("near-frontier");
    expect(caption).not.toContain("closest-to-frontier model for each lab");
    const alt = bubblePlotAltText(data);
    expect(alt).toContain("3 of 15 bubbles are labelled");
    expect(alt).toContain("Pareto frontier and category leads");
    expect(alt).not.toContain("near-frontier");
    const svg = renderBubblePlotSvg(data);
    expect(svg).toContain("3 bubbles are labelled in total");
    expect(svg).toContain("Pareto-frontier bubbles and category leads");
    // Frontier labels render shortened; pruned labels do not appear.
    expect(svg).toContain(">Cheap Frontier</text>");
    expect(svg).not.toContain(">Near</text>");
    expect(svg).not.toContain(">Edge</text>");
    expect(svg).not.toContain(">Winner</text>");
  });
});

describe("label text colour and placement", () => {
  test("darkenForContrast reaches at least 4.5:1 on white and leaves dark colours unchanged", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 6);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 6);
    expect(darkenForContrast("#111111")).toBe("#111111");
    for (const hex of ["#e0655a", "#5ab0e0", "#9be05a", "#d9c84a", "#b45ae0", "#5ae0c8"]) {
      const darkened = darkenForContrast(hex);
      expect(contrastRatio(darkened, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    }
  });

  function labelFixture(): BubblePlotData {
    const cat = catalog({
      models: [
        model("anthropic/cheap-long-name-here", "Anthropic: A Very Long Frontier Model Name"),
        model("openai/top", "OpenAI: Top Model"),
        model("google/dominated", "Google: Dominated Model"),
      ],
      offers: [
        paygOffer("openrouter/cheap/openrouter", "anthropic/cheap-long-name-here", 0.1),
        paygOffer("openrouter/top/openrouter", "openai/top", 10),
        paygOffer("openrouter/dom/openrouter", "google/dominated", 20),
      ],
      scores: [
        headline("anthropic/cheap-long-name-here", 40, 100),
        headline("openai/top", 60, 100),
        headline("google/dominated", 30, null),
      ],
    });
    return build(cat);
  }

  // Bubble centre/radius from its group, label anchor from data-label-for.
  function bubbleGeom(svg: string, id: string) {
    const match = svg.match(
      new RegExp(
        `data-model-id="${id}"[\\s\\S]{0,800}?<circle cx="([0-9.]+)" cy="([0-9.]+)" r="([0-9.]+)"`,
      ),
    );
    if (!match) throw new Error(`no bubble for ${id}`);
    return { cx: Number(match[1]), cy: Number(match[2]), r: Number(match[3]) };
  }

  function labelGeom(svg: string, id: string) {
    const match = svg.match(
      new RegExp(
        `<text data-label-for="${id}" x="([0-9.]+)" y="([0-9.]+)"[^>]*fill="([^"]+)"[^>]*text-anchor="([^"]+)"[^>]*>([^<]*)</text>`,
      ),
    );
    if (!match) throw new Error(`no label for ${id}`);
    return {
      x: Number(match[1]),
      y: Number(match[2]),
      fill: match[3] ?? "",
      anchor: match[4] ?? "",
      text: match[5] ?? "",
    };
  }

  test("label text is lab-coloured at >=4.5:1 contrast and anchored near its bubble, including at plot edges", () => {
    const svg = renderBubblePlotSvg(labelFixture());
    for (const id of ["anthropic/cheap-long-name-here", "openai/top"]) {
      const label = labelGeom(svg, id);
      const bubble = bubbleGeom(svg, id);
      expect(contrastRatio(label.fill, "#ffffff")).toBeGreaterThanOrEqual(4.5);
      // Bounded displacement: anchor stays beside/above/below its bubble,
      // never centre-clamped far away at the plot edges.
      expect(Math.abs(label.x - bubble.cx)).toBeLessThanOrEqual(bubble.r + 16);
      expect(Math.abs(label.y - bubble.cy)).toBeLessThanOrEqual(bubble.r + 48);
    }
    // The cheapest (left-edge) frontier bubble uses start anchoring adjacent
    // to the bubble rather than a centre-clamped label shifted right.
    const cheapLabel = labelGeom(svg, "anthropic/cheap-long-name-here");
    expect(cheapLabel.anchor).toBe("start");
    expect(cheapLabel.text).toBe("A Very Long Frontier Model Na…");
    // Dominated non-lead bubble has no label.
    expect(svg).not.toContain('data-label-for="google/dominated"');
  });

  test("same lab means same label text colour", () => {
    const cat = catalog({
      models: [
        model("acme/cheap", "Acme: Cheap"),
        model("acme/top", "Acme: Top"),
        model("acme/dominated", "Acme: Dominated"),
      ],
      offers: [
        paygOffer("openrouter/cheap/openrouter", "acme/cheap", 0.5),
        paygOffer("openrouter/top/openrouter", "acme/top", 5),
        paygOffer("openrouter/dom/openrouter", "acme/dominated", 10),
      ],
      scores: [
        headline("acme/cheap", 40, 100),
        headline("acme/top", 60, 100),
        headline("acme/dominated", 30, 100),
      ],
    });
    const svg = renderBubblePlotSvg(build(cat));
    expect(labelGeom(svg, "acme/cheap").fill).toBe(labelGeom(svg, "acme/top").fill);
    expect(labelGeom(svg, "acme/cheap").fill).not.toBe("");
  });
});

describe("category top-pick labelling fallback", () => {
  function fallbackCatalog(): Catalog {
    const freeTop = offer({
      id: "opencode/free-top/free",
      modelId: "freelab/free-top",
      provider: "opencode",
      fundingSourceId: "free",
      fundingClass: "free",
      price: price(0.1),
    });
    return catalog({
      models: [
        model("starlab/star", "StarLab: Star"),
        model("starlab/far", "StarLab: Far"),
        model("picklab/closer", "PickLab: Closer"),
        model("picklab/next", "PickLab: Next Pick"),
        model("freelab/free-top", "FreeLab: Free Top"),
      ],
      offers: [
        paygOffer("openrouter/star/openrouter", "starlab/star", 1),
        paygOffer("openrouter/far/openrouter", "starlab/far", 50),
        paygOffer("openrouter/closer/openrouter", "picklab/closer", 2),
        paygOffer("openrouter/next/openrouter", "picklab/next", 10),
        freeTop,
      ],
      scores: [
        headline("starlab/star", 90, 25),
        headline("starlab/far", 10, 25),
        headline("picklab/closer", 70, 25),
        headline("picklab/next", 55, 25),
        headline("freelab/free-top", 95, 25),
      ],
    });
  }

  test("each category labels its highest-ranked plotted model, falling back past unplotted picks", () => {
    const data = buildBubblePlotData({
      config: testConfig(),
      catalog: fallbackCatalog(),
      profile: profile(),
      categoryRankedModelIds: [
        // #1 is free-only and unplotted: fall back to the next ranked model
        // that is plotted. Closer (ranked below Next Pick) stays unlabelled:
        // it is neither frontier nor its category's lead.
        ["freelab/free-top", "picklab/next", "picklab/closer"],
        // No plotted pick at all: labels none, render unaffected.
        ["freelab/free-top", "missing/model"],
      ],
    });
    const byId = new Map(data.points.map((point) => [point.modelId, point]));
    expect(byId.has("freelab/free-top")).toBe(false);
    expect(data.totalModels).toBe(5);
    expect(data.points).toHaveLength(4);
    expect(byId.get("picklab/next")?.labeled).toBe(true);
    expect(byId.get("picklab/closer")?.labeled).toBe(false);
    expect(byId.get("starlab/star")?.labeled).toBe(true);
    expect(byId.get("starlab/far")?.labeled).toBe(false);
    expect(data.points.filter((point) => point.labeled)).toHaveLength(2);

    const svg = renderBubblePlotSvg(data);
    expect(svg).toContain(">Next Pick</text>");
    expect(svg).not.toContain(">Closer</text>");
    expect(svg).not.toContain(">Far</text>");
    expect(bubblePlotCaption(data)).toContain("2 bubble(s) are labelled in total");
  });

  test("a plotted ranked[0] pick is labelled through the category list", () => {
    const data = buildBubblePlotData({
      config: testConfig(),
      catalog: fallbackCatalog(),
      profile: profile(),
      categoryRankedModelIds: [["picklab/next", "picklab/closer"]],
    });
    const next = data.points.find((point) => point.modelId === "picklab/next");
    expect(next?.labeled).toBe(true);
  });
});

describe("lab casing normalization", () => {
  test("group key trims and lower-cases; canonical casing is most frequent, ties lexicographically smallest", () => {
    expect(labGroupKey(" Anthropic ")).toBe("anthropic");
    expect(labGroupKey("ANTHROPIC")).toBe("anthropic");
    expect(canonicalLabCasing(["Anthropic", "anthropic", "Anthropic", "ANTHROPIC"])).toBe(
      "Anthropic",
    );
    expect(canonicalLabCasing(["zeta", "Zeta"])).toBe("Zeta");
    expect(canonicalLabCasing([" acme ", "acme", "ACME"])).toBe("acme");
    expect(canonicalLabCasing([])).toBe("Unknown");
  });

  // The same lab under several casings only (colon-prefix casings as typed):
  // one canonical lab, one legend entry, one colour.
  function casingCatalog(): Catalog {
    const entries: Array<[string, string, number, number]> = [
      ["starlab/star", "StarLab: Star", 1, 90],
      ["anthropic/one", "Anthropic: One", 2, 60],
      ["anthropic/two", "anthropic: Two", 3, 55],
      ["anthropic/three", "ANTHROPIC: Three", 4, 50],
      ["anthropic/four", "Anthropic: Four", 5, 45],
      ["zeta/z1", "zeta: Zed One", 6, 40],
      ["zeta/z2", "Zeta: Zed Two", 7, 35],
    ];
    return catalog({
      models: entries.map(([id, name]) => model(id, name)),
      offers: entries.map(([id, , input]) => paygOffer(`openrouter/${id}/openrouter`, id, input)),
      scores: entries.map(([id, , , score]) => headline(id, score, 25)),
    });
  }

  test("builder collapses lab casings into one canonical lab, legend entry, and colour", () => {
    const data = build(casingCatalog());
    const byId = new Map(data.points.map((point) => [point.modelId, point]));
    for (const id of ["anthropic/one", "anthropic/two", "anthropic/three", "anthropic/four"]) {
      expect(byId.get(id)?.lab).toBe("Anthropic");
    }
    // No frontier/category-lead Anthropic bubble: none is labelled (the lab
    // remains in the legend and bubble titles).
    expect(byId.get("anthropic/one")?.labeled).toBe(false);
    expect(byId.get("anthropic/two")?.labeled).toBe(false);
    expect(byId.get("anthropic/three")?.labeled).toBe(false);
    expect(byId.get("anthropic/four")?.labeled).toBe(false);
    // Frequency tie (one each): lexicographically smallest casing wins.
    expect(byId.get("zeta/z1")?.lab).toBe("Zeta");
    expect(byId.get("zeta/z2")?.lab).toBe("Zeta");

    const svg = renderBubblePlotSvg(data);
    expect(svg.match(/data-lab-legend="Anthropic"/g)).toHaveLength(1);
    expect(svg.match(/data-lab-legend="anthropic"/g)).toBeNull();
    expect(svg.match(/data-lab-legend="ANTHROPIC"/g)).toBeNull();
    expect(svg.match(/data-lab-legend="Zeta"/g)).toHaveLength(1);
    // Single fill colour across the collapsed lab's bubbles, matching legend.
    const fillOf = (id: string) =>
      svg.match(
        new RegExp(`data-model-id="${id}"[\\s\\S]{0,800}?<circle [^>]*fill="([^"]+)"`),
      )?.[1] ?? "";
    const legendFill =
      svg.match(/data-lab-legend="Anthropic"><circle[^>]*fill="([^"]+)"/)?.[1] ?? "";
    expect(legendFill).not.toBe("");
    for (const id of ["anthropic/one", "anthropic/two", "anthropic/three", "anthropic/four"]) {
      expect(fillOf(id)).toBe(legendFill);
      expect(svg).toContain(`data-model-id="${id}" data-lab="Anthropic"`);
    }
  });

  test("renderer collapses hand-built lab casings into one legend entry and colour", () => {
    const mk = (
      partial: Partial<BubblePoint> &
        Pick<BubblePoint, "modelId" | "modelName" | "priceUsdPer1m" | "score">,
    ): BubblePoint => ({
      speed: 100,
      radiusPx: 20,
      fundingClass: "payg",
      fundingSourceId: "openrouter",
      offerId: "offer",
      labeled: false,
      scoreFetchedAt: null,
      offerFetchedAt: null,
      ...partial,
    });
    const data: BubblePlotData = {
      points: [
        mk({ modelId: "acme/one", modelName: "One", priceUsdPer1m: 1, score: 50, lab: "Acme" }),
        mk({ modelId: "acme/two", modelName: "Two", priceUsdPer1m: 2, score: 40, lab: "acme" }),
        mk({ modelId: "acme/three", modelName: "Three", priceUsdPer1m: 3, score: 30, lab: "Acme" }),
      ],
      totalModels: 3,
      totalModelVariants: 3,
      unknownSpeedCount: 0,
      omittedNoHeadlineScore: 0,
      omittedNoFundableOffer: 0,
      omittedFreeOnlyModels: 0,
      omittedNoAvailablePrice: 0,
      catalogGeneratedAt: FETCHED,
      headlineScoreFetchedFrom: null,
      headlineScoreFetchedTo: null,
      selectedOfferFetchedFrom: null,
      selectedOfferFetchedTo: null,
    };
    const svg = renderBubblePlotSvg(data);
    expect(svg.match(/data-lab-legend="Acme"/g)).toHaveLength(1);
    expect(svg.match(/data-lab-legend="acme"/g)).toBeNull();
    const fillOf = (id: string) =>
      svg.match(
        new RegExp(`data-model-id="${id}"[\\s\\S]{0,800}?<circle [^>]*fill="([^"]+)"`),
      )?.[1] ?? "";
    expect(fillOf("acme/one")).toBe(fillOf("acme/two"));
    expect(fillOf("acme/two")).toBe(fillOf("acme/three"));
  });
});

describe("lab derivation and display-label shortening", () => {
  test("deriveLab prefers the colon prefix, then creator (as typed, ~ stripped), then the model-id prefix", () => {
    expect(deriveLab("Anthropic: Claude Fable 5.2", "anthropic/claude-fable-5.2")).toBe(
      "Anthropic",
    );
    expect(deriveLab("Google: Gemini X", "~google/gemini-x", "~google")).toBe("Google");
    expect(deriveLab("Plain Name", "anthropic/claude-plain")).toBe("anthropic");
    expect(deriveLab("Plain Name", "~anthropic/claude-plain")).toBe("anthropic");
    expect(deriveLab("Plain Name", "acme/plain", "~AcmeLabs")).toBe("AcmeLabs");
    expect(deriveLab("Plain Name", "lonely", null, "openrouter")).toBe("openrouter");
    expect(deriveLab("Plain Name", "lonely")).toBe("Unknown");
    // Empty colon prefix or remainder falls through to the next source.
    expect(deriveLab("Anthropic:", "anthropic/claude-x")).toBe("anthropic");
    expect(deriveLab(": Something", "acme/something")).toBe("acme");
  });

  test("shortenModelLabel strips a non-empty lab prefix before a colon, then truncates", () => {
    expect(shortenModelLabel("Anthropic: Claude Fable 5.2")).toBe("Claude Fable 5.2");
    expect(shortenModelLabel("Anthropic: Fable 5.2")).toBe("Fable 5.2");
    expect(shortenModelLabel("Plain Model Name")).toBe("Plain Model Name");
    expect(shortenModelLabel("Anthropic:")).toBe("Anthropic:");
    expect(shortenModelLabel(": Something")).toBe(": Something");
    const long = shortenModelLabel(`Lab: ${"x".repeat(40)}`);
    expect(long).toBe(`${"x".repeat(29)}…`);
    expect(long.length).toBe(30);
  });
});

describe("bubble SVG rendering", () => {
  function sampleData(): BubblePlotData {
    const cat = catalog({
      models: [model("acme/evil", `A <script>&"B" 'C'`), model("acme/plain", "Plain Model")],
      offers: [
        paygOffer("openrouter/evil/openrouter", "acme/evil", 1),
        // A positive paid price: $0 offers are no longer plotted (log scale).
        paygOffer("openrouter/plain/openrouter", "acme/plain", 0.5),
      ],
      scores: [headline("acme/evil", 50, 100), headline("acme/plain", 20, null)],
    });
    return build(cat, testConfig(), ["acme/evil"]);
  }

  test("escapes model names in titles and labels", () => {
    const svg = renderBubblePlotSvg(sampleData());
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
    expect(xmlEscape(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;");
  });

  test("carries axis units, a three-speed legend, and the hollow-speed entry", () => {
    const svg = renderBubblePlotSvg(sampleData());
    expect(svg).toContain("Artificial Analysis Intelligence Index (headline score)");
    expect(svg).toContain("Effective blended price (USD per 1M tokens, log scale)");
    // Price is the horizontal axis (label below the plot); intelligence is the
    // rotated vertical axis label.
    expect(svg).toContain(
      'text-anchor="middle">Effective blended price (USD per 1M tokens, log scale)</text>',
    );
    expect(svg.toLowerCase()).not.toContain("asinh");
    expect(svg).toContain('transform="rotate(-90 26 ');
    expect(svg).toContain(">Artificial Analysis Intelligence Index (headline score)</text>");
    expect(svg).toContain("Horizontal axis: effective blended price in USD per 1M tokens");
    expect(svg).toContain("Vertical axis: headline AA Intelligence Index score");
    expect(svg).toContain(">25 tok/s<");
    expect(svg).toContain(">100 tok/s<");
    expect(svg).toContain(">400 tok/s<");
    expect(svg).toContain("speed unknown (hollow, not to scale)");
    expect(svg).toContain('stroke-dasharray="4 3"');
    expect(svg).toContain('data-model-id="acme/evil"');
    expect(svg).toContain('data-model-id="acme/plain"');
  });

  test("is offline: no scripts, external refs, or network fetches", () => {
    const svg = renderBubblePlotSvg(sampleData());
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("href");
    expect(svg).not.toContain("@import");
    expect(svg).not.toContain("https://");
    expect(svg).not.toContain("fonts.googleapis");
  });

  test("rendering is byte-stable across calls", () => {
    const data = sampleData();
    expect(renderBubblePlotSvg(data)).toBe(renderBubblePlotSvg(data));
    expect(renderBubblePlotSvg(data).endsWith("</svg>\n")).toBe(true);
    expect(BUBBLE_PLOT_FILENAME).toBe("bubble-plot.svg");
  });

  test("empty data still renders axes, legend, and an explanation", () => {
    const data = build(catalog({ models: [model("acme/lonely")] }));
    expect(data.points).toHaveLength(0);
    const svg = renderBubblePlotSvg(data);
    expect(svg).toContain("No models could be plotted");
    expect(svg).toContain(">25 tok/s<");
    expect(svg).toContain(">$0.1<");
    expect(svg).not.toContain(">$0<");
    expect(svg.toLowerCase()).not.toContain("asinh");
    expect(bubblePlotAltText(data)).toContain("0 model-variant points plotted, 1 omitted");
  });

  test("caption carries provenance fetched dates", () => {
    const data = sampleData();
    const caption = bubblePlotCaption(data);
    expect(caption).toContain(`catalog generated ${FETCHED}`);
    expect(caption).toContain("headline AA scores fetched 2026-01-02");
    expect(caption).toContain("selected offers fetched 2026-01-02");
    expect(caption).toContain("USD per 1M tokens");
    expect(caption).toContain(
      "(x, log scale; tick labels are true prices; the best paid offer is shared by all variants of a model)",
    );
    expect(caption).not.toContain("asinh");
    expect(caption).toContain("headline AA Intelligence Index (y)");
    expect(bubblePlotAltText(data)).toContain(
      "effective blended price in USD per 1M tokens (horizontal axis, log scale) versus headline AA Intelligence Index (vertical axis)",
    );
    expect(bubblePlotAltText(data)).not.toContain("asinh");
    expect(caption).toContain(
      "bubble area is proportional to speed".replace("bubble area", "Bubble area"),
    );
  });

  test("log x-axis geometry in the SVG: 10x price steps are equal distances and ticks are true prices", () => {
    const cat = catalog({
      models: [
        model("acme/cheap", "Cheap"),
        model("acme/mid", "Mid"),
        model("acme/expensive", "Expensive"),
      ],
      offers: [
        paygOffer("openrouter/cheap/openrouter", "acme/cheap", 0.1),
        paygOffer("openrouter/mid/openrouter", "acme/mid", 1),
        paygOffer("openrouter/expensive/openrouter", "acme/expensive", 10),
      ],
      scores: [
        headline("acme/cheap", 40, 100),
        headline("acme/mid", 40, 100),
        headline("acme/expensive", 40, 100),
      ],
    });
    const svg = renderBubblePlotSvg(build(cat));
    const cxOf = (id: string) => {
      const match = svg.match(new RegExp(`data-model-id="${id}"[\\s\\S]*?<circle cx="([0-9.]+)"`));
      if (!match?.[1]) throw new Error(`no bubble for ${id}`);
      return Number(match[1]);
    };
    // Effective prices are $0.1055 / $1.055 / $10.55 (5.5% PAYG fee): each
    // step is exactly 10x, so the x distances must be (near-)equal.
    const firstStep = cxOf("acme/mid") - cxOf("acme/cheap");
    const secondStep = cxOf("acme/expensive") - cxOf("acme/mid");
    expect(Math.abs(firstStep - secondStep)).toBeLessThan(0.1);
    expect(firstStep).toBeGreaterThan(0);

    const ticks = [...svg.matchAll(/<text x="([0-9.]+)" y="558"[^>]*>([^<]+)<\/text>/g)].map(
      (match) => ({ x: Number(match[1]), label: match[2] ?? "" }),
    );
    const labels = ticks.map((tick) => tick.label);
    expect(labels).toContain("$0.1");
    expect(labels).toContain("$1");
    expect(labels).toContain("$10");
    expect(labels).toContain("$100");
    expect(labels).not.toContain("$0");
    expect(svg).not.toContain(">$0<");
    const tickX = (label: string) => ticks.find((tick) => tick.label === label)?.x ?? Number.NaN;
    const decadeStep1 = tickX("$1") - tickX("$0.1");
    const decadeStep2 = tickX("$10") - tickX("$1");
    const decadeStep3 = tickX("$100") - tickX("$10");
    expect(Math.abs(decadeStep1 - decadeStep2)).toBeLessThan(0.1);
    expect(Math.abs(decadeStep2 - decadeStep3)).toBeLessThan(0.1);
    expect(svg.toLowerCase()).not.toContain("asinh");
  });

  test("every Pareto-frontier bubble is labelled (shortened) and lab colour has a matching legend swatch", () => {
    const cat = catalog({
      models: [
        model("anthropic/fable", "Anthropic: Claude Fable 5.2"),
        model("openai/gpt-x", "OpenAI: GPT-X"),
        model("google/gemini-y", "Google: Gemini-Y"),
      ],
      offers: [
        paygOffer("openrouter/fable/openrouter", "anthropic/fable", 1),
        paygOffer("openrouter/gpt-x/openrouter", "openai/gpt-x", 2),
        paygOffer("openrouter/gemini-y/openrouter", "google/gemini-y", 0.5),
      ],
      scores: [
        headline("anthropic/fable", 60, 100),
        // Dominated by Anthropic (pricier and lower scoring): not on the frontier.
        headline("openai/gpt-x", 50, 100),
        headline("google/gemini-y", 40, null),
      ],
    });
    const svg = renderBubblePlotSvg(build(cat));
    // Frontier bubbles carry shortened display labels directly on the chart.
    expect(svg).toContain(">Claude Fable 5.2</text>");
    expect(svg).toContain(">Gemini-Y</text>");
    // GPT-X is dominated and not a category lead: unlabelled under the
    // pruned heuristic (OpenAI remains in the legend and bubble titles).
    expect(svg).not.toContain(">GPT-X</text>");
    expect(svg).not.toContain(">Anthropic: Claude Fable 5.2</text>");
    // Full model identity stays in the per-bubble title.
    expect(svg).toContain("<title>Anthropic: Claude Fable 5.2 — AA Intelligence Index 60.00");

    const legendColors = (lab: string) => {
      const match = svg.match(
        new RegExp(`data-lab-legend="${lab}"><circle[^>]*fill="([^"]+)"[^>]*stroke="([^"]+)"`),
      );
      if (!match) throw new Error(`no lab legend swatch for ${lab}`);
      return { fill: match[1] ?? "", stroke: match[2] ?? "" };
    };
    const bubbleTag = (id: string) => {
      const match = svg.match(new RegExp(`data-model-id="${id}"[\\s\\S]{0,800}?<circle [^>]*/>`));
      if (!match) throw new Error(`no bubble circle for ${id}`);
      return match[0];
    };
    const attr = (tag: string, name: string) =>
      tag.match(new RegExp(`${name}="([^"]+)"`))?.[1] ?? "";

    expect(svg).toContain("Bubble colour = lab:");
    expect(svg).toContain('data-lab-legend="Anthropic"');
    expect(svg).toContain('data-lab-legend="Google"');
    expect(svg).toContain('data-lab-legend="OpenAI"');
    expect(svg).toContain('data-model-id="anthropic/fable" data-lab="Anthropic"');

    const anthropicTag = bubbleTag("anthropic/fable");
    const openaiTag = bubbleTag("openai/gpt-x");
    expect(attr(anthropicTag, "fill")).toBe(legendColors("Anthropic").fill);
    expect(attr(openaiTag, "fill")).toBe(legendColors("OpenAI").fill);
    expect(attr(anthropicTag, "fill")).not.toBe(attr(openaiTag, "fill"));

    // Unknown speed stays hollow (white fill + dashed stroke) and lab-coloured
    // by its stroke, matching the lab legend swatch stroke.
    const googleTag = bubbleTag("google/gemini-y");
    expect(attr(googleTag, "fill")).toBe("#ffffff");
    expect(googleTag).toContain('stroke-dasharray="4 3"');
    expect(attr(googleTag, "stroke")).toBe(legendColors("Google").stroke);
  });

  test("renderer labels the Pareto frontier and derives labs even for hand-built data without builder flags", () => {
    const mk = (
      partial: Partial<BubblePoint> &
        Pick<BubblePoint, "modelId" | "modelName" | "priceUsdPer1m" | "score">,
    ): BubblePoint => ({
      speed: 100,
      radiusPx: 20,
      fundingClass: "payg",
      fundingSourceId: "openrouter",
      offerId: "offer",
      labeled: false,
      scoreFetchedAt: null,
      offerFetchedAt: null,
      ...partial,
    });
    const data: BubblePlotData = {
      points: [
        mk({ modelId: "lab/alpha", modelName: "Lab: Alpha", priceUsdPer1m: 1, score: 10 }),
        mk({ modelId: "lab/beta", modelName: "Lab: Beta", priceUsdPer1m: 2, score: 20 }),
        // Dominated by Beta (pricier, lower scoring): no label.
        mk({ modelId: "lab/gamma", modelName: "Lab: Gamma", priceUsdPer1m: 3, score: 15 }),
        // Clearly dominated sole Other bubble: still no label without a
        // frontier bubble or category lead (legend/title only).
        mk({ modelId: "other/delta", modelName: "Other: Delta", priceUsdPer1m: 100, score: 5 }),
      ],
      totalModels: 4,
      totalModelVariants: 4,
      unknownSpeedCount: 0,
      omittedNoHeadlineScore: 0,
      omittedNoFundableOffer: 0,
      omittedFreeOnlyModels: 0,
      omittedNoAvailablePrice: 0,
      catalogGeneratedAt: FETCHED,
      headlineScoreFetchedFrom: null,
      headlineScoreFetchedTo: null,
      selectedOfferFetchedFrom: null,
      selectedOfferFetchedTo: null,
    };
    const svg = renderBubblePlotSvg(data);
    expect(svg).toContain(">Alpha</text>");
    expect(svg).toContain(">Beta</text>");
    expect(svg).not.toContain(">Gamma</text>");
    expect(svg).not.toContain(">Delta</text>");
    expect(svg).toContain('data-lab-legend="Lab"');
    expect(svg).toContain('data-lab-legend="Other"');
  });
});

describe("reasoning-variant bubbles", () => {
  function variantCatalog(): Catalog {
    return catalog({
      models: [
        model("anthropic/fable", "Anthropic: Claude Fable 5.2"),
        model("acme/plain", "Acme: Plain"),
      ],
      offers: [
        paygOffer("openrouter/fable/openrouter", "anthropic/fable", 1),
        paygOffer("openrouter/plain/openrouter", "acme/plain", 2),
      ],
      scores: [
        headline("anthropic/fable", 65, 100, "Max, Default Fallback"),
        headline("anthropic/fable", 40, 250, "Low"),
        headline("acme/plain", 30, 80),
      ],
    });
  }

  test("one bubble per variant, sharing the model's best paid offer, with parenthetical labels", () => {
    const data = build(variantCatalog());
    const fable = data.points.filter((point) => point.modelId === "anthropic/fable");
    expect(fable).toHaveLength(2);
    expect(fable.map((point) => point.scoreVariant)).toEqual(["Low", "Max, Default Fallback"]);
    expect(new Set(fable.map((point) => point.offerId)).size).toBe(1);
    expect(fable[0]?.priceUsdPer1m).toBe(fable[1]?.priceUsdPer1m);
    const byVariant = new Map(fable.map((point) => [point.scoreVariant, point]));
    expect(byVariant.get("Max, Default Fallback")?.displayLabel).toBe("Claude Fable 5.2 (Max)");
    expect(byVariant.get("Low")?.displayLabel).toBe("Claude Fable 5.2 (Low)");
    expect(byVariant.get("Max, Default Fallback")?.speed).toBe(100);
    expect(byVariant.get("Low")?.speed).toBe(250);
    // The null-variant model keeps one point with no variant suffix.
    const plain = data.points.find((point) => point.modelId === "acme/plain");
    expect(plain?.scoreVariant).toBeNull();
    expect(plain?.displayLabel).toBe("Plain");
    expect(data.totalModels).toBe(2);
    expect(data.totalModelVariants).toBe(3);
    const accounted =
      data.points.length +
      data.omittedNoHeadlineScore +
      data.omittedNoFundableOffer +
      data.omittedFreeOnlyModels +
      data.omittedNoAvailablePrice;
    expect(accounted).toBe(data.totalModelVariants);

    const svg = renderBubblePlotSvg(data);
    // Max dominates at the shared price: it is the frontier point and is
    // labelled with the parenthetical variant; Low stays unlabelled.
    expect(svg).toContain(">Claude Fable 5.2 (Max)</text>");
    expect(svg).not.toContain(">Claude Fable 5.2 (Low)</text>");
    expect(svg).toContain("<title>Anthropic: Claude Fable 5.2 (Max) — AA Intelligence Index 65.00");
    expect(svg).toContain('data-score-variant="Max, Default Fallback"');
    expect(bubblePlotCaption(data)).toContain("3 plotted of 3 model-variant points");
    expect(bubblePlotCaption(data)).toContain("1 Pareto-frontier model-variant point(s)");
    expect(bubblePlotAltText(data)).toContain("Each bubble is one model-variant coloured by lab");
    expect(bubblePlotAltText(data)).toContain("3 model-variant points plotted, 0 omitted");
  });

  test("Pareto frontier and category leads are variant-aware", () => {
    const cat = catalog({
      models: [model("acme/a", "Acme: A"), model("acme/b", "Acme: B")],
      offers: [
        paygOffer("openrouter/a/openrouter", "acme/a", 1),
        paygOffer("openrouter/b/openrouter", "acme/b", 2),
      ],
      scores: [
        headline("acme/a", 60, 100, "Max"),
        headline("acme/a", 40, 100, "Low"),
        headline("acme/b", 70, 100),
      ],
    });
    const data = buildBubblePlotData({
      config: testConfig(),
      catalog: cat,
      profile: profile(),
      // Ranked list names the Low variant first (e.g. a category pick):
      // the lead label must land on that specific point.
      categoryRankedPointKeys: [
        [modelVariantKey("acme/a", "Low"), modelVariantKey("acme/a", "Max")],
      ],
    });
    const point = (modelId: string, variant: string | null) =>
      data.points.find(
        (item) => item.modelId === modelId && (item.scoreVariant ?? null) === variant,
      );
    // Same price: Max (60) dominates Low (40); B (70 at a higher price) is
    // also on the frontier.
    expect(point("acme/a", "Max")?.onParetoFrontier).toBe(true);
    expect(point("acme/a", "Low")?.onParetoFrontier).toBe(false);
    expect(point("acme/b", null)?.onParetoFrontier).toBe(true);
    expect(point("acme/a", "Low")?.labeled).toBe(true);
    expect(point("acme/a", "Low")?.displayLabel).toBe("A (Low)");
    expect(data.points.filter((item) => item.labeled)).toHaveLength(3);
    expect(bubblePlotCaption(data)).toContain("2 Pareto-frontier model-variant point(s)");
    const svg = renderBubblePlotSvg(data);
    expect(svg).toContain(">A (Low)</text>");
    expect(svg).toContain(">A (Max)</text>");
    expect(svg).toContain(">B</text>");
  });

  test("unknown-speed hollow treatment is per variant row", () => {
    const cat = catalog({
      models: [model("acme/a", "Acme: A")],
      offers: [paygOffer("openrouter/a/openrouter", "acme/a", 1)],
      scores: [headline("acme/a", 60, null, "Max"), headline("acme/a", 40, 100, "Low")],
    });
    const data = build(cat);
    const max = data.points.find((point) => point.scoreVariant === "Max");
    const low = data.points.find((point) => point.scoreVariant === "Low");
    expect(max?.speed).toBeNull();
    expect(max?.radiusPx).toBe(UNKNOWN_SPEED_RADIUS_PX);
    expect(low?.speed).toBe(100);
    expect(low?.radiusPx).toBe(20);
    expect(data.unknownSpeedCount).toBe(1);
  });

  test("a variant with only specialist rows counts as a no-headline omission", () => {
    const cat = catalog({
      models: [model("acme/a", "Acme: A")],
      offers: [paygOffer("openrouter/a/openrouter", "acme/a", 1)],
      scores: [
        headline("acme/a", 40, 100, "Low"),
        score({
          modelId: "acme/a",
          scoreName: "artificial_analysis_coding_index",
          dimension: "coding",
          score: 50,
          variant: "Max",
        }),
      ],
    });
    const data = build(cat);
    expect(data.points.map((point) => point.scoreVariant)).toEqual(["Low"]);
    expect(data.omittedNoHeadlineScore).toBe(1);
    expect(data.totalModelVariants).toBe(2);
    expect(
      data.points.length +
        data.omittedNoHeadlineScore +
        data.omittedNoFundableOffer +
        data.omittedFreeOnlyModels +
        data.omittedNoAvailablePrice,
    ).toBe(data.totalModelVariants);
    expect(bubblePlotCaption(data)).toContain("1 plotted of 2 model-variant points");
    expect(bubblePlotAltText(data)).toContain("1 model-variant points plotted, 1 omitted");
  });

  test("shortenModelLabel appends the short variant form and keeps the suffix within budget", () => {
    expect(shortenModelLabel("Anthropic: Claude Fable 5.2", "Max, Default Fallback")).toBe(
      "Claude Fable 5.2 (Max)",
    );
    expect(shortenModelLabel("Anthropic: Claude Fable 5.2", null)).toBe("Claude Fable 5.2");
    expect(shortenModelLabel("Anthropic: Claude Fable 5.2", "Xhigh, Default Fallback")).toBe(
      "Claude Fable 5.2 (Xhigh)",
    );
    const long = shortenModelLabel(`Lab: ${"x".repeat(40)}`, "Xhigh");
    expect(long.endsWith("(Xhigh)")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(30);
  });
});

describe("default config sanity", () => {
  test("builder accepts the shipped default config", () => {
    const config = defaultConfig();
    const data = buildBubblePlotData({
      config,
      catalog: catalog({
        models: [model("acme/x")],
        offers: [paygOffer("openrouter/x/openrouter", "acme/x", 1)],
        scores: [headline("acme/x", 10, 10)],
      }),
      profile: profile(),
    });
    expect(data.points).toHaveLength(1);
  });
});
