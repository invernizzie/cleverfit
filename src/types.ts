/** Shared domain types for the catalog, pricing, category, and report layers. */

export type FundingType = "free" | "subscription" | "payg";

export type Provenance = "api" | "manual";

export interface Modalities {
  input: string[];
  output: string[];
}

export interface Capabilities {
  tools?: boolean;
  reasoning?: boolean;
  structuredOutput?: boolean;
  streaming?: boolean;
  attachments?: boolean;
}

export interface PriceTier {
  aboveContextTokens: number;
  input?: number | null;
  output?: number | null;
  cacheRead?: number | null;
  cacheWrite?: number | null;
}

export interface TimeMultiplier {
  /** Human-readable condition, e.g. "weekday 01:00-04:00, 06:00-10:00 UTC". */
  when: string;
  factor: number;
}

export interface PriceSchedule {
  currency: "USD";
  unit: "per_1m_tokens";
  input: number;
  output: number;
  cacheRead?: number | null;
  cacheWrite?: number | null;
  contextTiers?: PriceTier[];
  timeMultipliers?: TimeMultiplier[];
}

export interface Allowance {
  kind: "per_model_monthly_usd";
  amount: number;
  plan: string;
}

export interface OfferConstraints {
  training?: boolean;
  zdr?: boolean;
  limitedRegions?: boolean;
  rateLimit?: string;
}

export type SourceWarningKind =
  | "malformed-record"
  | "missing-field"
  | "missing-key"
  | "rate-limit"
  | "pagination"
  | "null-index"
  | "other";

export interface SourceWarning {
  sourceId: string;
  kind: SourceWarningKind;
  detail: string;
  recordIndex?: number;
}

export interface SourceModel {
  sourceNativeId: string;
  canonicalId?: string | null;
  name: string;
  family?: string | null;
  creator?: string | null;
  releaseDate?: string | null;
  openWeights?: boolean | null;
  contextWindow?: number | null;
  maxOutput?: number | null;
  modalities?: Modalities | null;
  capabilities?: Capabilities | null;
}

export interface SourceOffer {
  sourceNativeModelId: string;
  provider: string;
  /** Source variant (for example batch or free) when the source exposes one. */
  variant?: string | null;
  providerName?: string;
  fundingSourceId?: string | null;
  price: PriceSchedule;
  allowance?: Allowance | null;
  constraints?: OfferConstraints | null;
  provenance: Provenance;
  notes?: string[];
}

export interface SourceScore {
  sourceNativeModelId: string;
  /** Display name from the benchmark source, used only for exact/alias identity resolution. */
  displayName?: string | null;
  slug?: string | null;
  scoreName: string;
  dimension: string;
  score: number;
  speedTokensPerSecond?: number | null;
  fetchedAt: string;
  provenance: Provenance;
  variant?: string | null;
}

export interface NormalizedSourceData {
  models: SourceModel[];
  offers: SourceOffer[];
  scores: SourceScore[];
  warnings: SourceWarning[];
}

export interface RawSnapshot {
  schemaVersion: 1;
  sourceId: string;
  url: string;
  fetchedAt: string;
  contentHash: string;
  contentType: string;
  body: unknown;
  /** Original response text, kept in memory for hashing; not written to the immutable snapshot. */
  rawText?: string;
}

export type SourceStatusValue = "ok" | "stale" | "failed" | "skipped";

export interface SourceStatus {
  sourceId: string;
  status: SourceStatusValue;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  snapshot: string | null;
  contentHash: string | null;
  error: string | null;
  modelCount?: number;
  offerCount?: number;
  scoreCount?: number;
  notes?: string[];
}

export interface CatalogModel {
  id: string;
  name: string;
  family?: string | null;
  creator?: string | null;
  releaseDate?: string | null;
  openWeights?: boolean | null;
  contextWindow?: number | null;
  maxOutput?: number | null;
  modalities?: Modalities | null;
  capabilities?: Capabilities | null;
  aliases: string[];
  sourceIds: string[];
}

export interface CatalogOffer {
  id: string;
  sourceNativeModelId: string;
  modelId: string;
  provider: string;
  providerName?: string;
  fundingSourceId: string | null;
  fundingClass: FundingType | null;
  sourceId: string;
  sourceFetchedAt: string;
  fundable: boolean;
  referenceOnlyReason?: string;
  price: PriceSchedule;
  allowance: Allowance | null;
  constraints: OfferConstraints;
  provenance: Provenance;
  variant?: string | null;
  notes?: string[];
}

export interface CatalogScore {
  modelId: string;
  source: string;
  scoreName: string;
  dimension: string;
  score: number;
  speedTokensPerSecond?: number | null;
  fetchedAt: string;
  provenance: Provenance;
  matchedBy?: string;
  variant?: string | null;
}

