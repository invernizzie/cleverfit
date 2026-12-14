import { ConfigError } from "../core/errors";
import type { FundingType, Modalities, PriceTier, TimeMultiplier } from "../types";
import { isSafeId } from "../util/text";
import { defaultConfig } from "./defaults";
import type {
  BenchmarkConfig,
  CachePolicy,
  CategoryConfig,
  CleverfitConfig,
  CostCeilingConfig,
  FundingSourceConfig,
  ManualConfig,
  ManualModelConfig,
  ManualOfferConfig,
  ManualScoreConfig,
  OutputConfig,
  SourceConfig,
  WorkloadConfig,
} from "./types";

type Raw = Record<string, unknown>;

const FUNDING_TYPES: FundingType[] = ["free", "subscription", "payg"];
const CACHE_POLICIES: CachePolicy[] = ["fraction", "input", "exclude", "manual"];
const SELECTIONS = ["best_score", "best_score_under_ceiling", "lowest_price", "fastest"] as const;
const FEATURES = ["tools", "reasoning", "structured_output", "streaming", "attachments"] as const;

class Reader {
  readonly ctx: { file: string };
  readonly raw: Raw | null;
  readonly path: string;

  constructor(ctx: { file: string }, raw: unknown, path: string, required = false) {
    this.ctx = ctx;
    this.path = path;
    if (raw === undefined || raw === null) {
      if (required) this.fail("expected a mapping");
      this.raw = null;
      return;
    }
    if (typeof raw !== "object" || Array.isArray(raw)) {
      this.fail("expected a mapping");
    }
    this.raw = raw as Raw;
  }

  fail(message: string): never {
    const where = this.path ? `${this.path}: ` : "";
    throw new ConfigError(`${this.ctx.file}: ${where}${message}`);
  }

  has(key: string): boolean {
    return this.raw !== null && Object.hasOwn(this.raw, key);
  }

  value(key: string): unknown {
    return this.raw?.[key];
  }

  checkKeys(allowed: string[]): void {
    if (!this.raw) return;
    for (const key of Object.keys(this.raw)) {
      if (key.startsWith("x-")) continue;
      if (!allowed.includes(key)) {
        this.fail(`unknown key "${key}" (allowed: ${allowed.join(", ")})`);
      }
    }
  }

  string(key: string, fallback: string, required = false): string {
    const value = this.value(key);
    if (value === undefined || value === null) {
      if (required) this.fail(`"${key}" is required`);
      return fallback;
    }
    if (typeof value !== "string" || value.trim() === "") {
      this.fail(`"${key}" must be a non-empty string`);
    }
    return value;
  }

  stringAllowEmpty(key: string, fallback: string): string {
    const value = this.value(key);
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "string") {
      this.fail(`"${key}" must be a string`);
    }
    return value;
  }

  optionalString(key: string): string | null {
    const value = this.value(key);
    if (value === undefined || value === null) return null;
    if (typeof value !== "string" || value.trim() === "") {
      this.fail(`"${key}" must be a non-empty string or null`);
    }
    return value;
  }

  number(key: string, fallback: number): number {
    const value = this.value(key);
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.fail(`"${key}" must be a finite number`);
    }
    return value;
  }

  optionalNumber(key: string): number | null {
    const value = this.value(key);
    if (value === undefined || value === null) return null;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.fail(`"${key}" must be a finite number or null`);
    }
    return value;
  }

  boolean(key: string, fallback: boolean): boolean {
    const value = this.value(key);
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "boolean") this.fail(`"${key}" must be true or false`);
    return value;
  }

  enumValue<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
    const value = this.value(key);
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      this.fail(`"${key}" must be one of: ${allowed.join(", ")}`);
    }
    return value as T;
  }

  stringArray(key: string, fallback: string[]): string[] {
    const value = this.value(key);
    if (value === undefined || value === null) return [...fallback];
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      this.fail(`"${key}" must be a list of strings`);
    }
    return [...(value as string[])];
  }

  child(key: string, required = false): Reader {
    return new Reader(this.ctx, this.value(key), this.path ? `${this.path}.${key}` : key, required);
  }
}

function parseGeneral(root: Reader, base: CleverfitConfig["general"]): CleverfitConfig["general"] {
  const r = root.child("general");
  r.checkKeys(["currency", "data_dir", "report_locale"]);
  const currency = r.string("currency", base.currency);
  if (currency !== "USD") {
    r.fail(`"currency" must be "USD"; cleverfit does not convert currencies`);
  }
  return {
    currency: "USD",
    dataDir: r.stringAllowEmpty("data_dir", base.dataDir),
    reportLocale: r.string("report_locale", base.reportLocale),
  };
}

