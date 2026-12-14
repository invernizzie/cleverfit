/** Public library surface. The CLI is a thin layer over these functions. */

export type { BuildCatalogOptions, BuildCatalogResult, CatalogSourceInput } from "./catalog/build";
export { buildCatalog } from "./catalog/build";
export type { CategoryEvaluation } from "./categories/engine";
export { evaluateCategories } from "./categories/engine";
export { defaultConfig } from "./config/defaults";
export { loadConfig } from "./config/load";
export { parseConfig } from "./config/parse";
export type {
  CategoryConfig,
  CleverfitConfig,
  FundingSourceConfig,
  LoadedConfig,
  SourceConfig,
  WorkloadConfig,
} from "./config/types";
export type { CheckResult, CheckSourceView } from "./core/check";
export { checkSetup, renderCheckHuman } from "./core/check";
export type { RefreshOptions, RefreshResult } from "./core/refresh";
export { refreshSources } from "./core/refresh";
export type { ReportOptions, ReportResult } from "./core/report";
export { generateReport, readCatalog } from "./core/report";
export type { PricingContext } from "./pricing/engine";
export { effectivePrice, fundingSourceMap } from "./pricing/engine";
export { resolveProfile } from "./pricing/profile";
export type { BubblePlotData, BubblePlotInput, BubblePoint } from "./report/bubble-plot";
export {
  BUBBLE_PLOT_FILENAME,
  bubblePlotAltText,
  bubblePlotCaption,
  buildBubblePlotData,
  canonicalLabCasing,
  distanceToFrontier,
  labGroupKey,
  NEAR_FRONTIER_MAX_DISTANCE,
  NEAR_FRONTIER_MAX_PRICE_PREMIUM_RATIO,
  NEAR_FRONTIER_MAX_SCORE_SHORTFALL_POINTS,
  renderBubblePlotSvg,
} from "./report/bubble-plot";
export { SnapshotStore } from "./snapshot/store";
export type {
  Allowance,
  Catalog,
  CatalogModel,
  CatalogOffer,
  CatalogScore,
  CategoryEntry,
  CategoryResult,
  CategoryThresholds,
  CoverageReport,
  EffectivePrice,
  Frontier,
  FundingSource,
  FundingType,
  NormalizedSourceData,
  Recommendations,
  ReportDiff,
  SourceModel,
  SourceOffer,
  SourceScore,
  SourceStatus,
  WorkloadProfile,
} from "./types";
export type { UsageImportOptions, UsageImportResult } from "./usage/opencode";
export { importOpenCodeUsage } from "./usage/opencode";
export { VERSION } from "./version";
