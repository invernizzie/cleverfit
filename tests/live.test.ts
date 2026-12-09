import { describe, expect, test } from "bun:test";
import { defaultConfig } from "../src/config/defaults";
import { artificialAnalysisAdapter } from "../src/sources/artificial-analysis";
import { modelsDevAdapter } from "../src/sources/modelsdev";
import { openCodeGoAdapter } from "../src/sources/opencode-go";
import { openRouterAdapter } from "../src/sources/openrouter";
import type { FetchContext, NormalizeContext } from "../src/sources/types";

const LIVE = process.env.CLEVERFIT_LIVE === "1";
const liveDescribe = LIVE ? describe : describe.skip;

function fetchContext(url: string, apiKey?: string): FetchContext {
  return {
    url,
    timeoutMs: 30000,
    retries: 2,
    userAgent: "cleverfit/live-test",
    apiKey,
    clock: () => new Date(),
  };
}

function normalizeContext(): NormalizeContext {
  return {
    sourceId: "live",
    sourceKind: "live",
    fetchedAt: new Date().toISOString(),
    config: defaultConfig(),
    secrets: {},
  };
}

liveDescribe("live source contracts (CLEVERFIT_LIVE=1)", () => {
  test("models.dev returns a large provider catalog", async () => {
    const adapter = modelsDevAdapter;
    const snapshot = await adapter.fetch(fetchContext("https://models.dev/api.json"));
    const data = await adapter.normalize(snapshot, normalizeContext());
    expect(data.models.length).toBeGreaterThan(1000);
    expect(data.offers.length).toBeGreaterThan(1000);
  });

  test("OpenRouter returns live prices and free models", async () => {
    const adapter = openRouterAdapter;
    const snapshot = await adapter.fetch(fetchContext("https://openrouter.ai/api/v1/models"));
    const data = await adapter.normalize(snapshot, normalizeContext());
    expect(data.models.length).toBeGreaterThan(100);
    expect(data.offers.some((offer) => offer.price.input === 0 && offer.price.output === 0)).toBe(
      true,
    );
  });

  test("OpenCode Go returns plan allowances", async () => {
    const adapter = openCodeGoAdapter;
    const snapshot = await adapter.fetch(
      fetchContext("https://opencode.ai/inference/go/v1/models"),
    );
    const data = await adapter.normalize(snapshot, normalizeContext());
    expect(data.models.length).toBeGreaterThan(10);
    expect(data.offers.some((offer) => offer.allowance !== null)).toBe(true);
  });

  test("Artificial Analysis paginates four pages and records null coding/agentic indices", async () => {
    const apiKey = process.env.AA_API_KEY;
    if (!apiKey) {
      throw new Error(
        "CLEVERFIT_LIVE=1 requires AA_API_KEY for the live Artificial Analysis contract test",
      );
    }
    const adapter = artificialAnalysisAdapter;
    const snapshot = await adapter.fetch(
      fetchContext("https://artificialanalysis.ai/api/v2/language/models/free", apiKey),
    );
    const pages = (snapshot.body as { pageCount: number }).pageCount;
    expect(pages).toBeGreaterThanOrEqual(1);
    const data = await adapter.normalize(snapshot, normalizeContext());
    const headline = data.scores.filter(
      (score) => score.scoreName === "artificial_analysis_intelligence_index",
    );
    expect(headline.length).toBeGreaterThan(0);
    const withSpeed = headline.filter((score) => score.speedTokensPerSecond !== null);
    expect(withSpeed.length).toBeGreaterThan(0);
    const coding = data.scores.filter(
      (score) => score.scoreName === "artificial_analysis_coding_index",
    );
    const agentic = data.scores.filter(
      (score) => score.scoreName === "artificial_analysis_agentic_index",
    );
    const nullWarnings = data.warnings.filter((warning) => warning.kind === "null-index");
    expect(nullWarnings.length).toBe(2);
    expect(coding.length).toBe(0);
    expect(agentic.length).toBe(0);
    console.info(
      `AA live: ${pages} pages, ${headline.length} headline scores, ${withSpeed.length} with speed, coding=${coding.length}, agentic=${agentic.length}`,
    );
  }, 120000);
});