function parseNetwork(root: Reader, base: CleverfitConfig["network"]): CleverfitConfig["network"] {
  const r = root.child("network");
  r.checkKeys(["timeout_ms", "retries", "user_agent"]);
  const timeoutMs = r.number("timeout_ms", base.timeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100) {
    r.fail(`"timeout_ms" must be an integer of at least 100`);
  }
  const retries = r.number("retries", base.retries);
  if (!Number.isInteger(retries) || retries < 0 || retries > 10) {
    r.fail(`"retries" must be an integer between 0 and 10`);
  }
  const userAgent = r.string("user_agent", base.userAgent);
  return { timeoutMs, retries, userAgent };
}

function parseCatalog(root: Reader, base: CleverfitConfig["catalog"]): CleverfitConfig["catalog"] {
  const r = root.child("catalog");
  r.checkKeys(["frontier_model", "frontier_scope", "frontier_price_basis", "score_name"]);
  return {
    // Absent keeps the built-in pin; an explicit null restores automatic anchoring.
    frontierModel: r.has("frontier_model")
      ? r.optionalString("frontier_model")
      : base.frontierModel,
    frontierScope: r.enumValue("frontier_scope", ["fundable", "all"] as const, base.frontierScope),
    frontierPriceBasis: r.enumValue(
      "frontier_price_basis",
      ["list", "effective"] as const,
      base.frontierPriceBasis,
    ),
    scoreName: r.string("score_name", base.scoreName),
  };
}

function parsePricing(root: Reader, base: CleverfitConfig["pricing"]): CleverfitConfig["pricing"] {
  const r = root.child("pricing");
  r.checkKeys([
    "cache_read_unknown",
    "cache_read_fraction",
    "cache_read_manual",
    "cache_write_unknown",
    "cache_write_fraction",
    "cache_write_manual",
  ]);
  const cacheReadUnknown = r.enumValue("cache_read_unknown", CACHE_POLICIES, base.cacheReadUnknown);
  const cacheWriteUnknown = r.enumValue(
    "cache_write_unknown",
    CACHE_POLICIES,
    base.cacheWriteUnknown,
  );
  const cacheReadFraction = r.number("cache_read_fraction", base.cacheReadFraction);
  const cacheWriteFraction = r.number("cache_write_fraction", base.cacheWriteFraction);
  const cacheReadManual = r.optionalNumber("cache_read_manual");
  const cacheWriteManual = r.optionalNumber("cache_write_manual");
  if (cacheReadFraction <= 0 || cacheReadFraction > 1) {
    r.fail(`"cache_read_fraction" must be greater than 0 and at most 1`);
  }
  if (cacheWriteFraction <= 0) {
    r.fail(`"cache_write_fraction" must be greater than 0`);
  }
  if (cacheReadUnknown === "manual" && cacheReadManual === null) {
    r.fail(`"cache_read_manual" is required when "cache_read_unknown" is "manual"`);
  }
  if (cacheWriteUnknown === "manual" && cacheWriteManual === null) {
    r.fail(`"cache_write_manual" is required when "cache_write_unknown" is "manual"`);
  }
  if (cacheReadManual !== null && cacheReadManual < 0) {
    r.fail(`"cache_read_manual" must be non-negative`);
  }
  if (cacheWriteManual !== null && cacheWriteManual < 0) {
    r.fail(`"cache_write_manual" must be non-negative`);
  }
  return {
    cacheReadUnknown,
    cacheReadFraction,
    cacheReadManual,
    cacheWriteUnknown,
    cacheWriteFraction,
    cacheWriteManual,
  };
}

function parseSources(root: Reader, base: SourceConfig[]): SourceConfig[] {
  const value = root.value("sources");
  if (value === undefined || value === null) return base.map((source) => ({ ...source }));
  if (!Array.isArray(value)) {
    root.fail(`"sources" must be a list`);
  }
  const seen = new Set<string>();
  return value.map((item, index) => {
    const r = new Reader(root.ctx, item, `sources[${index}]`, true);
    r.checkKeys(["id", "kind", "url", "api_key_env", "enabled"]);
    const id = r.string("id", "", true);
    if (!isSafeId(id)) {
      r.fail(`source id "${id}" must match ${"^[A-Za-z0-9][A-Za-z0-9._-]*$"}`);
    }
    if (seen.has(id)) r.fail(`duplicate source id "${id}"`);
    seen.add(id);
    const kind = r.string("kind", "", true);
    const url = r.optionalString("url");
    if (kind !== "manual" && url === null) {
      r.fail(`"url" is required for source kind "${kind}"`);
    }
    return {
      id,
      kind,
      url,
      apiKeyEnv: r.optionalString("api_key_env"),
      enabled: r.boolean("enabled", true),
    };
  });
}

