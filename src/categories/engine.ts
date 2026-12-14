import type { CategoryConfig, CleverfitConfig, CostCeilingConfig } from "../config/types";
import { effectivePrice, fundingSourceMap, type PricingContext } from "../pricing/engine";
import type {
  CalibrationResult,
  CalibrationRow,
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  CategoryAlternative,
  CategoryEntry,
  CategoryExclusion,
  CategoryResult,
  CategoryThresholds,
  ClosestCandidate,
  EffectivePrice,
  Frontier,
  FundingType,
  ScoreView,
  WorkloadProfile,
} from "../types";
import {
  compareStrings,
  formatUsd,
  median,
  modelVariantKey,
  round,
  shortScoreVariant,
  withScoreVariant,
} from "../util/text";

export interface CategoryEvaluation {
  categories: CategoryResult[];
  frontier: Frontier | null;
  /** Why no frontier was determined (for example a pinned model that cannot anchor), when applicable. */
  frontierNote?: string | null;
  calibration: CalibrationResult;
  workhorseFloor: number | null;
  scoreName: string;
}

interface Candidate {
  model: CatalogModel;
  offer: CatalogOffer;
  price: EffectivePrice;
  score: ScoreView;
  fundingClass: FundingType;
}

interface Failure {
  dimension: string;
  reason: string;
}

/**
 * Score views keyed by (modelId, variant). Every distinct raw variant among a
 * model's score rows gets its own view; a null/absent variant is the
 * unspecified-variant view. Speed falls back within the same variant only
 * (configured row, then headline row, then any row of that variant), so a
 * variant never inherits another variant's speed.
 */
function scoreViews(catalog: Catalog, scoreName: string): Map<string, ScoreView> {
  const byModelVariant = new Map<string, Map<string, CatalogScore[]>>();
  for (const score of catalog.scores) {
    const byVariant = byModelVariant.get(score.modelId) ?? new Map<string, CatalogScore[]>();
    const variantKey = score.variant ?? "";
    const list = byVariant.get(variantKey) ?? [];
    list.push(score);
    byVariant.set(variantKey, list);
    byModelVariant.set(score.modelId, byVariant);
  }
  const views = new Map<string, ScoreView>();
  for (const [modelId, byVariant] of byModelVariant.entries()) {
    for (const [variantKey, scores] of byVariant.entries()) {
      const variant = variantKey.length > 0 ? variantKey : null;
      const chosen = scores.find((score) => score.scoreName === scoreName) ?? null;
      const headline = scores.find(
        (score) => score.scoreName === "artificial_analysis_intelligence_index",
      );
      const withSpeed = scores.find(
        (score) => score.speedTokensPerSecond !== null && score.speedTokensPerSecond !== undefined,
      );
      const speed =
        chosen?.speedTokensPerSecond ??
        headline?.speedTokensPerSecond ??
        withSpeed?.speedTokensPerSecond ??
        null;
      views.set(modelVariantKey(modelId, variant), {
        modelId,
        variant,
        score: chosen?.score ?? null,
        speed: speed ?? null,
        scoreName,
        source: chosen?.source ?? null,
        dimension: chosen?.dimension ?? null,
        fetchedAt: chosen?.fetchedAt ?? null,
      });
    }
  }
  return views;
}

function emptyScore(modelId: string, scoreName: string): ScoreView {
  return {
    modelId,
    variant: null,
    score: null,
    speed: null,
    scoreName,
    source: null,
    dimension: null,
    fetchedAt: null,
  };
}

/** All score views for one base model, variant-ascending; a single null-variant unscored view when the model has no scores. */
function viewsForModel(
  views: Map<string, ScoreView>,
  modelId: string,
  scoreName: string,
): ScoreView[] {
  const found = [...views.values()]
    .filter((view) => view.modelId === modelId)
    .sort((a, b) => compareStrings(a.variant ?? "", b.variant ?? ""));
  return found.length > 0 ? found : [emptyScore(modelId, scoreName)];
}

function paidScoredFloor(catalog: Catalog, views: Map<string, ScoreView>): number | null {
  const paidModels = new Set(
    catalog.offers
      .filter(
        (offer) =>
          offer.fundable &&
          (offer.fundingClass === "subscription" || offer.fundingClass === "payg"),
      )
      .map((offer) => offer.modelId),
  );
  const values: number[] = [];
  for (const view of views.values()) {
    if (!paidModels.has(view.modelId)) continue;
    if (view.score !== null && view.score !== undefined) values.push(view.score);
  }
  return median(values);
}

function offerVariant(offer: CatalogOffer): string | null {
  if (offer.variant) return offer.variant;
  const match = offer.id.match(/:([A-Za-z0-9_-]+)(?:\/|$)/);
  return match ? (match[1] ?? null) : null;
}

function isBatchLike(offer: CatalogOffer): boolean {
  const variant = offerVariant(offer)?.toLowerCase() ?? "";
  return variant === "batch" || variant === "free" || offer.fundingClass === "free";
}

/**
 * Batch (discounted bulk) offers are never category representatives. This
 * reuses the frontier anchor's batch detection via offerVariant; unlike
 * isBatchLike it does not treat free offers as batch-like, because free
 * offers are legitimate representatives (the free category consists of them)
 * while the anchor excludes them only to find a paid standard offer.
 */
function isBatchOffer(offer: CatalogOffer): boolean {
  return offerVariant(offer)?.toLowerCase() === "batch";
}

