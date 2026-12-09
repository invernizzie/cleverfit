import { RuntimeError } from "../core/errors";
import { httpGet, requireJson } from "../http/fetch";
import type { PriceSchedule, PriceTier, RawSnapshot, SourceModel, SourceOffer } from "../types";
import type { FetchContext, NormalizeContext, SourceAdapter } from "./types";
import {
  finiteNumber,
  makeSnapshot,
  parseCapabilities,
  parseModalities,
  parseMultipliers,
  recordValue,
  WarningCollector,
} from "./util";

function parseModelsDevPrice(value: unknown): PriceSchedule | null {
  const cost = recordValue(value);
  if (!cost) return null;
  const input = finiteNumber(cost.input);
  const output = finiteNumber(cost.output);
  if (input === null || output === null) return null;
  const cacheRead = finiteNumber(cost.cache_read);
  const cacheWrite = finiteNumber(cost.cache_write);
  const tiers: PriceTier[] = [];
  if (Array.isArray(cost.tiers)) {
    for (const item of cost.tiers) {
      const tierRecord = recordValue(item);
      if (!tierRecord) continue;
      const tier = recordValue(tierRecord.tier);
      const size = tier ? finiteNumber(tier.size) : null;
      if (size === null || size <= 0) continue;
      tiers.push({
        aboveContextTokens: size,
        input: finiteNumber(tierRecord.input),
        output: finiteNumber(tierRecord.output),
        cacheRead: finiteNumber(tierRecord.cache_read),
        cacheWrite: finiteNumber(tierRecord.cache_write),
      });
    }
  }
  if (tiers.length === 0) {
    const over200k = recordValue(cost.context_over_200k);
    if (over200k) {
      tiers.push({
        aboveContextTokens: 200000,
        input: finiteNumber(over200k.input),
        output: finiteNumber(over200k.output),
        cacheRead: finiteNumber(over200k.cache_read),
        cacheWrite: finiteNumber(over200k.cache_write),
      });
    }
  }
  tiers.sort((a, b) => a.aboveContextTokens - b.aboveContextTokens);
  return {
    currency: "USD",
    unit: "per_1m_tokens",
    input,
    output,
    cacheRead,
    cacheWrite,
    contextTiers: tiers,
    timeMultipliers: parseMultipliers(cost.multipliers),
  };
}

export const modelsDevAdapter: SourceAdapter = {
  kind: "modelsdev",
  dedicated: false,

  async fetch(ctx: FetchContext): Promise<RawSnapshot> {
    const response = await httpGet(ctx.url, {
      timeoutMs: ctx.timeoutMs,
      retries: ctx.retries,
      userAgent: ctx.userAgent,
      fetchImpl: ctx.fetchImpl,
      sleepImpl: ctx.sleepImpl,
      log: (message) => ctx.logger?.warn(message),
    });
    const json = requireJson(response, "models.dev");
    return makeSnapshot(
      ctx,
      "modelsdev",
      response.url || ctx.url,
      json,
      response.text,
      response.headers.get("content-type") ?? "application/json",
    );
  },

  async normalize(snapshot: RawSnapshot, ctx: NormalizeContext) {
    if (
      typeof snapshot.body !== "object" ||
      snapshot.body === null ||
      Array.isArray(snapshot.body)
    ) {
      throw new RuntimeError("models.dev: expected a provider mapping at the top level");
    }
    const warnings = new WarningCollector(ctx.sourceId);
    const models: SourceModel[] = [];
    const offers: SourceOffer[] = [];
    const providers = snapshot.body as Record<string, unknown>;
    let deprecatedSkipped = 0;

    for (const [providerId, providerValue] of Object.entries(providers)) {
      const provider = recordValue(providerValue);
      if (!provider) {
        warnings.add("malformed-record", `provider "${providerId}" is not a mapping`);
        continue;
      }
      const providerName =
        typeof provider.name === "string" && provider.name.length > 0 ? provider.name : providerId;
      const providerModels = recordValue(provider.models);
      if (!providerModels) continue;
      for (const [nativeKey, modelValue] of Object.entries(providerModels)) {
        const model = recordValue(modelValue);
        if (!model) {
          warnings.add(
            "malformed-record",
            `provider "${providerId}" model "${nativeKey}" is not a mapping`,
          );
          continue;
        }
        const nativeId = typeof model.id === "string" && model.id.length > 0 ? model.id : nativeKey;
        if (model.status === "deprecated") {
          deprecatedSkipped += 1;
          continue;
        }
        const sourceNativeId = `${providerId}/${nativeId}`;
        const canonicalId =
          typeof model.canonical_model_id === "string" && model.canonical_model_id.length > 0
            ? model.canonical_model_id
            : null;
        const limit = recordValue(model.limit);
        const contextWindow = limit ? finiteNumber(limit.context) : null;
        const maxOutput = limit ? finiteNumber(limit.output) : null;
        const name =
          typeof model.name === "string" && model.name.length > 0 ? model.name : nativeId;
        models.push({
          sourceNativeId,
          canonicalId,
          name,
          family: typeof model.family === "string" ? model.family : null,
          creator: null,
          releaseDate: typeof model.release_date === "string" ? model.release_date : null,
          openWeights: typeof model.open_weights === "boolean" ? model.open_weights : null,
          contextWindow,
          maxOutput,
          modalities: parseModalities(model.modalities),
          capabilities: parseCapabilities(model),
        });
        const price = parseModelsDevPrice(model.cost);
        if (!price) continue;
        const constraints = {
          training: undefined,
          zdr: undefined,
          limitedRegions: undefined,
          rateLimit: undefined,
        };
        const variantMatch = nativeId.match(/:([A-Za-z0-9_-]+)$/);
        const freeSuffix = /-free$/i.test(nativeId);
        offers.push({
          sourceNativeModelId: sourceNativeId,
          provider: providerId,
          providerName,
          variant: variantMatch ? (variantMatch[1] ?? null) : freeSuffix ? "free" : null,
          price,
          allowance: null,
          constraints,
          provenance: "api",
        });
      }
    }

    if (deprecatedSkipped > 0) {
      warnings.add(
        "other",
        `skipped ${deprecatedSkipped} model rows with status "deprecated" (no longer served by the provider API)`,
      );
    }
    models.sort((a, b) => (a.sourceNativeId < b.sourceNativeId ? -1 : 1));
    offers.sort((a, b) => (a.sourceNativeModelId < b.sourceNativeModelId ? -1 : 1));
    return { models, offers, scores: [], warnings: warnings.finish() };
  },
};