function parseFunding(root: Reader, base: CleverfitConfig["funding"]): CleverfitConfig["funding"] {
  const r = root.child("funding");
  r.checkKeys(["order", "sources"]);
  const orderValue = r.value("order");
  let order: FundingType[] = [...base.order];
  if (orderValue !== undefined && orderValue !== null) {
    if (!Array.isArray(orderValue) || orderValue.some((v) => typeof v !== "string")) {
      r.fail(`"order" must be a list of funding types`);
    }
    order = orderValue as FundingType[];
    if (order.some((type) => !FUNDING_TYPES.includes(type))) {
      r.fail(`"order" entries must be one of: ${FUNDING_TYPES.join(", ")}`);
    }
    if (new Set(order).size !== order.length) r.fail(`"order" contains duplicate funding types`);
  }
  const sourcesValue = r.value("sources");
  let sources: FundingSourceConfig[];
  if (sourcesValue === undefined || sourcesValue === null) {
    sources = base.sources.map((source) => ({ ...source }));
  } else {
    if (!Array.isArray(sourcesValue)) r.fail(`"sources" must be a list`);
    const list = sourcesValue as unknown[];
    const seen = new Set<string>();
    sources = list.map((item, index) => {
      const s = new Reader(r.ctx, item, `funding.sources[${index}]`, true);
      s.checkKeys([
        "id",
        "type",
        "priority",
        "provider",
        "providers",
        "authoritative_source",
        "plan",
        "plan_price_usd",
        "period",
        "allowance_source",
        "fee_percent",
      ]);
      const id = s.string("id", "", true);
      if (!isSafeId(id)) {
        s.fail(`funding source id "${id}" must match ${"^[A-Za-z0-9][A-Za-z0-9._-]*$"}`);
      }
      if (seen.has(id)) s.fail(`duplicate funding source id "${id}"`);
      seen.add(id);
      const type = s.enumValue("type", FUNDING_TYPES, "free");
      const priority = s.number("priority", index);
      if (!Number.isInteger(priority) || priority < 0)
        s.fail(`"priority" must be a non-negative integer`);
      const provider = s.optionalString("provider");
      const providers = s.stringArray("providers", []);
      const authoritativeSource = s.optionalString("authoritative_source");
      const plan = s.optionalString("plan");
      const planPrice = s.optionalNumber("plan_price_usd");
      if (planPrice !== null && planPrice < 0) s.fail(`"plan_price_usd" must be non-negative`);
      const period = s.optionalString("period");
      if (period !== null && period !== "month") s.fail(`"period" must be "month" when set`);
      const allowanceSource = s.has("allowance_source")
        ? s.enumValue("allowance_source", ["api", "manual"] as const, "api")
        : null;
      const feePercent = s.number("fee_percent", 0);
      if (feePercent < 0 || feePercent > 100) s.fail(`"fee_percent" must be between 0 and 100`);
      if (type === "free") {
        if (providers.length === 0)
          s.fail(`free funding sources require a non-empty "providers" list`);
      } else if (provider === null) {
        s.fail(`"${type}" funding sources require a "provider"`);
      }
      if (type === "subscription" && plan === null) {
        s.fail(`subscription funding sources require a "plan"`);
      }
      return {
        id,
        type,
        priority,
        provider,
        providers,
        authoritativeSource,
        plan,
        planPriceUsd: planPrice,
        period,
        allowanceSource,
        feePercent,
      };
    });
  }
  return { order, sources };
}

function parseCeiling(r: Reader, fallback: CostCeilingConfig | null): CostCeilingConfig | null {
  const value = r.value("cost_ceiling");
  if (value === undefined || value === null) return fallback ? { ...fallback } : null;
  if (typeof value !== "object" || Array.isArray(value)) {
    r.fail(`"cost_ceiling" must be a mapping`);
  }
  const c = new Reader(r.ctx, value, `${r.path}.cost_ceiling`, true);
  c.checkKeys(["kind", "usd_per_1m_blended", "ratio"]);
  const kind = c.enumValue("kind", ["absolute", "fraction_of_frontier"] as const, "absolute");
  const usd = c.optionalNumber("usd_per_1m_blended");
  const ratio = c.optionalNumber("ratio");
  if (kind === "absolute") {
    if (usd === null || usd < 0)
      c.fail(`absolute ceilings require a non-negative "usd_per_1m_blended"`);
    return { kind, usdPer1mBlended: usd, ratio: null };
  }
  if (ratio === null || ratio <= 0)
    c.fail(`fraction_of_frontier ceilings require a positive "ratio"`);
  return { kind, usdPer1mBlended: null, ratio };
}

