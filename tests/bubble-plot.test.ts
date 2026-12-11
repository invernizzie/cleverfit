import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../src/config/defaults";
import type { CleverfitConfig } from "../src/config/types";
import {
  asinhToPrice,
  BUBBLE_PLOT_FILENAME,
  type BubblePlotData,
  bubblePlotAltText,
  bubblePlotCaption,
  buildBubblePlotData,
  HEADLINE_SCORE_NAME,
  niceStep,
  PRICE_ASINH_KNEE_USD,
  priceScaleValue,
  radiusForSpeed,
  renderBubblePlotSvg,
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

function headline(modelId: string, value: number, speed: number | null = null): CatalogScore {
  return score({
    modelId,
    scoreName: HEADLINE_SCORE_NAME,
    score: value,
    speedTokensPerSecond: speed,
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

  test("asinh price scale fixes $0 and round-trips", () => {
    expect(priceScaleValue(0)).toBe(0);
    expect(priceScaleValue(PRICE_ASINH_KNEE_USD)).toBeCloseTo(Math.asinh(1), 12);
    for (const value of [0.0031, 0.1, 0.5, 2.5, 15]) {
      expect(asinhToPrice(priceScaleValue(value))).toBeCloseTo(value, 8);
    }
    expect(priceScaleValue(1)).toBeLessThan(priceScaleValue(2));
    expect(priceScaleValue(2)).toBeLessThan(priceScaleValue(4));
  });

  test("niceStep follows the 1/2/5 series", () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(3, 5)).toBe(0.5);
    expect(niceStep(0.0877, 5)).toBe(0.02);
    expect(niceStep(0)).toBe(1);
  });
});

describe("bubble data builder", () => {
  test("one bubble per model using funding order, then lowest price, then offer id", () => {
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
    // Funding order puts free first: the free offer wins even at a $0.90 list
    // input price, ahead of the cheaper subscription and payg offers.
    expect(data.points[0]?.offerId).toBe("opencode/free-x/free");
    expect(data.points[0]?.fundingClass).toBe("free");
    expect(data.points[0]?.priceUsdPer1m).toBeCloseTo(0.9, 10);
    expect(data.points[0]?.score).toBe(42);
    expect(data.points[0]?.speed).toBe(100);
    expect(data.points[0]?.radiusPx).toBe(20);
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
    expect(data.omittedNoAvailablePrice).toBe(1);
    const caption = bubblePlotCaption(data);
    expect(caption).toContain("1 plotted of 4 catalog models");
    expect(caption).toContain("1 with no headline AA Intelligence Index score");
    expect(caption).toContain("1 with a headline score but no fundable offer");
    expect(caption).toContain("1 with fundable offers but no available effective price");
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
    expect(bubblePlotCaption(data)).toContain("2 plotted model(s) have unknown speed");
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

describe("bubble SVG rendering", () => {
  function sampleData(): BubblePlotData {
    const cat = catalog({
      models: [model("acme/evil", `A <script>&"B" 'C'`), model("acme/plain", "Plain Model")],
      offers: [
        paygOffer("openrouter/evil/openrouter", "acme/evil", 1),
        paygOffer("openrouter/plain/openrouter", "acme/plain", 0),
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
    expect(svg).toContain("Effective blended price (USD per 1M tokens, asinh scale)");
    // Price is the horizontal axis (label below the plot); intelligence is the
    // rotated vertical axis label.
    expect(svg).toContain(
      'text-anchor="middle">Effective blended price (USD per 1M tokens, asinh scale)</text>',
    );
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
    expect(bubblePlotAltText(data)).toContain("0 models plotted, 1 omitted");
  });

  test("caption carries provenance fetched dates", () => {
    const data = sampleData();
    const caption = bubblePlotCaption(data);
    expect(caption).toContain(`catalog generated ${FETCHED}`);
    expect(caption).toContain("headline AA scores fetched 2026-01-02");
    expect(caption).toContain("selected offers fetched 2026-01-02");
    expect(caption).toContain("USD per 1M tokens");
    expect(caption).toContain("(x, asinh scale with a $0.10 knee; tick labels are true prices)");
    expect(caption).toContain("headline AA Intelligence Index (y)");
    expect(bubblePlotAltText(data)).toContain(
      "effective blended price in USD per 1M tokens (horizontal axis, asinh scale) versus headline AA Intelligence Index (vertical axis)",
    );
    expect(caption).toContain(
      "bubble area is proportional to speed".replace("bubble area", "Bubble area"),
    );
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