function computeFrontier(
  config: CleverfitConfig,
  catalog: Catalog,
  ctx: PricingContext,
  views: Map<string, ScoreView>,
): { frontier: Frontier | null; note: string | null } {
  const scope = config.catalog.frontierScope;
  const pinnedId = config.catalog.frontierModel ?? null;
  const fundableModelIds = new Set(
    catalog.offers.filter((offer) => offer.fundable).map((offer) => offer.modelId),
  );
  const offersByModel = new Map<string, CatalogOffer[]>();
  for (const offer of catalog.offers) {
    const list = offersByModel.get(offer.modelId) ?? [];
    list.push(offer);
    offersByModel.set(offer.modelId, list);
  }

  interface Row {
    model: CatalogModel;
    view: ScoreView;
    offers: CatalogOffer[];
    listBlended: number | null;
    effectiveBlended: number | null;
    offer: CatalogOffer | null;
  }

  const rows: Row[] = [];
  for (const model of catalog.models) {
    if (scope === "fundable" && !fundableModelIds.has(model.id)) continue;
    // Frontier rows are per (model, variant): the anchor is one specific
    // variant entry, priced on the model's shared anchor offer.
    const modelViews = [...views.values()]
      .filter((view) => view.modelId === model.id && view.score !== null)
      .sort((a, b) => compareStrings(a.variant ?? "", b.variant ?? ""));
    if (modelViews.length === 0) continue;
    const offers = offersByModel.get(model.id) ?? [];
    if (offers.length === 0 && scope === "fundable") continue;
    const fundable = offers.filter((offer) => offer.fundable);
    const base = fundable.length > 0 ? fundable : offers;
    const unvariant = base.filter(
      (offer) => offerVariant(offer) === null && offer.fundingClass !== "free",
    );
    const standard = unvariant.length > 0 ? unvariant : base.filter((offer) => !isBatchLike(offer));
    const anchorOffers = standard.length > 0 ? standard : base;
    let anchor: {
      listBlended: number | null;
      effectiveBlended: number | null;
      offer: CatalogOffer | null;
    } | null = null;
    for (const offer of anchorOffers) {
      const price = effectivePrice(offer, ctx, model.name);
      const listBlended = Number.isFinite(price.list.blended) ? price.list.blended : null;
      const effectiveBlended = price.available ? price.effective.blended : null;
      if (!anchor) {
        anchor = { listBlended, effectiveBlended, offer };
        continue;
      }
      const currentKey = anchor.listBlended ?? Number.POSITIVE_INFINITY;
      const candidateKey = listBlended ?? Number.POSITIVE_INFINITY;
      if (candidateKey < currentKey) {
        anchor = { listBlended, effectiveBlended, offer };
      }
    }
    for (const view of modelViews) {
      rows.push({
        model,
        view,
        offers,
        listBlended: anchor?.listBlended ?? null,
        effectiveBlended: anchor?.effectiveBlended ?? null,
        offer: anchor?.offer ?? null,
      });
    }
  }

  rows.sort((a, b) => {
    const scoreDelta = (b.view.score ?? 0) - (a.view.score ?? 0);
    if (scoreDelta !== 0) return scoreDelta;
    const aPrice = a.listBlended ?? Number.POSITIVE_INFINITY;
    const bPrice = b.listBlended ?? Number.POSITIVE_INFINITY;
    if (aPrice !== bPrice) return aPrice - bPrice;
    const aSpeed = a.view.speed ?? Number.NEGATIVE_INFINITY;
    const bSpeed = b.view.speed ?? Number.NEGATIVE_INFINITY;
    if (aSpeed !== bSpeed) return bSpeed - aSpeed;
    return (
      compareStrings(a.model.id, b.model.id) ||
      compareStrings(a.view.variant ?? "", b.view.variant ?? "")
    );
  });

  let top: Row | undefined;
  if (pinnedId !== null) {
    const pinnedModel = catalog.models.find(
      (model) => model.id.toLowerCase() === pinnedId.toLowerCase(),
    );
    if (!pinnedModel) {
      return {
        frontier: null,
        note: `Pinned frontier model ${pinnedId} is not present in the catalog; no frontier was determined.`,
      };
    }
    if (scope === "fundable" && !fundableModelIds.has(pinnedModel.id)) {
      return {
        frontier: null,
        note: `Pinned frontier model ${pinnedId} is not fundable and is outside the fundable frontier scope; no frontier was determined.`,
      };
    }
    // Pinning is by base model id: with per-variant rows (sorted by score
    // descending, then the shared anchor price, then speed descending, then
    // variant), the first row for the pinned model is its deterministic
    // highest-scoring variant row.
    const pinnedViews = [...views.values()].filter(
      (view) => view.modelId === pinnedModel.id && view.score !== null,
    );
    if (pinnedViews.length === 0) {
      return {
        frontier: null,
        note: `Pinned frontier model ${pinnedId} has no ${config.catalog.scoreName} score; no frontier was determined.`,
      };
    }
    top = rows.find((row) => row.model.id === pinnedModel.id);
    if (!top) {
      return {
        frontier: null,
        note: `Pinned frontier model ${pinnedId} could not be determined in the ${scope} scope; no frontier was determined.`,
      };
    }
  } else {
    top = rows[0];
  }
  if (!top) return { frontier: null, note: null };
  const notes: string[] = [
    pinnedId !== null
      ? `Frontier benchmark pinned to ${pinnedId}.`
      : "Frontier benchmark automatic: highest-scored model in scope.",
    `Scope: ${scope === "fundable" ? "fundable models only" : "full catalog"}.`,
    `Price basis: ${config.catalog.frontierPriceBasis === "list" ? "published list price" : "subscription-effective price"}.`,
  ];
  if (top.view.variant) {
    notes.push(
      `Reasoning-effort variant: ${top.view.variant} (the raw score variant of this frontier entry; the report's offer-variant column describes the price anchor offer, not this variant).`,
    );
  }
  let listBlended = top.listBlended;
  let effectiveBlended = top.effectiveBlended;
  let chosenOffer = top.offer;
  if (config.catalog.frontierPriceBasis === "effective") {
    let best: { offer: CatalogOffer; value: number } | null = null;
    const fundable = top.offers.filter((offer) => offer.fundable);
    const base = fundable.length > 0 ? fundable : top.offers;
    const unvariant = base.filter(
      (offer) => offerVariant(offer) === null && offer.fundingClass !== "free",
    );
    const standard = unvariant.length > 0 ? unvariant : base.filter((offer) => !isBatchLike(offer));
    const anchorOffers = standard.length > 0 ? standard : base;
    for (const offer of anchorOffers) {
      const price = effectivePrice(offer, ctx, top.model.name);
      if (!price.available) continue;
      if (!best || price.effective.blended < best.value) {
        best = { offer, value: price.effective.blended };
      }
    }
    if (best) {
      chosenOffer = best.offer;
      effectiveBlended = best.value;
      listBlended = effectivePrice(best.offer, ctx, top.model.name).list.blended;
    } else {
      notes.push(
        "No subscription-effective price was available for the frontier; the list price basis is used.",
      );
      effectiveBlended = listBlended;
    }
  }
  if (config.catalog.frontierPriceBasis === "list" && listBlended === null) {
    notes.push(
      "The frontier has no published list price; its subscription-effective price is used as the relative ceiling basis.",
    );
    listBlended = effectiveBlended;
  }
  if (chosenOffer === null) {
    notes.push("The frontier has no fundable offer; it is a capability reference only.");
  } else {
    const variant = offerVariant(chosenOffer);
    notes.push(
      `Price anchor offer: ${chosenOffer.id}${variant ? ` (offer variant ${variant})` : " (standard interactive offer)"}.`,
    );
    if (!chosenOffer.fundable) {
      notes.push(
        "No fundable offer was available for this frontier; the anchor uses a reference-only offer.",
      );
    }
    if (chosenOffer.fundingClass === "free") {
      notes.push(
        "No paid standard fundable offer was available; the relative ceiling falls back to a free offer.",
      );
    }
    if (variant !== null) {
      notes.push(
        `No unvariant fundable offer was available; the relative ceiling falls back to the ${variant} offer variant.`,
      );
    }
  }
  return {
    frontier: {
      modelId: top.model.id,
      modelName: top.model.name,
      ...(pinnedId !== null ? { pinnedModelId: pinnedId } : {}),
      score: top.view.score ?? 0,
      speed: top.view.speed,
      scope,
      priceBasis: config.catalog.frontierPriceBasis,
      listBlended: listBlended === null ? null : round(listBlended, 8),
      effectiveBlended: effectiveBlended === null ? null : round(effectiveBlended, 8),
      offerId: chosenOffer?.id ?? null,
      fundingSourceId: chosenOffer?.fundingSourceId ?? null,
      variant: chosenOffer ? offerVariant(chosenOffer) : null,
      scoreVariant: top.view.variant,
      fetchedAt: chosenOffer?.sourceFetchedAt ?? null,
      notes,
    },
    note: null,
  };
}

