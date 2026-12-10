import { RuntimeError } from "../core/errors";
import { httpGet, requireJson } from "../http/fetch";
import type { RawSnapshot, SourceScore } from "../types";
import type { FetchContext, NormalizeContext, SourceAdapter } from "./types";
import { finiteNumber, makeSnapshot, recordValue, WarningCollector } from "./util";

const SCORE_DIMENSIONS: Record<string, string> = {
  artificial_analysis_intelligence_index: "headline",
  artificial_analysis_coding_index: "coding",
  artificial_analysis_agentic_index: "agentic",
  artificial_analysis_finance_and_accounting_index: "finance_and_accounting",
  artificial_analysis_strategy_and_ops_index: "strategy_and_ops",
  artificial_analysis_legal_index: "legal",
  artificial_analysis_healthcare_and_medical_index: "healthcare_and_medical",
  artificial_analysis_engineering_index: "engineering",
  artificial_analysis_economics_index: "economics",
};

const HEADLINE = "artificial_analysis_intelligence_index";
const CODING = "artificial_analysis_coding_index";
const AGENTIC = "artificial_analysis_agentic_index";

function pageUrl(base: string, page: number): string {
  const url = new URL(base);
  url.searchParams.set("page", String(page));
  return url.toString();
}

function variantOf(name: string): string | null {
  const match = name.match(/\(([^)]+)\)\s*$/);
  return match ? (match[1] ?? null) : null;
}

export const artificialAnalysisAdapter: SourceAdapter = {
  kind: "artificial-analysis",
  dedicated: false,

  async fetch(ctx: FetchContext): Promise<RawSnapshot> {
    if (!ctx.apiKey) {
      throw new RuntimeError(
        "Artificial Analysis requires an API key; set AA_API_KEY or the configured api_key_env variable.",
      );
    }
    const headers: Record<string, string> = { "x-api-key": ctx.apiKey };
    const texts: string[] = [];
    const pages: unknown[] = [];
    let totalPages = 1;
    let contentType = "application/json";
    for (let page = 1; page <= totalPages; page += 1) {
      const response = await httpGet(pageUrl(ctx.url, page), {
        timeoutMs: ctx.timeoutMs,
        retries: ctx.retries,
        userAgent: ctx.userAgent,
        headers,
        fetchImpl: ctx.fetchImpl,
        sleepImpl: ctx.sleepImpl,
        log: (message) => ctx.logger?.warn(message),
      });
      const json = requireJson(response, `Artificial Analysis page ${page}`);
      const body = recordValue(json);
      if (!body || !Array.isArray(body.data)) {
        throw new RuntimeError(`Artificial Analysis page ${page}: expected a data array`);
      }
      const pagination = recordValue(body.pagination);
      const reportedPages = pagination ? finiteNumber(pagination.total_pages) : null;
      if (page === 1) {
        totalPages = reportedPages !== null && reportedPages >= 1 ? Math.floor(reportedPages) : 1;
      }
      pages.push(json);
      texts.push(response.text);
      contentType = response.headers.get("content-type") ?? contentType;
    }
    return makeSnapshot(
      ctx,
      "artificial-analysis",
      ctx.url,
      { pages, pageCount: pages.length },
      texts.join("\n"),
      contentType,
    );
  },

  async normalize(snapshot: RawSnapshot, ctx: NormalizeContext) {
    const body = recordValue(snapshot.body);
    const pages = Array.isArray(body?.pages)
      ? body.pages
      : Array.isArray(body?.data)
        ? [snapshot.body]
        : null;
    if (!pages) {
      throw new RuntimeError("Artificial Analysis: expected paginated page data");
    }
    const warnings = new WarningCollector(ctx.sourceId);
    const scores: SourceScore[] = [];
    let totalModels = 0;
    let codingPresent = 0;
    let agenticPresent = 0;
    let scoredModels = 0;

    pages.forEach((page, pageIndex) => {
      const pageRecord = recordValue(page);
      const data = pageRecord?.data;
      if (!Array.isArray(data)) {
        warnings.add("malformed-record", `page ${pageIndex + 1} has no data array`);
        return;
      }
      data.forEach((item, index) => {
        const model = recordValue(item);
        if (!model) {
          warnings.add("malformed-record", "model entry is not a mapping", index);
          return;
        }
        totalModels += 1;
        const name = typeof model.name === "string" && model.name.length > 0 ? model.name : null;
        const slug = typeof model.slug === "string" && model.slug.length > 0 ? model.slug : null;
        const id = typeof model.id === "string" && model.id.length > 0 ? model.id : null;
        const nativeId = slug ?? id ?? name;
        if (!nativeId || !name) {
          warnings.add("missing-field", "model entry has no name, slug, or id", index);
          return;
        }
        const evaluations = recordValue(model.evaluations);
        if (!evaluations) return;
        const performanceV3 = recordValue(model.performance_v3);
        const performance = recordValue(model.performance);
        // performance_v3 carries the headline mean output speed; the legacy
        // median is only a fallback for snapshots stored before the cutover.
        const speed =
          finiteNumber(performanceV3?.mean_output_tokens_per_second) ??
          (performance ? finiteNumber(performance.median_output_tokens_per_second) : null);
        const variant = variantOf(name);
        let emitted = 0;
        for (const [scoreName, dimension] of Object.entries(SCORE_DIMENSIONS)) {
          const score = finiteNumber(evaluations[scoreName]);
          if (score === null) continue;
          if (scoreName === CODING) codingPresent += 1;
          if (scoreName === AGENTIC) agenticPresent += 1;
          scores.push({
            sourceNativeModelId: nativeId,
            displayName: name,
            slug,
            scoreName,
            dimension,
            score,
            speedTokensPerSecond: scoreName === HEADLINE ? speed : null,
            fetchedAt: snapshot.fetchedAt,
            provenance: "api",
            variant,
          });
          emitted += 1;
        }
        if (emitted > 0) scoredModels += 1;
      });
    });

    const pageCount = pages.length;
    const fetchedDate = snapshot.fetchedAt.slice(0, 10);
    if (totalModels > 0 && codingPresent === 0) {
      warnings.add(
        "null-index",
        `coding index was null for all ${totalModels} models across ${pageCount} page(s) on ${fetchedDate}; recorded as missing, not zero`,
      );
    }
    if (totalModels > 0 && agenticPresent === 0) {
      warnings.add(
        "null-index",
        `agentic index was null for all ${totalModels} models across ${pageCount} page(s) on ${fetchedDate}; recorded as missing, not zero`,
      );
    }
    if (scoredModels === 0) {
      warnings.add(
        "missing-field",
        `no headline or specialist scores were available for ${totalModels} models`,
      );
    }
    return { models: [], offers: [], scores, warnings: warnings.finish() };
  },
};