function parseCategory(item: unknown, index: number, ctx: { file: string }): CategoryConfig {
  const r = new Reader(ctx, item, `categories[${index}]`, true);
  r.checkKeys([
    "id",
    "name",
    "intended_use",
    "funding",
    "rank_by_funding",
    "selection",
    "max_results",
    "min_score",
    "min_speed",
    "min_context",
    "features",
    "exclude_training",
    "require_zdr",
    "denied_regions",
    "min_rate_limit_rpm",
    "score_delta",
    "score_fraction",
    "cost_ceiling",
  ]);
  const id = r.string("id", "", true);
  if (!isSafeId(id)) {
    r.fail(`category id "${id}" must match ${"^[A-Za-z0-9][A-Za-z0-9._-]*$"}`);
  }
  const name = r.string("name", "", true);
  const intendedUse = r.string("intended_use", "", true);
  const funding = r.stringArray("funding", ["free", "subscription", "payg"]) as FundingType[];
  for (const type of funding) {
    if (!FUNDING_TYPES.includes(type)) {
      r.fail(`"funding" entries must be one of: ${FUNDING_TYPES.join(", ")}`);
    }
  }
  if (funding.length === 0) r.fail(`"funding" must name at least one funding class`);
  if (new Set(funding).size !== funding.length) r.fail(`"funding" contains duplicate classes`);
  const selection = r.enumValue("selection", SELECTIONS, "best_score");
  const maxResults = r.number("max_results", 10);
  if (!Number.isInteger(maxResults) || maxResults < 1)
    r.fail(`"max_results" must be an integer of at least 1`);
  const minScoreValue = r.value("min_score");
  let minScore: number | "median_fundable_paid" | null = null;
  if (minScoreValue !== undefined && minScoreValue !== null) {
    if (minScoreValue === "median_fundable_paid") {
      minScore = "median_fundable_paid";
    } else if (typeof minScoreValue === "number" && Number.isFinite(minScoreValue)) {
      minScore = minScoreValue;
    } else {
      r.fail(`"min_score" must be a number, "median_fundable_paid", or null`);
    }
  }
  const minSpeed = r.optionalNumber("min_speed");
  if (minSpeed !== null && minSpeed < 0) r.fail(`"min_speed" must be non-negative`);
  const minContext = r.optionalNumber("min_context");
  if (minContext !== null && minContext < 0) r.fail(`"min_context" must be non-negative`);
  const features = r.stringArray("features", []);
  for (const feature of features) {
    if (!(FEATURES as readonly string[]).includes(feature)) {
      r.fail(`"features" entries must be one of: ${FEATURES.join(", ")}`);
    }
  }
  const minRateLimitRpm = r.optionalNumber("min_rate_limit_rpm");
  if (minRateLimitRpm !== null && minRateLimitRpm < 0) {
    r.fail(`"min_rate_limit_rpm" must be non-negative`);
  }
  const scoreDelta = r.optionalNumber("score_delta");
  if (scoreDelta !== null && scoreDelta < 0) r.fail(`"score_delta" must be non-negative`);
  const scoreFraction = r.optionalNumber("score_fraction");
  if (scoreFraction !== null && (scoreFraction <= 0 || scoreFraction > 1)) {
    r.fail(`"score_fraction" must be greater than 0 and at most 1`);
  }
  return {
    id,
    name,
    intendedUse,
    funding,
    rankByFunding: r.boolean("rank_by_funding", true),
    selection,
    maxResults,
    minScore,
    minSpeed,
    minContext,
    features,
    excludeTraining: r.boolean("exclude_training", false),
    requireZdr: r.boolean("require_zdr", false),
    deniedRegions: r.stringArray("denied_regions", []),
    minRateLimitRpm,
    scoreDelta,
    scoreFraction,
    costCeiling: parseCeiling(r, null),
  };
}

