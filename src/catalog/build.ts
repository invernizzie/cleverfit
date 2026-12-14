import type { CleverfitConfig } from "../config/types";
import { isDedicatedKind, sourceKindProvider } from "../sources/registry";
import type {
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  FundingType,
  Modalities,
  NormalizedSourceData,
  PriceSchedule,
  SourceModel,
  SourceOffer,
  SourceScore,
  SourceStatus,
  SourceWarning,
  UnresolvedModel,
} from "../types";
import { normalizeName, normalizeScoreName, unique } from "../util/text";
import { type BudgetBenchmarkInput, benchmarkToCatalogScore } from "./benchmarks";

export interface CatalogSourceInput {
  sourceId: string;
  sourceKind: string;
  status: SourceStatus;
  data: NormalizedSourceData;
}

export interface BuildCatalogOptions {
  config: CleverfitConfig;
  sources: CatalogSourceInput[];
  generatedAt: string;
  benchmarkScores?: BudgetBenchmarkInput[];
  benchmarkWarnings?: string[];
}

export interface BuildCatalogResult {
  catalog: Catalog;
  unmatchedBenchmarks: Array<{
    source: string;
    name: string;
    slug: string | null;
    scoreName: string;
  }>;
}

interface ModelRecord {
  sourceId: string;
  sourceKind: string;
  model: SourceModel;
  provider: string | null;
  priority: number;
}

interface FundingResolution {
  fundable: boolean;
  fundingSourceId: string | null;
  fundingClass: FundingType | null;
  reason?: string;
}

function sourcePriority(kind: string): number {
  if (kind === "manual") return 0;
  if (kind === "modelsdev") return 1;
  if (isDedicatedKind(kind)) return 2;
  return 3;
}

function validPrice(price: PriceSchedule): boolean {
  const numeric = [price.input, price.output, price.cacheRead, price.cacheWrite];
  for (const value of numeric) {
    if (value === null || value === undefined) continue;
    if (!Number.isFinite(value) || value < 0) return false;
  }
  if (!Number.isFinite(price.input) || price.input < 0) return false;
  if (!Number.isFinite(price.output) || price.output < 0) return false;
  if (price.currency !== "USD" || price.unit !== "per_1m_tokens") return false;
  for (const tier of price.contextTiers ?? []) {
    if (!Number.isFinite(tier.aboveContextTokens) || tier.aboveContextTokens <= 0) return false;
    for (const value of [tier.input, tier.output, tier.cacheRead, tier.cacheWrite]) {
      if (value === null || value === undefined) continue;
      if (!Number.isFinite(value) || value < 0) return false;
    }
  }
  for (const multiplier of price.timeMultipliers ?? []) {
    if (!Number.isFinite(multiplier.factor) || multiplier.factor <= 0) return false;
  }
  return true;
}

function mergeModalities(
  a: Modalities | null | undefined,
  b: Modalities | null | undefined,
): Modalities | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return { input: unique([...a.input, ...b.input]), output: unique([...a.output, ...b.output]) };
}

function isZeroPrice(price: PriceSchedule): boolean {
  const explicit = [price.input, price.output, price.cacheRead, price.cacheWrite];
  if (explicit.some((value) => value !== null && value !== undefined && value !== 0)) {
    return false;
  }
  for (const tier of price.contextTiers ?? []) {
    const tierPrices = [tier.input, tier.output, tier.cacheRead, tier.cacheWrite];
    if (tierPrices.some((value) => value !== null && value !== undefined && value !== 0)) {
      return false;
    }
  }
  return true;
}

function dedicatedSourceMap(config: CleverfitConfig): Map<string, string> {
  const map = new Map<string, string>();
  for (const source of config.sources) {
    if (!source.enabled) continue;
    const provider = sourceKindProvider(source.kind);
    if (provider && isDedicatedKind(source.kind)) map.set(provider, source.id);
  }
  return map;
}

function fundingSources(config: CleverfitConfig) {
  return [...config.funding.sources].sort(
    (a, b) => a.priority - b.priority || a.id.localeCompare(b.id),
  );
}