function resolveCeiling(
  ceiling: CostCeilingConfig | null,
  frontier: Frontier | null,
): { resolved: number | null; note: string | null } {
  if (!ceiling) return { resolved: null, note: null };
  if (ceiling.kind === "absolute") {
    return { resolved: ceiling.usdPer1mBlended, note: null };
  }
  const ratio = ceiling.ratio ?? 0;
  const basis = frontier?.listBlended ?? frontier?.effectiveBlended ?? null;
  if (basis === null) {
    return {
      resolved: null,
      note: "A relative cost ceiling was configured but the frontier has no usable price; the ceiling is not applied.",
    };
  }
  const usedFallback =
    frontier?.listBlended === null && frontier?.effectiveBlended !== null
      ? " (frontier list price unavailable; subscription-effective basis used)"
      : "";
  const anchor = frontier?.offerId
    ? ` from ${frontier.offerId}${frontier.variant ? ` (offer variant ${frontier.variant})` : ""}`
    : "";
  return {
    resolved: basis * ratio,
    note: `Relative ceiling = frontier ${formatUsd(basis)}/1M${anchor} × ${ratio} = ${formatUsd(basis * ratio)}/1M${usedFallback}.`,
  };
}

function resolveMinScore(
  category: CategoryConfig,
  frontier: Frontier | null,
  paidFloor: number | null,
): { value: number | null; rule: CategoryThresholds["minScoreRule"]; note: string | null } {
  if (category.minScore === "median_fundable_paid") {
    return {
      value: paidFloor,
      rule: "median_fundable_paid",
      note:
        paidFloor === null
          ? "No scored fundable paid offers were available to derive the median score floor."
          : `Score floor derived as the median of ${paidFloor.toFixed(2)} from scored fundable paid offers.`,
    };
  }
  if (typeof category.minScore === "number") {
    return { value: category.minScore, rule: "fixed", note: null };
  }
  if (category.scoreDelta !== null && frontier) {
    const fraction = category.scoreFraction ?? 0.9;
    const value = Math.max(frontier.score - category.scoreDelta, frontier.score * fraction);
    return {
      value,
      rule: "frontier_delta",
      note: `Score floor = max(frontier ${frontier.score.toFixed(2)} − ${category.scoreDelta}, frontier × ${fraction}) = ${value.toFixed(2)}.`,
    };
  }
  return {
    value: null,
    rule: category.scoreDelta !== null ? "frontier_delta" : "none",
    note: null,
  };
}