function parseCategories(root: Reader, base: CategoryConfig[]): CategoryConfig[] {
  const value = root.value("categories");
  if (value === undefined || value === null) return base.map((category) => ({ ...category }));
  if (!Array.isArray(value)) root.fail(`"categories" must be a list`);
  const seen = new Set<string>();
  return value.map((item, index) => {
    const category = parseCategory(item, index, root.ctx);
    if (seen.has(category.id))
      root.fail(`categories[${index}]: duplicate category id "${category.id}"`);
    seen.add(category.id);
    return category;
  });
}

function mergeWorkload(
  base: WorkloadConfig | undefined,
  raw: unknown,
  index: string,
  ctx: { file: string },
): WorkloadConfig {
  const r = new Reader(ctx, raw, `workloads.${index}`, true);
  r.checkKeys([
    "input",
    "output",
    "cache_read",
    "cache_write",
    "context_p95",
    "time_mix",
    "monthly",
    "provenance",
    "assumptions",
  ]);
  const shares = {
    input: r.number("input", base?.input ?? 0),
    output: r.number("output", base?.output ?? 0),
    cacheRead: r.number("cache_read", base?.cacheRead ?? 0),
    cacheWrite: r.number("cache_write", base?.cacheWrite ?? 0),
  };
  for (const [key, value] of Object.entries(shares)) {
    if (value < 0 || value > 1) r.fail(`"${key}" share must be between 0 and 1`);
  }
  const sum = shares.input + shares.output + shares.cacheRead + shares.cacheWrite;
  if (Math.abs(sum - 1) > 1e-6) r.fail(`workload shares must sum to 1 (got ${sum.toFixed(6)})`);
  const contextP95 = r.optionalNumber("context_p95");
  if (contextP95 !== null && contextP95 <= 0) r.fail(`"context_p95" must be positive`);
  let timeMix: { peakShare: number } | null = base?.timeMix ? { ...base.timeMix } : null;
  if (r.has("time_mix")) {
    const tm = r.child("time_mix", true);
    tm.checkKeys(["peak_share"]);
    const peakShare = tm.number("peak_share", 0);
    if (peakShare < 0 || peakShare > 1) tm.fail(`"peak_share" must be between 0 and 1`);
    timeMix = { peakShare };
  }
  let monthly = base?.monthly ? { ...base.monthly } : null;
  if (r.has("monthly")) {
    const m = r.child("monthly", true);
    m.checkKeys(["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens"]);
    const parsed = {
      inputTokens: m.number("input_tokens", 0),
      outputTokens: m.number("output_tokens", 0),
      cacheReadTokens: m.number("cache_read_tokens", 0),
      cacheWriteTokens: m.number("cache_write_tokens", 0),
    };
    for (const [key, value] of Object.entries(parsed)) {
      if (value < 0) m.fail(`"${key}" must be non-negative`);
    }
    monthly = parsed;
  }
  const provenance = r.enumValue(
    "provenance",
    ["config", "example", "local-usage"] as const,
    base?.provenance ?? "config",
  );
  return {
    ...shares,
    contextP95,
    timeMix,
    monthly,
    provenance,
    assumptions: r.stringArray("assumptions", base?.assumptions ?? []),
  };
}

function parseWorkloads(
  root: Reader,
  base: CleverfitConfig["workloads"],
): CleverfitConfig["workloads"] {
  const value = root.value("workloads");
  if (value === undefined || value === null) {
    return Object.fromEntries(
      Object.entries(base).map(([key, workload]) => [key, { ...workload }]),
    );
  }
  if (typeof value !== "object" || Array.isArray(value)) root.fail(`"workloads" must be a mapping`);
  const result: CleverfitConfig["workloads"] = {};
  for (const [id, raw] of Object.entries(value as Raw)) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) {
      root.fail(
        `workload id "${id}" must contain only letters, digits, dots, dashes, or underscores`,
      );
    }
    result[id] = mergeWorkload(base[id], raw, id, root.ctx);
  }
  return result;
}

function parseCalibration(
  root: Reader,
  base: CleverfitConfig["calibration"],
): CleverfitConfig["calibration"] {
  const r = root.child("calibration");
  r.checkKeys(["examples"]);
  const value = r.value("examples");
  if (value === undefined || value === null) {
    return { examples: { ...base.examples } };
  }
  if (typeof value !== "object" || Array.isArray(value)) r.fail(`"examples" must be a mapping`);
  const examples: Record<string, string | string[]> = { ...base.examples };
  for (const [key, raw] of Object.entries(value as Raw)) {
    if (typeof raw === "string") {
      examples[key] = raw;
    } else if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
      examples[key] = raw as string[];
    } else {
      r.fail(`calibration example "${key}" must be a model id or a list of model ids`);
    }
  }
  return { examples };
}