function resolveFunding(
  offer: SourceOffer,
  sourceId: string,
  config: CleverfitConfig,
  dedicated: Map<string, string>,
): FundingResolution {
  const manualExplicitFunding =
    offer.provenance === "manual" &&
    offer.fundingSourceId !== undefined &&
    offer.fundingSourceId !== null;
  const dedicatedSourceId = dedicated.get(offer.provider) ?? null;
  if (!manualExplicitFunding && dedicatedSourceId && dedicatedSourceId !== sourceId) {
    return {
      fundable: false,
      fundingSourceId: null,
      fundingClass: null,
      reason: `dedicated adapter "${dedicatedSourceId}" is authoritative for provider "${offer.provider}"`,
    };
  }
  const sources = fundingSources(config);
  for (const type of config.funding.order) {
    const candidates = sources.filter((source) => {
      if (source.type !== type) return false;
      if (type === "free") {
        if (!source.providers.includes(offer.provider)) return false;
        if (!isZeroPrice(offer.price)) return false;
      } else {
        if (source.provider !== offer.provider) return false;
        if (
          !manualExplicitFunding &&
          source.authoritativeSource &&
          source.authoritativeSource !== sourceId
        ) {
          return false;
        }
      }
      if (offer.fundingSourceId && offer.fundingSourceId !== source.id) return false;
      return true;
    });
    const chosen = candidates[0];
    if (chosen) {
      return {
        fundable: true,
        fundingSourceId: chosen.id,
        fundingClass: chosen.type,
      };
    }
  }
  const anyCoverage = sources.some((source) =>
    source.type === "free"
      ? source.providers.includes(offer.provider)
      : source.provider === offer.provider,
  );
  return {
    fundable: false,
    fundingSourceId: null,
    fundingClass: null,
    reason: anyCoverage
      ? `offer is not eligible for its configured funding path`
      : `no configured funding source covers provider "${offer.provider}"`,
  };
}

function modelAliases(records: ModelRecord[], canonicalId: string): string[] {
  const aliases: string[] = [];
  for (const record of records) {
    aliases.push(record.model.sourceNativeId);
    aliases.push(`${record.sourceId}:${record.model.sourceNativeId}`);
    if (record.model.canonicalId) aliases.push(record.model.canonicalId);
  }
  aliases.push(canonicalId);
  return unique(aliases.filter((alias) => alias.length > 0)).sort();
}

function normalizedModelIndex(models: CatalogModel[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const add = (value: string | null | undefined, modelId: string) => {
    if (!value) return;
    const key = normalizeName(value);
    if (!key) return;
    const list = index.get(key) ?? [];
    if (!list.includes(modelId)) list.push(modelId);
    index.set(key, list);
  };
  for (const model of models) {
    add(model.name, model.id);
    add(model.id, model.id);
    add(model.id.includes("/") ? model.id.slice(model.id.lastIndexOf("/") + 1) : null, model.id);
    for (const alias of model.aliases) add(alias, model.id);
  }
  for (const list of index.values()) list.sort();
  return index;
}

function pickModelForName(candidates: string[], fundableModelIds: Set<string>): string | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const af = fundableModelIds.has(a) ? 0 : 1;
    const bf = fundableModelIds.has(b) ? 0 : 1;
    return af - bf || a.localeCompare(b);
  });
  return sorted[0] ?? null;
}

function scorePrecedence(score: CatalogScore): number {
  return score.provenance === "manual" ? 0 : 1;
}

function chooseBetterScore(
  current: CatalogScore | undefined,
  candidate: CatalogScore,
): CatalogScore {
  if (!current) return candidate;
  const precedence = scorePrecedence(candidate) - scorePrecedence(current);
  if (precedence < 0) return candidate;
  if (precedence > 0) return current;
  if (candidate.score > current.score) return candidate;
  if (candidate.score < current.score) return current;
  return (candidate.fetchedAt ?? "") > (current.fetchedAt ?? "") ? candidate : current;
}

function similarityForNames(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 8 && longer.startsWith(`${shorter} `)) return 0.9;
  return 0;
}