function hasFeature(model: CatalogModel, feature: string): boolean {
  const capabilities = model.capabilities;
  if (!capabilities) return false;
  if (feature === "tools") return capabilities.tools === true;
  if (feature === "reasoning") return capabilities.reasoning === true;
  if (feature === "structured_output") return capabilities.structuredOutput === true;
  if (feature === "streaming") return capabilities.streaming === true;
  if (feature === "attachments") return capabilities.attachments === true;
  return false;
}

function eligibilityFailures(
  category: CategoryConfig,
  thresholds: CategoryThresholds,
  candidate: Candidate,
): Failure[] {
  const { model, offer, price, score } = candidate;
  const failures: Failure[] = [];
  if (thresholds.minScore !== null) {
    if (score.score === null) {
      failures.push({
        dimension: "score",
        reason: `no ${score.scoreName} score; category floor is ${thresholds.minScore.toFixed(2)}`,
      });
    } else if (score.score < thresholds.minScore) {
      failures.push({
        dimension: "score",
        reason: `score ${score.score.toFixed(2)} is below the category floor ${thresholds.minScore.toFixed(2)}`,
      });
    }
  }
  if (thresholds.minSpeed !== null && thresholds.minSpeed > 0) {
    // An unmeasured (null) speed does not fail the floor; a known speed below it does.
    if (score.speed !== null && score.speed < thresholds.minSpeed) {
      failures.push({
        dimension: "speed",
        reason: `speed ${score.speed.toFixed(1)} tokens/s is below the floor ${thresholds.minSpeed}`,
      });
    }
  }
  if (thresholds.minContext !== null && thresholds.minContext > 0) {
    if (model.contextWindow === null || model.contextWindow === undefined) {
      failures.push({ dimension: "context", reason: "context window is unknown" });
    } else if (model.contextWindow < thresholds.minContext) {
      failures.push({
        dimension: "context",
        reason: `context ${model.contextWindow.toLocaleString("en-US")} is below the minimum ${thresholds.minContext.toLocaleString("en-US")}`,
      });
    }
  }
  for (const feature of category.features) {
    if (!hasFeature(model, feature)) {
      failures.push({ dimension: "features", reason: `required feature "${feature}" is missing` });
    }
  }
  if (category.excludeTraining && offer.constraints.training === true) {
    failures.push({ dimension: "constraints", reason: "provider trains on request data" });
  }
  if (category.requireZdr && offer.constraints.zdr !== true) {
    failures.push({ dimension: "constraints", reason: "zero data retention is not available" });
  }
  if (category.minRateLimitRpm !== null && category.minRateLimitRpm > 0) {
    const rateLimit = offer.constraints.rateLimit ?? null;
    const match = rateLimit?.match(/([0-9]+(?:\.[0-9]+)?)/);
    const rpm = match ? Number(match[1]) : null;
    if (rpm === null) {
      failures.push({
        dimension: "constraints",
        reason: `rate limit is unknown; category requires at least ${category.minRateLimitRpm} RPM`,
      });
    } else if (rpm < category.minRateLimitRpm) {
      failures.push({
        dimension: "constraints",
        reason: `rate limit ${rpm} RPM is below the required ${category.minRateLimitRpm} RPM`,
      });
    }
  }
  if (offer.constraints.limitedRegions === true && category.deniedRegions.length > 0) {
    const deniesLimited = category.deniedRegions.some(
      (region) => region === "limited" || region === "restricted",
    );
    if (deniesLimited) {
      failures.push({
        dimension: "constraints",
        reason: "provider is limited to excluded regions",
      });
    }
  }
  if (!price.available) {
    failures.push({
      dimension: "price",
      reason: price.unavailableReason ?? "effective price is unavailable",
    });
  } else if (thresholds.resolvedCeilingUsd !== null) {
    if (price.effective.blended > thresholds.resolvedCeilingUsd) {
      failures.push({
        dimension: "price",
        reason: `effective blended ${formatUsd(price.effective.blended)}/1M is above the ceiling ${formatUsd(thresholds.resolvedCeilingUsd)}/1M`,
      });
    }
  }
  return failures;
}