function parseCoverage(
  root: Reader,
  base: CleverfitConfig["coverage"],
): CleverfitConfig["coverage"] {
  const r = root.child("coverage");
  r.checkKeys([
    "price_change_threshold_percent",
    "snapshot_freshness_days",
    "max_items_per_section",
  ]);
  const priceChangeThresholdPercent = r.number(
    "price_change_threshold_percent",
    base.priceChangeThresholdPercent,
  );
  if (priceChangeThresholdPercent < 0)
    r.fail(`"price_change_threshold_percent" must be non-negative`);
  const freshness = r.number("snapshot_freshness_days", base.snapshotFreshnessDays);
  if (!Number.isInteger(freshness) || freshness < 1) {
    r.fail(`"snapshot_freshness_days" must be a positive integer`);
  }
  const maxItems = r.number("max_items_per_section", base.maxItemsPerSection);
  if (!Number.isInteger(maxItems) || maxItems < 1) {
    r.fail(`"max_items_per_section" must be a positive integer`);
  }
  return {
    priceChangeThresholdPercent,
    snapshotFreshnessDays: freshness,
    maxItemsPerSection: maxItems,
  };
}

function parseOutput(root: Reader, base: OutputConfig): OutputConfig {
  const r = root.child("output");
  r.checkKeys(["dir", "write_json", "write_diff"]);
  return {
    dir: r.stringAllowEmpty("dir", base.dir),
    writeJson: r.boolean("write_json", base.writeJson),
    writeDiff: r.boolean("write_diff", base.writeDiff),
  };
}

function parseModalities(value: unknown, r: Reader): Modalities | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) r.fail(`"modalities" must be a mapping`);
  const m = new Reader(r.ctx, value, `${r.path}.modalities`, true);
  m.checkKeys(["input", "output"]);
  return {
    input: m.stringArray("input", []),
    output: m.stringArray("output", []),
  };
}

function parseManualModel(item: unknown, index: number, ctx: { file: string }): ManualModelConfig {
  const r = new Reader(ctx, item, `manual.models[${index}]`, true);
  r.checkKeys([
    "id",
    "name",
    "family",
    "creator",
    "release_date",
    "open_weights",
    "context_window",
    "max_output",
    "modalities",
  ]);
  return {
    id: r.string("id", "", true),
    name: r.string("name", "", true),
    family: r.optionalString("family"),
    creator: r.optionalString("creator"),
    releaseDate: r.optionalString("release_date"),
    openWeights: r.has("open_weights") ? r.boolean("open_weights", false) : null,
    contextWindow: r.optionalNumber("context_window"),
    maxOutput: r.optionalNumber("max_output"),
    modalities: parseModalities(r.value("modalities"), r),
  };
}

function parsePriceTiers(value: unknown, r: Reader): PriceTier[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) r.fail(`"context_tiers" must be a list`);
  return value.map((item, index) => {
    const t = new Reader(r.ctx, item, `${r.path}.context_tiers[${index}]`, true);
    t.checkKeys(["above_context_tokens", "input", "output", "cache_read", "cache_write"]);
    const above = t.number("above_context_tokens", 0);
    if (above <= 0) t.fail(`"above_context_tokens" must be positive`);
    const prices = {
      input: t.optionalNumber("input"),
      output: t.optionalNumber("output"),
      cacheRead: t.optionalNumber("cache_read"),
      cacheWrite: t.optionalNumber("cache_write"),
    };
    for (const [key, value] of Object.entries(prices)) {
      if (value !== null && value < 0) {
        t.fail(`context tier "${key}" must be non-negative`);
      }
    }
    return { aboveContextTokens: above, ...prices };
  });
}

function parseTimeMultipliers(value: unknown, r: Reader): TimeMultiplier[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) r.fail(`"time_multipliers" must be a list`);
  return value.map((item, index) => {
    const t = new Reader(r.ctx, item, `${r.path}.time_multipliers[${index}]`, true);
    t.checkKeys(["when", "factor"]);
    const factor = t.number("factor", 1);
    if (factor <= 0) t.fail(`"factor" must be positive`);
    return { when: t.string("when", "", true), factor };
  });
}