export interface FuzzyCandidate {
  canonicalId: string;
  name: string;
  similarity: number;
  reason: string;
}

export interface UnresolvedModel {
  sourceId: string;
  sourceNativeId: string;
  provider?: string;
  name: string;
  reason: string;
  fundablePath: boolean;
  candidates: FuzzyCandidate[];
}

export interface ExcludedOffer {
  sourceId: string;
  offerId: string;
  modelId: string;
  provider: string;
  reason: string;
}

export interface Catalog {
  schemaVersion: 1;
  generatedAt: string;
  sources: SourceStatus[];
  models: CatalogModel[];
  offers: CatalogOffer[];
  excludedOffers: ExcludedOffer[];
  scores: CatalogScore[];
  unresolved: UnresolvedModel[];
  unmatchedBenchmarks: Array<{
    source: string;
    name: string;
    slug: string | null;
    scoreName: string;
  }>;
  warnings: SourceWarning[];
  counts: {
    models: number;
    offers: number;
    fundableOffers: number;
    referenceOnlyOffers: number;
    excludedOffers: number;
    scores: number;
    unresolved: number;
    unscoredModels: number;
  };
}

export interface FundingSource {
  id: string;
  type: FundingType;
  priority: number;
  provider?: string;
  providers?: string[];
  authoritativeSource?: string;
  plan?: string;
  planPriceUsd?: number;
  period?: string;
  allowanceSource?: "api" | "manual";
  feePercent: number;
}

export interface WorkloadShares {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface MonthlyTokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface WorkloadProfile {
  id: string;
  shares: WorkloadShares;
  contextP95?: number | null;
  timeMix?: { peakShare: number } | null;
  monthly?: MonthlyTokens | null;
  provenance: "config" | "example" | "local-usage";
  assumptions?: string[];
}

export interface CacheFallback {
  tokenClass: "cacheRead" | "cacheWrite";
  policy: "fraction" | "input" | "manual";
  value: number;
  direction: string;
}

export interface EffectivePrice {
  available: boolean;
  unavailableReason?: string;
  fundingSourceId: string;
  fundingClass: FundingType;
  list: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    blended: number;
  };
  effective: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    blended: number;
  };
  shares: WorkloadShares;
  feePercent: number;
  plan: {
    price: number | null;
    period: string | null;
    allowance: number | null;
    allowancePlan: string | null;
    outlay: number | null;
  };
  allowanceConsumption: number | null;
  exclusiveUse: true;
  sharedAllowance: boolean;
  monthly: {
    listCost: number | null;
    effectiveCost: number | null;
    tokens: MonthlyTokens | null;
  };
  cacheFallbacks: CacheFallback[];
  estimate: boolean;
  contextTier: {
    configured: boolean;
    aboveContextTokens: number | null;
    assumedAboveLargest: boolean;
  };
  time: {
    weightedFactor: number;
    peakFactor: number | null;
    peakShare: number;
  };
  notes: string[];
}

export interface ScoreView {
  modelId: string;
  /** Raw reasoning-effort variant of this view (e.g. "Max, Default Fallback"), or null when unspecified. */
  variant: string | null;
  score: number | null;
  speed: number | null;
  scoreName: string;
  source: string | null;
  dimension: string | null;
  fetchedAt: string | null;
}

export interface Frontier {
  modelId: string;
  modelName: string;
  /** Configured pinned frontier model id; absent when anchoring is automatic. */
  pinnedModelId?: string | null;
  score: number;
  speed: number | null;
  scope: "fundable" | "all";
  priceBasis: "list" | "effective";
  listBlended: number | null;
  effectiveBlended: number | null;
  offerId: string | null;
  fundingSourceId: string | null;
  /** Offer variant of the price anchor (e.g. batch/free); not the reasoning variant. */
  variant: string | null;
  /** Raw reasoning-effort (score) variant of the frontier entry, or null when unspecified. */
  scoreVariant: string | null;
  fetchedAt: string | null;
  notes: string[];
}

export interface CategoryThresholds {
  minScore: number | null;
  minScoreRule: "fixed" | "median_fundable_paid" | "frontier_delta" | "none";
  minSpeed: number | null;
  minContext: number | null;
  minRateLimitRpm: number | null;
  scoreDelta: number | null;
  costCeiling: { kind: "absolute" | "fraction_of_frontier"; value: number } | null;
  resolvedCeilingUsd: number | null;
  maxResults: number;
}

