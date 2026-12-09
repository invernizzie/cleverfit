import { RuntimeError } from "../core/errors";
import { httpGet, requireJson } from "../http/fetch";
import type { Capabilities, PriceSchedule, RawSnapshot, SourceModel, SourceOffer } from "../types";
import { stripOpenRouterVariant } from "../util/text";
import type { FetchContext, NormalizeContext, SourceAdapter } from "./types";
import { finiteNumber, makeSnapshot, parseModalities, recordValue, WarningCollector } from "./util";

function perTokenPrice(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  return numeric * 1_000_000;
}

function parseOpenRouterPrice(pricing: Record<string, unknown>): PriceSchedule | null {
  const input = perTokenPrice(pricing.prompt);
  const output = perTokenPrice(pricing.completion);
  if (input === null || output === null) return null;
  return {
    currency: "USD",
    unit: "per_1m_tokens",
    input,
    output,
    cacheRead: perTokenPrice(pricing.input_cache_read),
    cacheWrite: perTokenPrice(pricing.input_cache_write),
  };
}

function parseCapabilities(
  model: Record<string, unknown>,
  modalities: ReturnType<typeof parseModalities>,
): Capabilities | null {
  const parameters = Array.isArray(model.supported_parameters)
    ? model.supported_parameters.filter((item): item is string => typeof item === "string")
    : [];
  const capabilities: Capabilities = {};
  if (parameters.includes("tools") || parameters.includes("tool_choice")) capabilities.tools = true;
  if (
    parameters.includes("reasoning") ||
    parameters.includes("reasoning_effort") ||
    parameters.includes("include_reasoning")
  ) {
    capabilities.reasoning = true;
  }
  if (
    parameters.includes("structured_outputs") ||
    parameters.includes("response_format") ||
    parameters.includes("json_schema")
  ) {
    capabilities.structuredOutput = true;
  }
  if (modalities?.input.some((item) => item !== "text")) capabilities.attachments = true;
  return Object.keys(capabilities).length > 0 ? capabilities : null;
}

export const openRouterAdapter: SourceAdapter = {
  kind: "openrouter",
  provider: "openrouter",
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
    const json = requireJson(response, "OpenRouter");
    return makeSnapshot(
      ctx,
      "openrouter",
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
      throw new RuntimeError("OpenRouter: expected a data array at the top level");
    }
    const warnings = new WarningCollector(ctx.sourceId);
    const models: SourceModel[] = [];
    const offers: SourceOffer[] = [];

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
      const contextLength = finiteNumber(model.context_length);
      const topProvider = recordValue(model.top_provider);
      const maxOutput = topProvider ? finiteNumber(topProvider.max_completion_tokens) : null;
      const architecture = recordValue(model.architecture);
      const modalities = architecture
        ? parseModalities({
            input: architecture.input_modalities,
            output: architecture.output_modalities,
          })
        : null;
      const creator = id.includes("/") ? id.split("/")[0] : null;
      models.push({
        sourceNativeId: id,
        canonicalId: stripOpenRouterVariant(id),
        name,
        family: null,
        creator: creator && creator !== "~" ? creator : null,
        releaseDate: null,
        openWeights: typeof model.is_open_weight === "boolean" ? model.is_open_weight : null,
        contextWindow: contextLength,
        maxOutput,
        modalities,
        capabilities: parseCapabilities(model, modalities),
      });

      const pricing = recordValue(model.pricing);
      if (!pricing) {
        warnings.add("missing-field", `model "${id}" has no pricing`, index);
        return;
      }
      const price = parseOpenRouterPrice(pricing);
      if (!price) {
        warnings.add("missing-field", `model "${id}" has no usable prompt/completion price`, index);
        return;
      }
      const variantMatch = id.match(/:([A-Za-z0-9_-]+)$/);
      offers.push({
        sourceNativeModelId: id,
        provider: "openrouter",
        providerName: "OpenRouter",
        variant: variantMatch ? (variantMatch[1] ?? null) : null,
        price,
        allowance: null,
        constraints: {},
        provenance: "api",
        notes: id.includes(":") ? [`OpenRouter variant ${id.slice(id.lastIndexOf(":"))}`] : [],
      });
    });

    models.sort((a, b) => (a.sourceNativeId < b.sourceNativeId ? -1 : 1));
    offers.sort((a, b) => (a.sourceNativeModelId < b.sourceNativeModelId ? -1 : 1));
    return { models, offers, scores: [], warnings: warnings.finish() };
  },
};
