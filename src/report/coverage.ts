import type { CategoryEvaluation } from "../categories/engine";
import type { CleverfitConfig } from "../config/types";
import type { Catalog, CoverageExclusion, CoverageReport, WorkloadProfile } from "../types";

function fundingProviders(config: CleverfitConfig): Set<string> {
  const providers = new Set<string>();
  for (const source of config.funding.sources) {
    if (source.type === "free") {
      for (const provider of source.providers) providers.add(provider);
    } else if (source.provider) {
      providers.add(source.provider);
    }
  }
  return providers;
}

export function buildCoverage(
  config: CleverfitConfig,
  catalog: Catalog,
  evaluation: CategoryEvaluation,
  profile: WorkloadProfile,
): CoverageReport {
  const limit = config.coverage.maxItemsPerSection;
  const providers = fundingProviders(config);
  const fundableOffers = catalog.offers.filter((offer) => offer.fundable);
  const fundableModelIds = new Set(fundableOffers.map((offer) => offer.modelId));
  const scoredModelIds = new Set(
    catalog.scores
      .filter((score) => score.scoreName === evaluation.scoreName)
      .map((score) => score.modelId),
  );
  const unscoredModels = catalog.models
    .filter((model) => fundableModelIds.has(model.id) && !scoredModelIds.has(model.id))
    .map((model) => ({
      modelId: model.id,
      modelName: model.name,
      hasFundableOffer: true,
    }))
    .sort((a, b) => a.modelId.localeCompare(b.modelId));

  const modelById = new Map(catalog.models.map((model) => [model.id, model]));
  const missingCachePrices: CoverageReport["missingCachePrices"] = [];
  for (const offer of fundableOffers) {
    const model = modelById.get(offer.modelId);
    if (!model) continue;
    if (
      (offer.price.cacheRead === null || offer.price.cacheRead === undefined) &&
      profile.shares.cacheRead > 0
    ) {
      missingCachePrices.push({
        modelId: model.id,
        modelName: model.name,
        provider: offer.provider,
        tokenClass: "cacheRead",
        fallback:
          config.pricing.cacheReadUnknown === "fraction"
            ? `${(config.pricing.cacheReadFraction * 100).toFixed(2)}% of input`
            : config.pricing.cacheReadUnknown,
      });
    }
    if (
      (offer.price.cacheWrite === null || offer.price.cacheWrite === undefined) &&
      profile.shares.cacheWrite > 0
    ) {
      missingCachePrices.push({
        modelId: model.id,
        modelName: model.name,
        provider: offer.provider,
        tokenClass: "cacheWrite",
        fallback: config.pricing.cacheWriteUnknown,
      });
    }
  }

  const excludedMap = new Map<string, CoverageExclusion>();
  const offerById = new Map(catalog.offers.map((offer) => [offer.id, offer]));
  for (const category of evaluation.categories) {
    for (const exclusion of category.exclusions) {
      const key = `${exclusion.modelId}\u0000${exclusion.scoreVariant ?? ""}\u0000${exclusion.offerId}\u0000${exclusion.reason}`;
      if (!excludedMap.has(key)) {
        excludedMap.set(key, {
          modelId: exclusion.modelId,
          modelName: exclusion.modelName,
          scoreVariant: exclusion.scoreVariant ?? null,
          offerId: exclusion.offerId,
          provider: offerById.get(exclusion.offerId)?.provider ?? "unknown",
          fundingClass: exclusion.fundingClass,
          reason: exclusion.reason,
        });
      }
    }
  }
  for (const exclusion of catalog.excludedOffers) {
    const key = `${exclusion.modelId}\u0000\u0000${exclusion.offerId}\u0000${exclusion.reason}`;
    if (!excludedMap.has(key)) {
      excludedMap.set(key, {
        modelId: exclusion.modelId,
        modelName: modelById.get(exclusion.modelId)?.name ?? exclusion.modelId,
        scoreVariant: null,
        offerId: exclusion.offerId,
        provider: exclusion.provider,
        fundingClass: null,
        reason: exclusion.reason,
      });
    }
  }
  const excludedOffers = [...excludedMap.values()].sort(
    (a, b) =>
      a.modelId.localeCompare(b.modelId) ||
      a.offerId.localeCompare(b.offerId) ||
      a.reason.localeCompare(b.reason),
  );

  const referenceOnly = catalog.offers
    .filter((offer) => !offer.fundable)
    .sort((a, b) => a.id.localeCompare(b.id));
  const staleSources = catalog.sources.filter(
    (source) => source.status === "stale" || source.status === "skipped",
  );
  const failedSources = catalog.sources.filter((source) => source.status === "failed");

  const counts: Record<string, number> = {
    unmatchedModels: catalog.unresolved.length,
    unscoredModels: unscoredModels.length,
    staleSources: staleSources.length,
    failedSources: failedSources.length,
    missingCachePrices: missingCachePrices.length,
    excludedOffers: excludedOffers.length,
    invalidOffers: catalog.excludedOffers.length,
    catalogWarnings: catalog.warnings.length,
    referenceOnlyOffers: referenceOnly.length,
    referenceOnlyProviders: new Set(referenceOnly.map((offer) => offer.provider)).size,
    unmatchedBenchmarks: catalog.unmatchedBenchmarks.length,
    unscoredFundableOffers: fundableOffers.filter((offer) => !scoredModelIds.has(offer.modelId))
      .length,
  };

  const notes: string[] = [];
  notes.push(
    `Coverage is scoped to ${catalog.counts.models} models and ${catalog.counts.offers} offers; ${catalog.counts.fundableOffers} offers are fundable and ${catalog.counts.referenceOnlyOffers} are reference-only.`,
  );
  if ((counts.referenceOnlyOffers ?? 0) > 0) {
    notes.push(
      "Reference-only offers never enter category ranking; they remain in the catalog for context and future funding configuration.",
    );
  }
  if (catalog.excludedOffers.length > 0) {
    notes.push(
      `${catalog.excludedOffers.length} offer(s) were dropped before ranking because their prices were invalid; they are listed under excluded offers.`,
    );
  }
  for (const warning of catalog.warnings) {
    if (warning.kind === "null-index" || warning.kind === "missing-field") {
      notes.push(`${warning.sourceId}: ${warning.detail}`);
    }
  }
  if (unscoredModels.length > 0) {
    notes.push(
      `${unscoredModels.length} fundable model(s) have no ${evaluation.scoreName} score; they are excluded from scored categories and sort after scored models in categories without a score criterion.`,
    );
  }
  notes.push(
    `Fundable providers: ${[...providers].sort().join(", ") || "none"} (${providers.size}).`,
  );

  return {
    unmatchedModels: catalog.unresolved.slice(0, limit),
    unscoredModels: unscoredModels.slice(0, limit),
    staleSources,
    failedSources,
    missingCachePrices: missingCachePrices.slice(0, limit),
    excludedOffers: excludedOffers.slice(0, limit),
    warnings: catalog.warnings.slice(0, limit),
    referenceOnlyOffers: referenceOnly.slice(0, limit).map((offer) => ({
      provider: offer.provider,
      modelId: offer.modelId,
      offerId: offer.id,
      reason: offer.referenceOnlyReason ?? "no configured funding path",
    })),
    unmatchedBenchmarks: catalog.unmatchedBenchmarks.slice(0, limit),
    counts,
    notes,
  };
}