function parseManualOffer(item: unknown, index: number, ctx: { file: string }): ManualOfferConfig {
  const r = new Reader(ctx, item, `manual.offers[${index}]`, true);
  r.checkKeys([
    "model_id",
    "provider",
    "funding_source",
    "currency",
    "unit",
    "input",
    "output",
    "cache_read",
    "cache_write",
    "context_tiers",
    "time_multipliers",
    "allowance",
    "constraints",
  ]);
  const currency = r.string("currency", "USD");
  if (currency !== "USD") r.fail(`"currency" must be "USD"; cleverfit does not convert currencies`);
  const unit = r.string("unit", "per_1m_tokens");
  if (unit !== "per_1m_tokens") {
    r.fail(`"unit" must be "per_1m_tokens"; per-1K prices are not accepted`);
  }
  const input = r.number("input", Number.NaN);
  const output = r.number("output", Number.NaN);
  if (!Number.isFinite(input) || input < 0) r.fail(`"input" must be a non-negative number`);
  if (!Number.isFinite(output) || output < 0) r.fail(`"output" must be a non-negative number`);
  let allowance: ManualOfferConfig["allowance"] = null;
  if (r.has("allowance")) {
    const a = r.child("allowance", true);
    a.checkKeys(["kind", "amount", "plan"]);
    const kind = a.enumValue("kind", ["per_model_monthly_usd"] as const, "per_model_monthly_usd");
    const amount = a.number("amount", 0);
    if (amount <= 0) a.fail(`"amount" must be positive`);
    allowance = { kind, amount, plan: a.string("plan", "", true) };
  }
  const cacheRead = r.optionalNumber("cache_read");
  const cacheWrite = r.optionalNumber("cache_write");
  if (cacheRead !== null && cacheRead < 0) r.fail(`"cache_read" must be non-negative`);
  if (cacheWrite !== null && cacheWrite < 0) r.fail(`"cache_write" must be non-negative`);
  const constraintsR = r.child("constraints");
  constraintsR.checkKeys(["training", "zdr", "limited_regions", "rate_limit"]);
  return {
    modelId: r.string("model_id", "", true),
    provider: r.string("provider", "", true),
    fundingSourceId: r.optionalString("funding_source"),
    currency: "USD",
    unit: "per_1m_tokens",
    input,
    output,
    cacheRead,
    cacheWrite,
    contextTiers: parsePriceTiers(r.value("context_tiers"), r),
    timeMultipliers: parseTimeMultipliers(r.value("time_multipliers"), r),
    allowance,
    constraints: {
      training: constraintsR.has("training") ? constraintsR.boolean("training", false) : undefined,
      zdr: constraintsR.has("zdr") ? constraintsR.boolean("zdr", false) : undefined,
      limitedRegions: constraintsR.has("limited_regions")
        ? constraintsR.boolean("limited_regions", false)
        : undefined,
      rateLimit: constraintsR.optionalString("rate_limit") ?? undefined,
    },
  };
}

function parseManualScore(item: unknown, index: number, ctx: { file: string }): ManualScoreConfig {
  const r = new Reader(ctx, item, `manual.scores[${index}]`, true);
  r.checkKeys(["model_id", "score_name", "dimension", "score", "speed", "fetched_at"]);
  const score = r.number("score", Number.NaN);
  if (!Number.isFinite(score)) r.fail(`"score" must be a finite number`);
  return {
    modelId: r.string("model_id", "", true),
    scoreName: r.string("score_name", "artificial_analysis_intelligence_index"),
    dimension: r.string("dimension", "custom"),
    score,
    speedTokensPerSecond: r.optionalNumber("speed"),
    fetchedAt: r.optionalString("fetched_at"),
  };
}

function parseManual(root: Reader, base: ManualConfig): ManualConfig {
  const r = root.child("manual");
  r.checkKeys(["models", "offers", "scores"]);
  const parseList = <T>(
    key: string,
    parser: (item: unknown, index: number, ctx: { file: string }) => T,
  ): T[] => {
    const value = r.value(key);
    if (value === undefined || value === null) {
      const fallback =
        key === "models" ? base.models : key === "offers" ? base.offers : base.scores;
      return fallback.map((item) => ({ ...item })) as T[];
    }
    if (!Array.isArray(value)) r.fail(`"${key}" must be a list`);
    return (value as unknown[]).map((item, index) => parser(item, index, r.ctx));
  };
  return {
    models: parseList("models", parseManualModel),
    offers: parseList("offers", parseManualOffer),
    scores: parseList("scores", parseManualScore),
  };
}