export function buildCatalog(options: BuildCatalogOptions): BuildCatalogResult {
  const { config, sources, generatedAt } = options;
  const dedicated = dedicatedSourceMap(config);
  const warnings: SourceWarning[] = [];
  for (const source of sources) warnings.push(...source.data.warnings);
  for (const warning of options.benchmarkWarnings ?? []) {
    warnings.push({ sourceId: "benchmarks", kind: "missing-field", detail: warning });
  }

  const providerByModel = new Map<string, string>();
  const records: ModelRecord[] = [];
  for (const source of sources) {
    const offerProvider = new Map<string, string>();
    for (const offer of source.data.offers) {
      if (!offerProvider.has(offer.sourceNativeModelId)) {
        offerProvider.set(offer.sourceNativeModelId, offer.provider);
      }
    }
    for (const model of source.data.models) {
      const key = `${source.sourceId}\u0000${model.sourceNativeId}`;
      const provider = offerProvider.get(model.sourceNativeId) ?? null;
      if (provider) providerByModel.set(key, provider);
      records.push({
        sourceId: source.sourceId,
        sourceKind: source.sourceKind,
        model,
        provider,
        priority: sourcePriority(source.sourceKind),
      });
    }
  }

  const aliasKeys = (record: ModelRecord): string[] => {
    const keys = [
      record.model.sourceNativeId,
      `${record.sourceId}:${record.model.sourceNativeId}`,
      `${record.sourceKind}:${record.model.sourceNativeId}`,
    ];
    if (record.model.canonicalId) {
      keys.push(record.model.canonicalId, `${record.sourceId}:${record.model.canonicalId}`);
    }
    return keys;
  };

  const aliasTarget = (record: ModelRecord): string | null => {
    for (const key of aliasKeys(record)) {
      const target = config.aliases[key];
      if (target) return target;
    }
    return null;
  };

  const canonicalKey = (value: string) => value.trim().toLowerCase();
  const canonicalDisplayByKey = new Map<string, { display: string; priority: number }>();
  const addCanonicalDisplay = (value: string, priority: number) => {
    const key = canonicalKey(value);
    if (!key) return;
    const existing = canonicalDisplayByKey.get(key);
    if (!existing || priority < existing.priority) {
      canonicalDisplayByKey.set(key, { display: value, priority });
    }
  };
  for (const record of records) {
    if (record.model.canonicalId) addCanonicalDisplay(record.model.canonicalId, record.priority);
    const target = aliasTarget(record);
    if (target) addCanonicalDisplay(target, 999);
  }
  const displayFor = (value: string): string => {
    return canonicalDisplayByKey.get(canonicalKey(value))?.display ?? value;
  };

  const resolved = new Map<string, ModelRecord[]>();
  const unresolvedRecords: Array<{ record: ModelRecord; reason: string }> = [];
  const recordCanonical = new Map<string, string>();
  const recordKey = (sourceId: string, nativeId: string) => `${sourceId}\u0000${nativeId}`;

  for (const record of records) {
    const target = aliasTarget(record);
    let canonicalId: string | null = null;
    if (target) {
      canonicalId = displayFor(target);
    } else if (record.model.canonicalId) {
      canonicalId = displayFor(record.model.canonicalId);
    } else if (canonicalDisplayByKey.has(canonicalKey(record.model.sourceNativeId))) {
      canonicalId = displayFor(record.model.sourceNativeId);
    } else {
      unresolvedRecords.push({
        record,
        reason: "no canonical identifier or configured alias",
      });
      continue;
    }
    if (!canonicalId) continue;
    const list = resolved.get(canonicalId) ?? [];
    list.push(record);
    resolved.set(canonicalId, list);
    recordCanonical.set(recordKey(record.sourceId, record.model.sourceNativeId), canonicalId);
  }

  const models: CatalogModel[] = [];
  for (const [canonicalId, group] of resolved.entries()) {
    const ordered = [...group].sort(
      (a, b) =>
        a.priority - b.priority ||
        a.sourceId.localeCompare(b.sourceId) ||
        a.model.sourceNativeId.localeCompare(b.model.sourceNativeId),
    );
    const first = ordered[0];
    if (!first) continue;
    const model: CatalogModel = {
      id: canonicalId,
      name: first.model.name,
      family: first.model.family ?? null,
      creator: first.model.creator ?? null,
      releaseDate: first.model.releaseDate ?? null,
      openWeights: first.model.openWeights ?? null,
      contextWindow: first.model.contextWindow ?? null,
      maxOutput: first.model.maxOutput ?? null,
      modalities: first.model.modalities ?? null,
      capabilities: first.model.capabilities ?? null,
      aliases: modelAliases(ordered, canonicalId),
      sourceIds: unique(ordered.map((record) => record.sourceId)).sort(),
    };
    for (const record of ordered.slice(1)) {
      if (model.family === null && record.model.family) model.family = record.model.family;
      if (model.creator === null && record.model.creator) model.creator = record.model.creator;
      if (model.releaseDate === null && record.model.releaseDate) {
        model.releaseDate = record.model.releaseDate;
      }
      if (
        model.openWeights === null &&
        record.model.openWeights !== null &&
        record.model.openWeights !== undefined
      ) {
        model.openWeights = record.model.openWeights;
      }
      if (
        model.contextWindow === null &&
        record.model.contextWindow !== null &&
        record.model.contextWindow !== undefined
      ) {
        model.contextWindow = record.model.contextWindow;
      }
      if (
        model.maxOutput === null &&
        record.model.maxOutput !== null &&
        record.model.maxOutput !== undefined
      ) {
        model.maxOutput = record.model.maxOutput;
      }
      if (model.modalities === null && record.model.modalities) {
        model.modalities = record.model.modalities;
      } else if (record.model.modalities) {
        model.modalities = mergeModalities(model.modalities, record.model.modalities);
      }
      if (record.model.capabilities) {
        const capabilities = { ...(model.capabilities ?? {}) };
        for (const [key, value] of Object.entries(record.model.capabilities)) {
          if (value === true && capabilities[key as keyof typeof capabilities] !== true) {
            (capabilities as Record<string, unknown>)[key] = true;
          }
        }
        model.capabilities = capabilities;
      }
    }
    models.push(model);
  }
  models.sort((a, b) => a.id.localeCompare(b.id));

  const offers: CatalogOffer[] = [];
  const excludedOffers: Catalog["excludedOffers"] = [];
  const offerIds = new Set<string>();
  for (const source of sources) {
    for (const offer of source.data.offers) {
      const canonicalId = recordCanonical.get(
        recordKey(source.sourceId, offer.sourceNativeModelId),
      );
      if (!canonicalId) continue;
      if (!validPrice(offer.price)) {
        const reason = `invalid price: ${offer.provider}/${offer.sourceNativeModelId} has a negative, non-finite, or unsupported price`;
        warnings.push({
          sourceId: source.sourceId,
          kind: "malformed-record",
          detail: `offer for "${offer.sourceNativeModelId}" has an invalid price and was excluded`,
        });
        excludedOffers.push({
          sourceId: source.sourceId,
          offerId: `${offer.provider}/${offer.sourceNativeModelId}/invalid`,
          modelId: canonicalId,
          provider: offer.provider,
          reason,
        });
        continue;
      }
      const resolution = resolveFunding(offer, source.sourceId, config, dedicated);
      let offerId = `${offer.provider}/${offer.sourceNativeModelId}/${resolution.fundingSourceId ?? "reference"}`;
      if (offerIds.has(offerId)) offerId = `${offerId}@${source.sourceId}`;
      let counter = 1;
      while (offerIds.has(offerId)) {
        offerId = `${offer.provider}/${offer.sourceNativeModelId}/${resolution.fundingSourceId ?? "reference"}@${source.sourceId}-${counter}`;
        counter += 1;
      }
      offerIds.add(offerId);
      offers.push({
        id: offerId,
        sourceNativeModelId: offer.sourceNativeModelId,
        modelId: canonicalId,
        provider: offer.provider,
        providerName: offer.providerName,
        fundingSourceId: resolution.fundingSourceId,
        fundingClass: resolution.fundingClass,
        sourceId: source.sourceId,
        sourceFetchedAt: source.status.lastSuccessAt ?? generatedAt,
        fundable: resolution.fundable,
        referenceOnlyReason: resolution.reason,
        price: offer.price,
        allowance: offer.allowance ?? null,
        constraints: offer.constraints ?? {},
        provenance: offer.provenance,
        variant: offer.variant ?? null,
        notes: offer.notes,
      });
    }
  }
  offers.sort((a, b) => a.id.localeCompare(b.id));

  const fundableOffers = offers.filter((offer) => offer.fundable);
  const fundableModelIds = new Set(fundableOffers.map((offer) => offer.modelId));
  const nameIndex = normalizedModelIndex(models);
  const modelById = new Map(models.map((model) => [model.id, model]));

  const scoresByKey = new Map<string, CatalogScore>();
  const unmatchedBenchmarks: BuildCatalogResult["unmatchedBenchmarks"] = [];

  const addScore = (score: CatalogScore) => {
    // Score identity is (modelId, scoreName, variant): different reasoning
    // variants of one model+dimension never dedupe against each other, while
    // same-variant rows still resolve by provenance/score/fetch recency. A
    // null/absent variant is its own unspecified-variant row.
    const key = `${score.modelId}\u0000${score.scoreName}\u0000${score.variant ?? ""}`;
    const current = scoresByKey.get(key);
    scoresByKey.set(key, chooseBetterScore(current, score));
  };

  const resolveScoreModel = (
    score: SourceScore,
    sourceId: string,
  ): { modelId: string; matchedBy: string } | null => {
    for (const key of [
      score.sourceNativeModelId,
      `${sourceId}:${score.sourceNativeModelId}`,
      `${sourceId}:${score.slug ?? ""}`,
    ]) {
      if (!key) continue;
      const alias = config.aliases[key];
      if (!alias) continue;
      const candidate = displayFor(alias);
      if (modelById.has(candidate)) return { modelId: candidate, matchedBy: "alias" };
      if (modelById.has(alias)) return { modelId: alias, matchedBy: "alias" };
    }
    if (score.displayName) {
      const exact = nameIndex.get(normalizeName(score.displayName));
      const picked = pickModelForName(exact ?? [], fundableModelIds);
      if (picked) return { modelId: picked, matchedBy: "exact-name" };
      const stripped = nameIndex.get(normalizeScoreName(score.displayName));
      const pickedStripped = pickModelForName(stripped ?? [], fundableModelIds);
      if (pickedStripped) return { modelId: pickedStripped, matchedBy: "normalized-name" };
    }
    if (score.slug) {
      const slug = nameIndex.get(normalizeName(score.slug));
      const picked = pickModelForName(slug ?? [], fundableModelIds);
      if (picked) return { modelId: picked, matchedBy: "slug" };
    }
    const native = nameIndex.get(normalizeName(score.sourceNativeModelId));
    const pickedNative = pickModelForName(native ?? [], fundableModelIds);
    if (pickedNative) return { modelId: pickedNative, matchedBy: "source-native-name" };
    return null;
  };

  for (const source of sources) {
    for (const score of source.data.scores) {
      const direct = recordCanonical.get(recordKey(source.sourceId, score.sourceNativeModelId));
      const resolvedScore = direct
        ? { modelId: direct, matchedBy: "source-model" }
        : resolveScoreModel(score, source.sourceId);
      if (!resolvedScore) {
        unmatchedBenchmarks.push({
          source: source.sourceId,
          name: score.displayName ?? score.sourceNativeModelId,
          slug: score.slug ?? null,
          scoreName: score.scoreName,
        });
        continue;
      }
      addScore({
        modelId: resolvedScore.modelId,
        source: source.sourceId,
        scoreName: score.scoreName,
        dimension: score.dimension,
        score: score.score,
        speedTokensPerSecond: score.speedTokensPerSecond ?? null,
        fetchedAt: score.fetchedAt,
        provenance: score.provenance,
        matchedBy: resolvedScore.matchedBy,
        variant: score.variant ?? null,
      });
    }
  }

  for (const benchmark of options.benchmarkScores ?? []) {
    let modelId: string | null = modelById.has(benchmark.modelId) ? benchmark.modelId : null;
    if (!modelId) {
      const alias = config.aliases[benchmark.modelId];
      if (alias) {
        const candidate = displayFor(alias);
        if (modelById.has(candidate)) modelId = candidate;
        else if (modelById.has(alias)) modelId = alias;
      }
    }
    if (!modelId) {
      const candidate = displayFor(benchmark.modelId);
      if (modelById.has(candidate)) modelId = candidate;
    }
    if (!modelId) {
      const picked = pickModelForName(
        nameIndex.get(normalizeName(benchmark.modelId)) ?? [],
        fundableModelIds,
      );
      if (picked) modelId = picked;
    }
    if (!modelId) {
      unmatchedBenchmarks.push({
        source: benchmark.source,
        name: benchmark.modelId,
        slug: null,
        scoreName: benchmark.scoreName,
      });
      continue;
    }
    addScore(benchmarkToCatalogScore(benchmark, modelId));
  }

  const scores = [...scoresByKey.values()].sort(
    (a, b) =>
      a.modelId.localeCompare(b.modelId) ||
      a.scoreName.localeCompare(b.scoreName) ||
      (a.variant ?? "").localeCompare(b.variant ?? ""),
  );

  const offersByRecord = new Map<string, SourceOffer[]>();
  for (const source of sources) {
    for (const offer of source.data.offers) {
      const key = recordKey(source.sourceId, offer.sourceNativeModelId);
      const list = offersByRecord.get(key) ?? [];
      list.push(offer);
      offersByRecord.set(key, list);
    }
  }

  const unresolved: UnresolvedModel[] = unresolvedRecords.map(({ record, reason }) => {
    const recordOffers =
      offersByRecord.get(recordKey(record.sourceId, record.model.sourceNativeId)) ?? [];
    const fundablePath = recordOffers.some(
      (offer) => resolveFunding(offer, record.sourceId, config, dedicated).fundable,
    );
    const candidates: UnresolvedModel["candidates"] = [];
    for (const model of models) {
      const similarity = similarityForNames(record.model.name, model.name);
      if (similarity > 0) {
        candidates.push({
          canonicalId: model.id,
          name: model.name,
          similarity,
          reason: "similar name; add a configured alias to merge",
        });
      }
    }
    candidates.sort(
      (a, b) => b.similarity - a.similarity || a.canonicalId.localeCompare(b.canonicalId),
    );
    return {
      sourceId: record.sourceId,
      sourceNativeId: record.model.sourceNativeId,
      provider: record.provider ?? undefined,
      name: record.model.name,
      reason,
      fundablePath,
      candidates: candidates.slice(0, 5),
    };
  });
  unresolved.sort(
    (a, b) =>
      Number(b.fundablePath) - Number(a.fundablePath) ||
      b.candidates.length - a.candidates.length ||
      a.sourceId.localeCompare(b.sourceId) ||
      a.sourceNativeId.localeCompare(b.sourceNativeId),
  );

  warnings.sort(
    (a, b) =>
      a.sourceId.localeCompare(b.sourceId) ||
      a.kind.localeCompare(b.kind) ||
      a.detail.localeCompare(b.detail),
  );

  const configuredScoreModelIds = new Set(
    scores
      .filter((score) => score.scoreName === config.catalog.scoreName)
      .map((score) => score.modelId),
  );
  const unscoredFundable = [...fundableModelIds].filter(
    (id) => !configuredScoreModelIds.has(id),
  ).length;

  const catalog: Catalog = {
    schemaVersion: 1,
    generatedAt,
    sources: sources.map((source) => source.status),
    models,
    offers,
    excludedOffers,
    scores,
    unresolved,
    unmatchedBenchmarks,
    warnings,
    counts: {
      models: models.length,
      offers: offers.length,
      fundableOffers: fundableOffers.length,
      referenceOnlyOffers: offers.length - fundableOffers.length,
      excludedOffers: excludedOffers.length,
      scores: scores.length,
      unresolved: unresolved.length,
      unscoredModels: unscoredFundable,
    },
  };

  return { catalog, unmatchedBenchmarks };
}