export interface CategoryEntry {
  rank: number;
  modelId: string;
  modelName: string;
  /** Raw reasoning-effort (score) variant of this entry, or null when unspecified. */
  scoreVariant: string | null;
  offerId: string;
  offerNativeId: string;
  provider: string;
  fundingSourceId: string;
  fundingClass: FundingType;
  score: number | null;
  speed: number | null;
  price: EffectivePrice;
  allowanceConsumption: number | null;
  constraints: string[];
  evidence: string[];
}

export interface CategoryAlternative {
  entry: CategoryEntry;
  failingDimension: string;
  detail: string;
}

export interface CategoryExclusion {
  modelId: string;
  modelName: string;
  /** Raw reasoning-effort (score) variant of the excluded entry, or null when unspecified. */
  scoreVariant: string | null;
  offerId: string;
  fundingClass: FundingType;
  reason: string;
}

export interface ClosestCandidate {
  modelId: string;
  modelName: string;
  /** Raw reasoning-effort (score) variant of this candidate, or null when unspecified. */
  scoreVariant: string | null;
  offerId: string;
  failingDimension: string;
  detail: string;
  score: number | null;
  priceUsd: number | null;
  speed: number | null;
}

export interface CategoryResult {
  id: string;
  name: string;
  intendedUse: string;
  fundingOrder: FundingType[];
  rankByFunding: boolean;
  selection: string;
  thresholds: CategoryThresholds;
  ranked: CategoryEntry[];
  qualifyingCount: number;
  alternatives: CategoryAlternative[];
  closest: ClosestCandidate[];
  excludedCount: number;
  exclusions: CategoryExclusion[];
  notes: string[];
}

export interface CalibrationRow {
  example: string;
  expected: string;
  placement: string;
  modelId: string | null;
  modelName: string | null;
  /** Raw reasoning-effort (score) variant of the placed entry, or null when unspecified. */
  scoreVariant: string | null;
  score: number | null;
  effectivePriceUsd: number | null;
}

export interface CalibrationResult {
  rows: CalibrationRow[];
  notes: string[];
}

export interface DiffEntry {
  modelId: string;
  modelName: string;
  /** Raw reasoning-effort (score) variant of the entry, when known. */
  scoreVariant?: string | null;
  from?: string | number | null;
  to?: string | number | null;
  detail: string;
}

export interface DiffThresholdChange {
  categoryId: string;
  field: string;
  from: number | null;
  to: number | null;
}

export interface DiffSourceChange {
  sourceId: string;
  from: SourceStatusValue;
  to: SourceStatusValue;
  detail: string;
}

export interface ReportDiff {
  available: boolean;
  reason?: string;
  previousGeneratedAt?: string;
  additions: DiffEntry[];
  removals: DiffEntry[];
  rankingMoves: DiffEntry[];
  priceChanges: DiffEntry[];
  scoreChanges: DiffEntry[];
  allowanceChanges: DiffEntry[];
  thresholdChanges: DiffThresholdChange[];
  frontierChange: DiffEntry | null;
  sourceChanges: DiffSourceChange[];
}

export interface CoverageExclusion {
  modelId: string;
  modelName: string;
  /** Raw reasoning-effort (score) variant of the excluded entry, or null when unspecified. */
  scoreVariant: string | null;
  offerId: string;
  provider: string;
  fundingClass: FundingType | null;
  reason: string;
}

export interface CoverageReport {
  unmatchedModels: UnresolvedModel[];
  unscoredModels: Array<{ modelId: string; modelName: string; hasFundableOffer: boolean }>;
  staleSources: SourceStatus[];
  failedSources: SourceStatus[];
  missingCachePrices: Array<{
    modelId: string;
    modelName: string;
    provider: string;
    tokenClass: "cacheRead" | "cacheWrite";
    fallback: string;
  }>;
  excludedOffers: CoverageExclusion[];
  referenceOnlyOffers: Array<{
    provider: string;
    modelId: string;
    offerId: string;
    reason: string;
  }>;
  unmatchedBenchmarks: Array<{
    source: string;
    name: string;
    slug: string | null;
    scoreName: string;
  }>;
  warnings: SourceWarning[];
  counts: Record<string, number>;
  notes: string[];
}

export interface Recommendations {
  schemaVersion: 1;
  cleverfitVersion: string;
  generatedAt: string;
  profile: {
    id: string;
    provenance: WorkloadProfile["provenance"];
    shares: WorkloadShares;
    contextP95: number | null;
    monthly: MonthlyTokens | null;
    assumptions: string[];
  };
  catalog: {
    schemaVersion: 1;
    generatedAt: string;
    sources: SourceStatus[];
  };
  thresholds: Record<string, CategoryThresholds>;
  frontier: Frontier | null;
  categories: CategoryResult[];
  calibration: CalibrationResult;
  coverage: CoverageReport;
  diff: ReportDiff;
}