function parseBenchmarks(root: Reader, base: BenchmarkConfig[]): BenchmarkConfig[] {
  const value = root.value("benchmarks");
  if (value === undefined || value === null) return base.map((item) => ({ ...item }));
  if (!Array.isArray(value)) root.fail(`"benchmarks" must be a list`);
  return value.map((item, index) => {
    const r = new Reader(root.ctx, item, `benchmarks[${index}]`, true);
    r.checkKeys(["path", "source", "score_name", "dimension", "format"]);
    return {
      path: r.string("path", "", true),
      source: r.string("source", "local-benchmark"),
      scoreName: r.string("score_name", "local_benchmark"),
      dimension: r.string("dimension", "custom"),
      format: r.enumValue("format", ["json"] as const, "json"),
    };
  });
}

function parseAliases(root: Reader, base: Record<string, string>): Record<string, string> {
  const value = root.value("aliases");
  if (value === undefined || value === null) return { ...base };
  if (typeof value !== "object" || Array.isArray(value)) root.fail(`"aliases" must be a mapping`);
  const aliases: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Raw)) {
    if (typeof raw !== "string" || raw.trim() === "") {
      root.fail(`alias "${key}" must map to a non-empty canonical model id`);
    }
    if (key !== raw) aliases[key] = raw;
  }
  const resolved: Record<string, string> = {};
  for (const key of Object.keys(aliases)) {
    const path: string[] = [key];
    let current = aliases[key] as string;
    while (aliases[current] !== undefined) {
      if (path.includes(current)) {
        root.fail(`alias cycle detected: ${[...path, current].join(" -> ")}`);
      }
      path.push(current);
      current = aliases[current] as string;
    }
    resolved[key] = current;
  }
  return resolved;
}

function validateCrossReferences(config: CleverfitConfig, root: Reader): void {
  const fundingTypes = new Set(config.funding.sources.map((source) => source.type));
  for (const type of config.funding.order) {
    if (!fundingTypes.has(type)) {
      root.fail(`funding.order names "${type}" but no funding source of that type is configured`);
    }
  }
  for (const category of config.categories) {
    for (const type of category.funding) {
      if (!fundingTypes.has(type)) {
        root.fail(
          `category "${category.id}" uses funding class "${type}" but no funding source of that type is configured`,
        );
      }
    }
  }
  const sourceIds = new Set(config.sources.map((source) => source.id));
  for (const source of config.funding.sources) {
    if (source.authoritativeSource !== null && !sourceIds.has(source.authoritativeSource)) {
      root.fail(
        `funding source "${source.id}" names authoritative_source "${source.authoritativeSource}", which is not a configured source id`,
      );
    }
  }
  if (!config.workloads["agentic-coding"]) {
    const ids = Object.keys(config.workloads);
    if (ids.length === 0) root.fail(`at least one workload profile is required`);
  }
  const seenManualModels = new Set<string>();
  for (const model of config.manual.models) {
    if (seenManualModels.has(model.id))
      root.fail(`manual.models: duplicate model id "${model.id}"`);
    seenManualModels.add(model.id);
  }
  const fundingIds = new Set(config.funding.sources.map((source) => source.id));
  for (const offer of config.manual.offers) {
    if (offer.fundingSourceId !== null && !fundingIds.has(offer.fundingSourceId)) {
      root.fail(
        `manual offer for "${offer.modelId}" names funding_source "${offer.fundingSourceId}", which is not configured`,
      );
    }
  }
  for (const benchmark of config.benchmarks) {
    if (benchmark.format !== "json") root.fail(`benchmark format must be "json"`);
  }
}

export function parseConfig(value: unknown, file: string): CleverfitConfig {
  if (value === null || value === undefined) {
    return defaultConfig();
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${file}: configuration root must be a mapping`);
  }
  const base = defaultConfig();
  const root = new Reader({ file }, value, "");
  root.checkKeys([
    "general",
    "network",
    "catalog",
    "pricing",
    "sources",
    "funding",
    "workloads",
    "categories",
    "calibration",
    "coverage",
    "output",
    "manual",
    "benchmarks",
    "aliases",
  ]);
  const config: CleverfitConfig = {
    general: parseGeneral(root, base.general),
    network: parseNetwork(root, base.network),
    catalog: parseCatalog(root, base.catalog),
    pricing: parsePricing(root, base.pricing),
    sources: parseSources(root, base.sources),
    funding: parseFunding(root, base.funding),
    workloads: parseWorkloads(root, base.workloads),
    categories: parseCategories(root, base.categories),
    calibration: parseCalibration(root, base.calibration),
    coverage: parseCoverage(root, base.coverage),
    output: parseOutput(root, base.output),
    manual: parseManual(root, base.manual),
    benchmarks: parseBenchmarks(root, base.benchmarks),
    aliases: parseAliases(root, base.aliases),
  };
  validateCrossReferences(config, root);
  return config;
}
