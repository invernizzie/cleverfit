import type {
  FundingType,
  Modalities,
  MonthlyTokens,
  OfferConstraints,
  PriceTier,
  TimeMultiplier,
} from "../types";

export interface GeneralConfig {
  currency: "USD";
  dataDir: string;
  reportLocale: string;
}

export interface NetworkConfig {
  timeoutMs: number;
  retries: number;
  userAgent: string;
}

export interface CatalogConfig {
  frontierModel: string | null;
  frontierScope: "fundable" | "all";
  frontierPriceBasis: "list" | "effective";
  scoreName: string;
}

export type CachePolicy = "fraction" | "input" | "exclude" | "manual";

export interface PricingConfig {
  cacheReadUnknown: CachePolicy;
  cacheReadFraction: number;
  cacheReadManual: number | null;
  cacheWriteUnknown: CachePolicy;
  cacheWriteFraction: number;
  cacheWriteManual: number | null;
}

export interface SourceConfig {
  id: string;
  kind: string;
  url: string | null;
  apiKeyEnv: string | null;
  enabled: boolean;
}

export interface FundingSourceConfig {
  id: string;
  type: FundingType;
  priority: number;
  provider: string | null;
  providers: string[];
  authoritativeSource: string | null;
  plan: string | null;
  planPriceUsd: number | null;
  period: string | null;
  allowanceSource: "api" | "manual" | null;
  feePercent: number;
}

export interface FundingConfig {
  order: FundingType[];
  sources: FundingSourceConfig[];
}

export interface WorkloadConfig {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  contextP95: number | null;
  timeMix: { peakShare: number } | null;
  monthly: MonthlyTokens | null;
  provenance?: "config" | "example" | "local-usage";
  assumptions?: string[];
}

export type SelectionStrategy =
  | "best_score"
  | "best_score_under_ceiling"
  | "lowest_price"
  | "fastest";

export interface CostCeilingConfig {
  kind: "absolute" | "fraction_of_frontier";
  usdPer1mBlended: number | null;
  ratio: number | null;
}

export interface CategoryConfig {
  id: string;
  name: string;
  intendedUse: string;
  funding: FundingType[];
  rankByFunding: boolean;
  selection: SelectionStrategy;
  maxResults: number;
  minScore: number | "median_fundable_paid" | null;
  minSpeed: number | null;
  minContext: number | null;
  features: string[];
  excludeTraining: boolean;
  requireZdr: boolean;
  deniedRegions: string[];
  minRateLimitRpm: number | null;
  scoreDelta: number | null;
  scoreFraction: number | null;
  costCeiling: CostCeilingConfig | null;
}

export interface CalibrationConfig {
  examples: Record<string, string | string[]>;
}

export interface CoverageConfig {
  priceChangeThresholdPercent: number;
  snapshotFreshnessDays: number;
  maxItemsPerSection: number;
}

export interface OutputConfig {
  dir: string;
  writeJson: boolean;
  writeDiff: boolean;
}

export interface ManualModelConfig {
  id: string;
  name: string;
  family: string | null;
  creator: string | null;
  releaseDate: string | null;
  openWeights: boolean | null;
  contextWindow: number | null;
  maxOutput: number | null;
  modalities: Modalities | null;
}

export interface ManualOfferConfig {
  modelId: string;
  provider: string;
  fundingSourceId: string | null;
  currency: "USD";
  unit: "per_1m_tokens";
  input: number;
  output: number;
  cacheRead: number | null;
  cacheWrite: number | null;
  contextTiers: PriceTier[];
  timeMultipliers: TimeMultiplier[];
  allowance: { kind: "per_model_monthly_usd"; amount: number; plan: string } | null;
  constraints: OfferConstraints;
}

export interface ManualScoreConfig {
  modelId: string;
  scoreName: string;
  dimension: string;
  score: number;
  speedTokensPerSecond: number | null;
  fetchedAt: string | null;
}

export interface ManualConfig {
  models: ManualModelConfig[];
  offers: ManualOfferConfig[];
  scores: ManualScoreConfig[];
}

export interface BenchmarkConfig {
  path: string;
  source: string;
  scoreName: string;
  dimension: string;
  format: "json";
}

export interface CleverfitConfig {
  general: GeneralConfig;
  network: NetworkConfig;
  catalog: CatalogConfig;
  pricing: PricingConfig;
  sources: SourceConfig[];
  funding: FundingConfig;
  workloads: Record<string, WorkloadConfig>;
  categories: CategoryConfig[];
  calibration: CalibrationConfig;
  coverage: CoverageConfig;
  output: OutputConfig;
  manual: ManualConfig;
  benchmarks: BenchmarkConfig[];
  aliases: Record<string, string>;
}

export interface ResolvedPaths {
  configFile: string | null;
  configDir: string;
  envFile: string;
  dataDir: string;
  outputDir: string;
}

export interface ConfigLoadOptions {
  configPath?: string | null;
  dataDir?: string | null;
  env?: Record<string, string | undefined>;
  cwd?: string;
  requireFile?: boolean;
}

export interface LoadedConfig {
  config: CleverfitConfig;
  paths: ResolvedPaths;
  warnings: string[];
  secrets: Record<string, string>;
  configFileLoaded: boolean;
  envFileLoaded: boolean;
}