function fundingIndexOf(category: CategoryConfig, fundingClass: FundingType): number {
  const index = category.funding.indexOf(fundingClass);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function effectiveOf(candidate: Candidate): number {
  return candidate.price.available ? candidate.price.effective.blended : Number.POSITIVE_INFINITY;
}

function comparePriceValues(a: number, b: number): number {
  if (a === b) return 0;
  return a - b;
}

/**
 * Representative-offer order. By default: funding order, then effective
 * price, then offer id. When rank_by_funding is false, funding class is
 * not a ranking key, so the representative is simply the lowest effective
 * price (unavailable last), then offer id. Batch offers never reach this
 * comparison: callers exclude them before choosing a representative.
 */
function compareRepresentative(category: CategoryConfig, a: Candidate, b: Candidate): number {
  if (category.rankByFunding !== false) {
    const fundingDelta =
      fundingIndexOf(category, a.fundingClass) - fundingIndexOf(category, b.fundingClass);
    if (fundingDelta !== 0) return fundingDelta;
  }
  const priceDelta = comparePriceValues(effectiveOf(a), effectiveOf(b));
  if (priceDelta !== 0) return priceDelta;
  return compareStrings(a.offer.id, b.offer.id);
}

/** Representative offer per (model, variant): variants of one model stand on their own. */
function representativePerModelVariant(
  candidates: Candidate[],
  category: CategoryConfig,
): Candidate[] {
  const byModelVariant = new Map<string, Candidate>();
  for (const candidate of candidates) {
    // Batch offers are never representatives; a (model, variant) whose
    // offers in this category are all batch produces no ranked entry.
    if (isBatchOffer(candidate.offer)) continue;
    const key = modelVariantKey(candidate.model.id, candidate.score.variant);
    const existing = byModelVariant.get(key);
    if (!existing || compareRepresentative(category, candidate, existing) < 0) {
      byModelVariant.set(key, candidate);
    }
  }
  return [...byModelVariant.values()];
}

function compareCandidates(a: Candidate, b: Candidate, selection: string): number {
  const price = (c: Candidate) =>
    c.price.available ? c.price.effective.blended : Number.POSITIVE_INFINITY;
  const speed = (c: Candidate) => c.score.speed ?? Number.NEGATIVE_INFINITY;
  const score = (c: Candidate) => c.score.score ?? Number.NEGATIVE_INFINITY;
  if (selection === "lowest_price") {
    const p = price(a) - price(b);
    if (p !== 0) return p;
    const s = score(b) - score(a);
    if (s !== 0) return s;
    const sp = speed(b) - speed(a);
    if (sp !== 0) return sp;
  } else if (selection === "fastest") {
    const sp = speed(b) - speed(a);
    if (sp !== 0) return sp;
    const s = score(b) - score(a);
    if (s !== 0) return s;
    const p = price(a) - price(b);
    if (p !== 0) return p;
  } else {
    const s = score(b) - score(a);
    if (s !== 0) return s;
    const p = price(a) - price(b);
    if (p !== 0) return p;
    const sp = speed(b) - speed(a);
    if (sp !== 0) return sp;
  }
  return (
    compareStrings(a.model.id, b.model.id) ||
    compareStrings(a.score.variant ?? "", b.score.variant ?? "") ||
    compareStrings(a.offer.id, b.offer.id)
  );
}

/**
 * Relative shortfall on a near-miss candidate's one failing dimension, for
 * closeness ranking: score (floor - score) / floor, price
 * (price - ceiling) / ceiling, speed (floor - speed) / floor, context
 * (minimum - actual) / minimum. Returns null when the shortfall is not
 * measurable — a missing score/speed/context value, an unavailable price,
 * a non-positive floor/ceiling, or a binary failure (features,
 * constraints) — which sorts after every numeric miss.
 */
function nearMissDistance(
  candidate: Candidate,
  failure: Failure,
  thresholds: CategoryThresholds,
): number | null {
  const finite = (value: number): number | null => (Number.isFinite(value) ? value : null);
  switch (failure.dimension) {
    case "score": {
      const floor = thresholds.minScore;
      const score = candidate.score.score;
      if (floor === null || floor <= 0 || score === null) return null;
      return finite((floor - score) / floor);
    }
    case "price": {
      const ceiling = thresholds.resolvedCeilingUsd;
      if (!candidate.price.available || ceiling === null || ceiling <= 0) return null;
      return finite((candidate.price.effective.blended - ceiling) / ceiling);
    }
    case "speed": {
      const floor = thresholds.minSpeed;
      const speed = candidate.score.speed;
      if (floor === null || floor <= 0 || speed === null) return null;
      return finite((floor - speed) / floor);
    }
    case "context": {
      const minimum = thresholds.minContext;
      const actual = candidate.model.contextWindow;
      if (minimum === null || minimum <= 0 || actual === null || actual === undefined) return null;
      return finite((minimum - actual) / minimum);
    }
    default:
      return null;
  }
}

function constraintsFor(offer: CatalogOffer): string[] {
  const result: string[] = [];
  if (offer.constraints.training === true) result.push("trains on request data");
  if (offer.constraints.training === false) result.push("no training on request data");
  if (offer.constraints.zdr === true) result.push("zero data retention");
  if (offer.constraints.zdr === false) result.push("no zero data retention");
  if (offer.constraints.limitedRegions === true) result.push("limited regions");
  if (offer.constraints.rateLimit) result.push(`rate limit: ${offer.constraints.rateLimit}`);
  return result;
}

function evidenceFor(candidate: Candidate, scoreName: string, minSpeed: number | null): string[] {
  const evidence: string[] = [];
  if (candidate.score.score === null) {
    evidence.push(
      `No ${scoreName}; the category does not require a score, so this model sorts after scored models.`,
    );
  } else {
    evidence.push(
      `Score ${candidate.score.score.toFixed(2)} (${scoreName}) from ${candidate.score.source ?? "unknown"}${candidate.score.fetchedAt ? `, fetched ${candidate.score.fetchedAt.slice(0, 10)}` : ""}${candidate.score.variant ? `; reasoning variant "${candidate.score.variant}"` : ""}.`,
    );
  }
  if (candidate.score.speed !== null) {
    evidence.push(`Speed ${candidate.score.speed.toFixed(1)} output tokens/s.`);
  } else if (minSpeed !== null && minSpeed > 0) {
    evidence.push("Speed is unmeasured; the category speed floor was not applied to it.");
  } else {
    evidence.push("Speed is unmeasured.");
  }
  evidence.push(
    `List blended ${formatUsd(candidate.price.list.blended)}/1M; effective blended ${formatUsd(candidate.price.effective.blended)}/1M via ${candidate.fundingClass} funding "${candidate.price.fundingSourceId}".`,
  );
  if (candidate.price.plan.outlay !== null) {
    evidence.push(
      `Plan outlay ${formatUsd(candidate.price.plan.outlay, 2)}/month; allocated rate uses allowance ${formatUsd(candidate.price.plan.allowance, 2)}/month on plan "${candidate.price.plan.allowancePlan ?? "unknown"}".`,
    );
  }
  if (candidate.price.allowanceConsumption !== null) {
    evidence.push(
      `Exclusive-use allowance consumption ${(candidate.price.allowanceConsumption * 100).toFixed(1)}% if this were the only paid model; allowance is shared across models.`,
    );
  }
  for (const fallback of candidate.price.cacheFallbacks) {
    evidence.push(`Estimated ${fallback.tokenClass} price: ${fallback.direction}.`);
  }
  if (candidate.price.contextTier.aboveContextTokens !== null) {
    evidence.push(
      `Context tier above ${candidate.price.contextTier.aboveContextTokens.toLocaleString("en-US")} tokens selected.`,
    );
  }
  if (candidate.price.time.peakFactor !== null) {
    evidence.push(
      `Peak time multiplier ${candidate.price.time.peakFactor.toFixed(2)}x; weighted ${candidate.price.time.weightedFactor.toFixed(3)}x.`,
    );
  }
  evidence.push(
    `Offer ${candidate.offer.provider} ${candidate.offer.sourceNativeModelId} (catalog ${candidate.offer.id}), source adapter ${candidate.offer.sourceId}, fetched ${candidate.offer.sourceFetchedAt.slice(0, 10)}.`,
  );
  return evidence;
}

function toEntry(
  candidate: Candidate,
  rank: number,
  scoreName: string,
  minSpeed: number | null,
): CategoryEntry {
  return {
    rank,
    modelId: candidate.model.id,
    modelName: candidate.model.name,
    scoreVariant: candidate.score.variant,
    offerId: candidate.offer.id,
    offerNativeId: candidate.offer.sourceNativeModelId,
    provider: candidate.offer.provider,
    fundingSourceId: candidate.price.fundingSourceId,
    fundingClass: candidate.fundingClass,
    score: candidate.score.score,
    speed: candidate.score.speed,
    price: candidate.price,
    allowanceConsumption: candidate.price.allowanceConsumption,
    constraints: constraintsFor(candidate.offer),
    evidence: evidenceFor(candidate, scoreName, minSpeed),
  };
}

function closestCandidates(
  failures: Array<{ candidate: Candidate; failure: Failure }>,
  limit: number,
): ClosestCandidate[] {
  const byModelVariant = new Map<string, { candidate: Candidate; failure: Failure }>();
  for (const item of failures) {
    const key = modelVariantKey(item.candidate.model.id, item.candidate.score.variant);
    const existing = byModelVariant.get(key);
    if (!existing) {
      byModelVariant.set(key, item);
      continue;
    }
    const currentScore = existing.candidate.score.score ?? Number.NEGATIVE_INFINITY;
    const nextScore = item.candidate.score.score ?? Number.NEGATIVE_INFINITY;
    if (nextScore > currentScore) byModelVariant.set(key, item);
  }
  const sorted = [...byModelVariant.values()].sort((a, b) => {
    const aScore = a.candidate.score.score ?? Number.NEGATIVE_INFINITY;
    const bScore = b.candidate.score.score ?? Number.NEGATIVE_INFINITY;
    if (aScore !== bScore) return bScore - aScore;
    return (
      compareStrings(a.candidate.model.id, b.candidate.model.id) ||
      compareStrings(a.candidate.score.variant ?? "", b.candidate.score.variant ?? "")
    );
  });
  return sorted.slice(0, limit).map(({ candidate, failure }) => ({
    modelId: candidate.model.id,
    modelName: candidate.model.name,
    scoreVariant: candidate.score.variant,
    offerId: candidate.offer.id,
    failingDimension: failure.dimension,
    detail: failure.reason,
    score: candidate.score.score,
    priceUsd: candidate.price.available ? candidate.price.effective.blended : null,
    speed: candidate.score.speed,
  }));
}

export function evaluateCategories(
  config: CleverfitConfig,
  catalog: Catalog,
  profile: WorkloadProfile,
): CategoryEvaluation {
  const scoreName = config.catalog.scoreName;
  const views = scoreViews(catalog, scoreName);
  const fundingSources = fundingSourceMap(config);
  const pricingCtx: PricingContext = { config, profile, fundingSources };
  const modelById = new Map(catalog.models.map((model) => [model.id, model]));
  const priceCache = new Map<string, EffectivePrice>();
  for (const offer of catalog.offers) {
    const model = modelById.get(offer.modelId);
    priceCache.set(offer.id, effectivePrice(offer, pricingCtx, model?.name ?? ""));
  }
  const { frontier, note: frontierNote } = computeFrontier(config, catalog, pricingCtx, views);
  const paidFloor = paidScoredFloor(catalog, views);
  const results: CategoryResult[] = [];
  const allRanked = new Map<string, CategoryEntry[]>();
  const notes: string[] = [];
  if (frontier) {
    const benchmark =
      frontier.pinnedModelId !== null && frontier.pinnedModelId !== undefined
        ? `pinned to ${frontier.pinnedModelId}`
        : "automatic (highest-scored in scope)";
    notes.push(
      `Frontier: ${withScoreVariant(frontier.modelName, frontier.scoreVariant)} (${frontier.score.toFixed(2)}), ${benchmark}, on the ${frontier.scope} scope, ${frontier.priceBasis} price basis.`,
    );
  } else if (frontierNote) {
    notes.push(frontierNote);
  } else {
    notes.push(
      "No frontier model could be determined; relative ceilings and frontier-delta floors are unavailable.",
    );
  }

  for (const category of config.categories) {
    const minScore = resolveMinScore(category, frontier, paidFloor);
    const ceiling = resolveCeiling(category.costCeiling, frontier);
    const thresholds: CategoryThresholds = {
      minScore: minScore.value,
      minScoreRule: minScore.rule,
      minSpeed: category.minSpeed,
      minContext: category.minContext,
      minRateLimitRpm: category.minRateLimitRpm,
      scoreDelta: category.scoreDelta,
      costCeiling:
        category.costCeiling === null
          ? null
          : category.costCeiling.kind === "absolute"
            ? { kind: "absolute", value: category.costCeiling.usdPer1mBlended ?? 0 }
            : { kind: "fraction_of_frontier", value: category.costCeiling.ratio ?? 0 },
      resolvedCeilingUsd: ceiling.resolved,
      maxResults: category.maxResults,
    };
    const categoryNotes: string[] = [];
    if (minScore.note) categoryNotes.push(minScore.note);
    if (ceiling.note) categoryNotes.push(ceiling.note);

    const eligible: Candidate[] = [];
    const excluded: Array<{ candidate: Candidate; failure: Failure; failures: Failure[] }> = [];
    for (const offer of catalog.offers) {
      if (!offer.fundable || !offer.fundingClass) continue;
      if (!category.funding.includes(offer.fundingClass)) continue;
      const model = modelById.get(offer.modelId);
      if (!model) continue;
      const price = priceCache.get(offer.id);
      if (!price) continue;
      // One candidate per (model, variant, offer): the same shared offer
      // produces one pooled entry per variant, each with that variant's
      // score/speed at the offer's price.
      for (const score of viewsForModel(views, model.id, scoreName)) {
        const candidate: Candidate = {
          model,
          offer,
          price,
          score,
          fundingClass: offer.fundingClass,
        };
        const failures = eligibilityFailures(category, thresholds, candidate);
        const firstFailure = failures[0];
        if (firstFailure) {
          excluded.push({ candidate, failure: firstFailure, failures });
        } else {
          eligible.push(candidate);
        }
      }
    }

    const rankedCandidates = representativePerModelVariant(eligible, category).sort((a, b) => {
      if (category.rankByFunding === false) {
        // Opted out: the selection strategy is primary (for best_score and
        // best_score_under_ceiling: score desc, price asc, speed desc), then
        // model id, variant, and offer id — funding class appears nowhere.
        // Unscored candidates sort last (score is -Infinity in the comparator).
        return compareCandidates(a, b, category.selection);
      }
      const fundingDelta =
        fundingIndexOf(category, a.fundingClass) - fundingIndexOf(category, b.fundingClass);
      if (fundingDelta !== 0) return fundingDelta;
      const priceDelta = comparePriceValues(effectiveOf(a), effectiveOf(b));
      if (priceDelta !== 0) return priceDelta;
      const selectionDelta = compareCandidates(a, b, category.selection);
      if (selectionDelta !== 0) return selectionDelta;
      return (
        compareStrings(a.model.id, b.model.id) ||
        compareStrings(a.score.variant ?? "", b.score.variant ?? "") ||
        compareStrings(a.offer.id, b.offer.id)
      );
    });

    const ranked = rankedCandidates.map((candidate, index) =>
      toEntry(candidate, index + 1, scoreName, thresholds.minSpeed),
    );
    allRanked.set(category.id, ranked);

    const rankedVariantKeys = new Set(
      rankedCandidates.map((candidate) =>
        modelVariantKey(candidate.model.id, candidate.score.variant),
      ),
    );
    const nearMissByModelVariant = new Map<string, { candidate: Candidate; failure: Failure }>();
    for (const item of excluded) {
      if (item.failures.length !== 1) continue;
      // Batch offers are never near-miss representatives either; a model
      // whose only one-failure offers are batch has no near-miss entry.
      if (isBatchOffer(item.candidate.offer)) continue;
      const key = modelVariantKey(item.candidate.model.id, item.candidate.score.variant);
      if (rankedVariantKeys.has(key)) continue;
      const failure = item.failures[0];
      if (!failure) continue;
      const existing = nearMissByModelVariant.get(key);
      if (!existing || compareRepresentative(category, item.candidate, existing.candidate) < 0) {
        nearMissByModelVariant.set(key, { candidate: item.candidate, failure });
      }
    }
    const alternatives: CategoryAlternative[] = [...nearMissByModelVariant.values()]
      .sort((a, b) => {
        // Closeness first, in every category and both ranking modes:
        // smallest relative shortfall on the failing dimension wins, and
        // misses with no measurable shortfall (missing value, unavailable
        // price, binary failure) follow all numeric misses.
        const aDistance = nearMissDistance(a.candidate, a.failure, thresholds);
        const bDistance = nearMissDistance(b.candidate, b.failure, thresholds);
        if (aDistance !== null && bDistance !== null) {
          if (aDistance !== bDistance) return aDistance - bDistance;
        } else if (aDistance !== bDistance) {
          return aDistance === null ? 1 : -1;
        }
        const aScore = a.candidate.score.score ?? Number.NEGATIVE_INFINITY;
        const bScore = b.candidate.score.score ?? Number.NEGATIVE_INFINITY;
        if (aScore !== bScore) return bScore - aScore;
        const priceDelta = comparePriceValues(effectiveOf(a.candidate), effectiveOf(b.candidate));
        if (priceDelta !== 0) return priceDelta;
        const aSpeed = a.candidate.score.speed ?? Number.NEGATIVE_INFINITY;
        const bSpeed = b.candidate.score.speed ?? Number.NEGATIVE_INFINITY;
        if (aSpeed !== bSpeed) return bSpeed - aSpeed;
        return (
          compareStrings(a.candidate.model.id, b.candidate.model.id) ||
          compareStrings(a.candidate.score.variant ?? "", b.candidate.score.variant ?? "")
        );
      })
      .slice(0, 5)
      .map(({ candidate, failure }) => ({
        entry: toEntry(candidate, 1, scoreName, thresholds.minSpeed),
        failingDimension: failure.dimension,
        detail: failure.reason,
      }));

    const exclusionList: CategoryExclusion[] = excluded
      .slice(0, config.coverage.maxItemsPerSection)
      .map(({ candidate, failure }) => ({
        modelId: candidate.model.id,
        modelName: candidate.model.name,
        scoreVariant: candidate.score.variant,
        offerId: candidate.offer.id,
        fundingClass: candidate.fundingClass,
        reason: failure.reason,
      }));

    const result: CategoryResult = {
      id: category.id,
      name: category.name,
      intendedUse: category.intendedUse,
      fundingOrder: [...category.funding],
      rankByFunding: category.rankByFunding,
      selection: category.selection,
      thresholds,
      ranked: ranked.slice(0, category.maxResults),
      qualifyingCount: ranked.length,
      alternatives,
      closest: closestCandidates(excluded, 5),
      excludedCount: excluded.length,
      exclusions: exclusionList,
      notes: categoryNotes,
    };
    results.push(result);
  }

  const calibration = buildCalibration(config, results, allRanked, views);
  notes.push(...calibration.notes);
  return {
    categories: results,
    frontier,
    frontierNote,
    calibration: { rows: calibration.rows, notes: calibration.notes },
    workhorseFloor: paidFloor,
    scoreName,
  };
}

function findCategory(config: CleverfitConfig, label: string): CategoryConfig | null {
  return (
    config.categories.find((category) => category.id === label) ??
    config.categories.find((category) => category.id === label.replaceAll("_", "-")) ??
    config.categories.find(
      (category) => category.id.replaceAll("_", "-") === label.replaceAll("_", "-"),
    ) ??
    null
  );
}

function buildCalibration(
  config: CleverfitConfig,
  results: CategoryResult[],
  allRanked: Map<string, CategoryEntry[]>,
  views: Map<string, ScoreView>,
): { rows: CalibrationRow[]; notes: string[] } {
  const rows: CalibrationRow[] = [];
  const notes: string[] = [];
  const placementsByModel = new Map<string, Array<{ categoryId: string; entry: CategoryEntry }>>();
  for (const result of results) {
    for (const entry of allRanked.get(result.id) ?? []) {
      const list = placementsByModel.get(entry.modelId) ?? [];
      list.push({ categoryId: result.id, entry });
      placementsByModel.set(entry.modelId, list);
    }
  }

  for (const [label, rawExamples] of Object.entries(config.calibration.examples)) {
    const expectedCategory = findCategory(config, label);
    const examples = Array.isArray(rawExamples) ? rawExamples : [rawExamples];
    for (const example of examples) {
      if (example === "best-free") {
        const freeResult =
          results.find((result) => result.id === "free") ??
          results.find(
            (result) => result.fundingOrder.length === 1 && result.fundingOrder[0] === "free",
          ) ??
          results.find((result) => result.name.toLowerCase().includes("free"));
        const pick = freeResult?.ranked[0] ?? null;
        const pickShort = pick ? shortScoreVariant(pick.scoreVariant) : null;
        rows.push({
          example: "Best free model",
          expected: expectedCategory?.id ?? label,
          placement:
            freeResult && pick
              ? `${freeResult.id} (#${pick.rank})${pickShort ? ` (${pickShort})` : ""}`
              : "no free pick",
          modelId: pick?.modelId ?? null,
          modelName: pick?.modelName ?? null,
          scoreVariant: pick?.scoreVariant ?? null,
          score: pick?.score ?? null,
          effectivePriceUsd: pick?.price.effective.blended ?? null,
        });
        continue;
      }
      // Calibration matching stays by base model id: every variant entry of
      // the model is a placement candidate, and the placed entry flags its
      // own variant.
      const placements = placementsByModel.get(example) ?? [];
      const placement =
        (expectedCategory
          ? placements.find((item) => item.categoryId === expectedCategory.id)
          : undefined) ??
        placements[0] ??
        null;
      const bestView =
        viewsForModel(views, example, config.catalog.scoreName).sort(
          (a, b) =>
            (b.score ?? Number.NEGATIVE_INFINITY) - (a.score ?? Number.NEGATIVE_INFINITY) ||
            compareStrings(a.variant ?? "", b.variant ?? ""),
        )[0] ?? null;
      const placementShort = placement ? shortScoreVariant(placement.entry.scoreVariant) : null;
      rows.push({
        example,
        expected: expectedCategory?.id ?? label,
        placement: placement
          ? `${placement.categoryId} (#${placement.entry.rank})${placementShort ? ` (${placementShort})` : ""}`
          : "not ranked",
        modelId: example,
        modelName: placement?.entry.modelName ?? null,
        scoreVariant: placement?.entry.scoreVariant ?? bestView?.variant ?? null,
        score: placement?.entry.score ?? bestView?.score ?? null,
        effectivePriceUsd: placement?.entry.price.effective.blended ?? null,
      });
      if (!placement) {
        notes.push(
          `Calibration example "${example}" (expected ${expectedCategory?.id ?? label}) did not qualify in any category.`,
        );
      } else if (expectedCategory && placement.categoryId !== expectedCategory.id) {
        notes.push(
          `Calibration example "${example}" was expected in "${expectedCategory.id}" but is currently placed in "${placement.categoryId}".`,
        );
      }
    }
  }
  if (rows.length === 0) notes.push("No calibration examples are configured.");
  return { rows, notes };
}
