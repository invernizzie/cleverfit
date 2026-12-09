import { RuntimeError } from "../core/errors";
import { httpGet, requireJson } from "../http/fetch";
import type { PriceSchedule, PriceTier, RawSnapshot, SourceModel, SourceOffer } from "../types";
import type { FetchContext, NormalizeContext, SourceAdapter } from "./types";
import {
  cacheWritePrice,
  finiteNumber,
  makeSnapshot,
  parseCapabilities,
  parseModalities,
  parseMultipliers,
  recordValue,
  WarningCollector,
} from "./util";

interface OverrideValues {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

function contextThreshold(value: unknown): number | null {
  const when = recordValue(value);
  const context = when ? recordValue(when.context) : null;
  return context ? finiteNumber(context.gt) : null;
}

function parseGoPrice(value: unknown): PriceSchedule | null {
  const cost = recordValue(value);
  const text = cost ? recordValue(cost.text) : null;
  if (!text) return null;
  const inputRecord = recordValue(text.input);
  const outputRecord = recordValue(text.output);
  if (!inputRecord || !outputRecord) return null;
  const input = finiteNumber(inputRecord.price);
  const output = finiteNumber(outputRecord.price);
  if (input === null || output === null) return null;
  const cache = recordValue(inputRecord.cache);
  const cacheRead = cache ? finiteNumber(cache.read) : null;
  const cacheWrite = cache ? cacheWritePrice(cache.write) : null;

  const overrides = new Map<number, OverrideValues>();
  const mergeOverride = (threshold: number, patch: Partial<OverrideValues>) => {
    const existing = overrides.get(threshold) ?? {
      input: null,
      output: null,
      cacheRead: null,
      cacheWrite: null,
    };
    overrides.set(threshold, { ...existing, ...patch });
  };

  if (Array.isArray(inputRecord.overrides)) {
    for (const item of inputRecord.overrides) {
      const record = recordValue(item);
      if (!record) continue;
      const threshold = contextThreshold(record.when);
      if (threshold === null) continue;
      const cacheRecord = recordValue(record.cache);
      mergeOverride(threshold, {
        input: finiteNumber(record.price),
        cacheRead: cacheRecord ? finiteNumber(cacheRecord.read) : null,
        cacheWrite: cacheRecord ? cacheWritePrice(cacheRecord.write) : null,
      });
    }
  }
  if (Array.isArray(outputRecord.overrides)) {
    for (const item of outputRecord.overrides) {
      const record = recordValue(item);
      if (!record) continue;
      const threshold = contextThreshold(record.when);
      if (threshold === null) continue;
      mergeOverride(threshold, { output: finiteNumber(record.price) });
    }
  }

  const tiers: PriceTier[] = [...overrides.entries()]
    .sort(([a], [b]) => a - b)
    .map(([aboveContextTokens, override]) => ({
      aboveContextTokens,
      input: override.input ?? input,
      output: override.output ?? output,
      cacheRead: override.cacheRead ?? cacheRead,
      cacheWrite: override.cacheWrite ?? cacheWrite,
    }));

  return {
    currency: "USD",
    unit: "per_1m_tokens",
    input,
    output,
    cacheRead,
    cacheWrite,
    contextTiers: tiers,
    timeMultipliers: parseMultipliers(cost?.multipliers),
  };
}

export const openCodeGoAdapter: SourceAdapter = {
  kind: "opencode-go",
  provider: "opencode-go",
  dedicated: true,

  async fetch(ctx: FetchContext): Promise<RawSnapshot> {
    const response = await httpGet(ctx.url, {
      timeoutMs: ctx.timeoutMs,
      retries: ctx.retries,
      userAgent: ctx.userAgent,
      fetchImpl: ctx.fetchImpl,
      sleepImpl: ctx.sleepImpl,
      log: (message) => ctx.logger?.warn(message),
    });
    const json = requireJson(response, "OpenCode Go");
    return makeSnapshot(
      ctx,
      "opencode-go",
      response.url || ctx.url,
      json,
      response.text,
      response.headers.get("content-type") ?? "application/json",
    );
  },

  async normalize(snapshot: RawSnapshot, ctx: NormalizeContext) {
    const body = recordValue(snapshot.body);
    const data = body?.data;
    if (!Array.isArray(data)) {
      throw new RuntimeError("OpenCode Go: expected a data array at the top level");
    }
    const warnings = new WarningCollector(ctx.sourceId);
    const models: SourceModel[] = [];
    const offers: SourceOffer[] = [];

    const subscriptionSources = ctx.config.funding.sources.filter(
      (source) => source.type === "subscription" && source.provider === "opencode-go",
    );

    data.forEach((item, index) => {
      const model = recordValue(item);
      if (!model) {
        warnings.add("malformed-record", "model entry is not a mapping", index);
        return;
      }
      const id = typeof model.id === "string" && model.id.length > 0 ? model.id : null;
      if (!id) {
        warnings.add("missing-field", "model entry has no id", index);
        return;
      }
      const name = typeof model.name === "string" && model.name.length > 0 ? model.name : id;
      const canonicalId =
        typeof model.canonical_id === "string" && model.canonical_id.length > 0
          ? model.canonical_id
          : null;
      const limit = recordValue(model.limit);
      const go = recordValue(model.go);
      const monthly = go ? recordValue(go.monthly_usage) : null;
      models.push({
        sourceNativeId: id,
        canonicalId,
        name,
        family: typeof model.family === "string" ? model.family : null,
        creator: null,
        releaseDate: typeof model.release_date === "string" ? model.release_date : null,
        openWeights: typeof model.open_weights === "boolean" ? model.open_weights : null,
        contextWindow: limit ? finiteNumber(limit.context) : null,
        maxOutput: limit ? finiteNumber(limit.output) : null,
        modalities: parseModalities(model.modalities),
        capabilities: parseCapabilities(model.capabilities),
      });

      const price = parseGoPrice(model.cost);
      if (!price) {
        warnings.add("missing-field", `model "${id}" has no usable cost schedule`, index);
        return;
      }
      const constraints = {
        training: go && typeof go.training === "boolean" ? go.training : undefined,
        zdr: go && typeof go.zdr === "boolean" ? go.zdr : undefined,
        limitedRegions:
          go && typeof go.limited_regions === "boolean" ? go.limited_regions : undefined,
        rateLimit: undefined,
      };

      if (subscriptionSources.length > 0) {
        for (const source of subscriptionSources) {
          const plan = source.plan ?? "go";
          const amount = monthly ? finiteNumber(monthly[plan]) : null;
          offers.push({
            sourceNativeModelId: id,
            provider: "opencode-go",
            providerName: "OpenCode Go",
            fundingSourceId: source.id,
            price,
            allowance:
              amount !== null && amount > 0
                ? { kind: "per_model_monthly_usd", amount, plan }
                : null,
            constraints,
            provenance: "api",
            notes:
              amount === null
                ? [`No published allowance for plan "${plan}"; effective price is unavailable.`]
                : [],
          });
        }
      } else {
        const defaultPlan = "go";
        const amount = monthly ? finiteNumber(monthly[defaultPlan]) : null;
        offers.push({
          sourceNativeModelId: id,
          provider: "opencode-go",
          providerName: "OpenCode Go",
          price,
          allowance:
            amount !== null && amount > 0
              ? { kind: "per_model_monthly_usd", amount, plan: defaultPlan }
              : null,
          constraints,
          provenance: "api",
        });
      }
    });

    models.sort((a, b) => (a.sourceNativeId < b.sourceNativeId ? -1 : 1));
    offers.sort((a, b) => (a.sourceNativeModelId < b.sourceNativeModelId ? -1 : 1));
    return { models, offers, scores: [], warnings: warnings.finish() };
  },
};
