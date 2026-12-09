import type { RawSnapshot, SourceModel, SourceOffer, SourceScore } from "../types";
import type { FetchContext, NormalizeContext, SourceAdapter } from "./types";
import { makeSnapshot } from "./util";

export const manualAdapter: SourceAdapter = {
  kind: "manual",
  dedicated: false,

  async fetch(ctx: FetchContext): Promise<RawSnapshot> {
    return makeSnapshot(
      ctx,
      "manual",
      "config://manual",
      { manual: true },
      "manual",
      "application/json",
    );
  },

  async normalize(snapshot: RawSnapshot, ctx: NormalizeContext) {
    const models: SourceModel[] = [];
    const offers: SourceOffer[] = [];
    const scores: SourceScore[] = [];
    const declared = new Set<string>();

    for (const model of ctx.config.manual.models) {
      declared.add(model.id);
      models.push({
        sourceNativeId: model.id,
        canonicalId: model.id,
        name: model.name,
        family: model.family,
        creator: model.creator,
        releaseDate: model.releaseDate,
        openWeights: model.openWeights,
        contextWindow: model.contextWindow,
        maxOutput: model.maxOutput,
        modalities: model.modalities,
        capabilities: null,
      });
    }

    const ensureModel = (modelId: string) => {
      if (declared.has(modelId)) return;
      declared.add(modelId);
      models.push({
        sourceNativeId: modelId,
        canonicalId: modelId,
        name: modelId,
        family: null,
        creator: null,
        releaseDate: null,
        openWeights: null,
        contextWindow: null,
        maxOutput: null,
        modalities: null,
        capabilities: null,
      });
    };

    for (const offer of ctx.config.manual.offers) {
      ensureModel(offer.modelId);
      offers.push({
        sourceNativeModelId: offer.modelId,
        provider: offer.provider,
        providerName: offer.provider,
        fundingSourceId: offer.fundingSourceId,
        price: {
          currency: "USD",
          unit: "per_1m_tokens",
          input: offer.input,
          output: offer.output,
          cacheRead: offer.cacheRead,
          cacheWrite: offer.cacheWrite,
          contextTiers: offer.contextTiers,
          timeMultipliers: offer.timeMultipliers,
        },
        allowance: offer.allowance,
        constraints: offer.constraints,
        provenance: "manual",
      });
    }

    for (const score of ctx.config.manual.scores) {
      ensureModel(score.modelId);
      scores.push({
        sourceNativeModelId: score.modelId,
        displayName: null,
        slug: null,
        scoreName: score.scoreName,
        dimension: score.dimension,
        score: score.score,
        speedTokensPerSecond: score.speedTokensPerSecond,
        fetchedAt: score.fetchedAt ?? snapshot.fetchedAt,
        provenance: "manual",
      });
    }

    return { models, offers, scores, warnings: [] };
  },
};
