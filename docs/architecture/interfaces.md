# Interfaces

This document defines the contracts between the CLI, the source adapters, the core engines, and the output files. It is the reference for adding a source or consuming the JSON.

## Source adapter contract

Every source implements one interface. Adapters fetch and normalize; they never compute effective prices or categories.

```ts
export interface SourceAdapter {
  readonly kind: string;
  fetch(ctx: FetchContext): Promise<RawSnapshot>;
  normalize(snapshot: RawSnapshot, ctx: NormalizeContext): Promise<NormalizedSourceData>;
}

export interface FetchContext {
  url: string;
  timeoutMs: number;
  userAgent: string;
  fetch: typeof fetch;
}

export interface RawSnapshot {
  sourceId: string;
  url: string;
  fetchedAt: string;      // ISO 8601 UTC
  contentHash: string;    // sha256:<hex>
  contentType: string;
  body: unknown;          // parsed JSON or text
}

export interface NormalizedSourceData {
  models: SourceModel[];
  offers: SourceOffer[];
  scores: SourceScore[];
  warnings: SourceWarning[];
}
```

### Source model

```ts
export interface SourceModel {
  sourceNativeId: string;
  canonicalId?: string;
  name: string;
  family?: string;
  creator?: string;
  releaseDate?: string;
  openWeights?: boolean;
  contextWindow?: number;
  maxOutput?: number;
  modalities?: { input: string[]; output: string[] };
  capabilities?: {
    tools?: boolean;
    reasoning?: boolean;
    structuredOutput?: boolean;
    streaming?: boolean;
    attachments?: boolean;
  };
}
```

### Source offer

```ts
export interface SourceOffer {
  sourceNativeModelId: string;
  provider: string;
  variant?: string | null;     // for example batch or free
  fundingSourceId?: string;   // absent means "derive from config"
  currency: "USD";
  unit: "per_1m_tokens";
  input: number;
  output: number;
  cacheRead?: number | null;
  cacheWrite?: number | null;
  contextTiers?: PriceTier[];
  timeMultipliers?: TimeMultiplier[];
  allowance?: {
    kind: "per_model_monthly_usd";
    amount: number;
    plan: string;
  } | null;
  constraints?: {
    training?: boolean;
    zdr?: boolean;
    limitedRegions?: boolean;
    rateLimit?: string;
  };
  provenance: "api" | "manual";
}
```

### Source score

```ts
export interface SourceScore {
  sourceNativeModelId: string;
  scoreName: string;
  dimension: string;
  score: number;
  speedTokensPerSecond?: number;
  fetchedAt: string;
  provenance: "api" | "manual";
}
```

### Adapter rules

- Never invent a price, score, or capability. Use `null`/absent and a warning.
- Never call another source from inside an adapter.
- Respect the configured timeout and user agent.
- Keep source-specific parsing in the adapter; the core sees only normalized data.
- A malformed record is a warning and is skipped; it does not crash the run.
- A model row with `status: "deprecated"` is skipped; the provider no longer serves it. The adapter records a summary warning with the skipped count.
- Manual adapters read config and produce the same shapes with `provenance: "manual"`.
- Paginate where the source paginates. The Artificial Analysis free API returns 200 models per page (four pages as of 2026-12-08); the adapter fetches every page and merges the results rather than assuming one page is the whole catalog. Four pages per refresh stays well inside the free tier's 100 requests per 24 hours. The live run on 2026-12-08 (UTC 2026-12-09) saw 782 models across four pages, 171 non-null headline Intelligence Index scores, and null coding and agentic indices for every model. The adapter records missing scores in coverage rather than inventing them.
- Canonical ids are compared case-insensitively for identity grouping; the preferred display id is preserved. Names are never fuzzy-matched.

## Configuration

Location: `$XDG_CONFIG_HOME/cleverfit/config.yaml`, defaulting to `~/.config/cleverfit/config.yaml`. Never in the repository.

Resolution order: CLI flags, environment, config file, defaults.

### Example

```yaml
# cleverfit example configuration.
#
# Copy this to $XDG_CONFIG_HOME/cleverfit/config.yaml and edit.
# This file is the complete user-editable configuration. It is plain YAML with
# stable keys, intended to be read and edited directly by an agent. There is no
# hidden settings store.
# Never commit a real configuration: subscription terms, plan prices, and keys
# are user data.

general:
  currency: USD
  data_dir: ""            # empty means $XDG_DATA_HOME/cleverfit
  report_locale: en

network:
  timeout_ms: 20000
  retries: 2
  user_agent: "cleverfit/{version}"

catalog:
  frontier_model: google/gemini-4-neon  # pinned benchmark; null = automatic highest-scored
  frontier_scope: fundable          # or "all"
  frontier_price_basis: list        # or "effective"
  score_name: artificial_analysis_intelligence_index

pricing:
  cache_read_unknown: fraction      # or "input" / "exclude" / "manual"
  cache_read_fraction: 0.10         # 10% of input price; most common observed ratio
  cache_read_manual: null           # used only when cache_read_unknown is "manual"
  cache_write_unknown: input        # or "fraction" / "exclude" / "manual"
  cache_write_fraction: 0.50
  cache_write_manual: null

sources:
  - id: modelsdev
    kind: modelsdev
    url: https://models.dev/api.json
    enabled: true
  - id: openrouter
    kind: openrouter
    url: https://openrouter.ai/api/v1/models
    enabled: true
  - id: opencode-go
    kind: opencode-go
    url: https://opencode.ai/inference/go/v1/models
    enabled: true
  - id: artificial-analysis
    kind: artificial-analysis
    url: https://artificialanalysis.ai/api/v2/language/models/free
    api_key_env: AA_API_KEY
    enabled: true
  - id: manual
    kind: manual
    enabled: true

funding:
  order: [free, subscription, payg]
  sources:
    - id: free
      type: free
      priority: 0
      providers: [opencode, openrouter]   # free offers from these providers are fundable
    - id: go
      type: subscription
      provider: opencode-go
      authoritative_source: opencode-go
      plan: go
      plan_price_usd: 10
      period: month
      allowance_source: api
      priority: 1
    - id: openrouter
      type: payg
      provider: openrouter
      authoritative_source: openrouter
      fee_percent: 5.5
      priority: 2

# Workload shares are configuration. cleverfit computes the blended price from
# these shares; a provider-published blended price is never assumed.
workloads:
  agentic-coding:
    input: 0.10
    output: 0.02
    cache_read: 0.87
    cache_write: 0.01
    context_p95: 120000
    monthly:
      input_tokens: 10000000
      output_tokens: 2000000
      cache_read_tokens: 87000000
      cache_write_tokens: 1000000
  chat:
    input: 0.65
    output: 0.30
    cache_read: 0.05
    cache_write: 0.00
    context_p95: 32000

# Categories are a configurable list. They are independent, and their order here
# is presentation order, not a ranking. The three below are the default examples;
# rename them, change their capability and economics criteria, add, or remove
# categories. Every numeric criterion is configurable per category. The engine
# evaluates exactly what is defined here.
categories:
  - id: free
    name: Free
    intended_use: "Best no-cost option for low-stakes work"
    funding: [free]
    selection: best_score
    min_score: null                 # no score criterion; unscored free models are eligible
    min_speed: 0
    min_rate_limit_rpm: null
    max_results: 10
  - id: workhorse
    name: Workhorse
    intended_use: "Everyday work; good capability, speed, and low cost"
    funding: [free, subscription, payg]
    selection: best_score_under_ceiling
    min_score: median_fundable_paid  # median of scored fundable paid offers
    min_speed: 40
    min_rate_limit_rpm: null
    max_results: 10
    cost_ceiling:
      kind: absolute
      usd_per_1m_blended: 0.50
  - id: almost-frontier
    name: Almost-frontier
    intended_use: "Near-frontier capability at a fraction of the frontier cost"
    funding: [free, subscription, payg]
    selection: best_score_under_ceiling
    min_score: null
    min_speed: 30
    min_rate_limit_rpm: null
    max_results: 10
    score_delta: 35                 # floor = max(frontier - 35, frontier * 0.43)
    score_fraction: 0.43
    cost_ceiling:
      kind: fraction_of_frontier
      ratio: 0.12

calibration:
  examples:
    free: best-free
    workhorse:
      - deepseek/deepseek-v4.1-flash-1017
    almost_frontier:
      - moonshotai/kimi-k3.1-pro

coverage:
  price_change_threshold_percent: 2
  snapshot_freshness_days: 14
  max_items_per_section: 100

output:
  dir: ""                # empty means $XDG_DATA_HOME/cleverfit/reports
  write_json: true
  write_diff: true

# Optional manual offers/scores use the same normalized shapes, provenance "manual".
manual:
  models: []
  offers: []
  scores: []

# Optional local benchmark JSON files.
benchmarks: []
# - path: ./benchmarks/coding.json
#   source: local-benchmark
#   score_name: coding
#   dimension: coding
#   format: json

# Exact aliases only; keys may be canonical ids, source-native ids, or
# "<source-id>:<native-id>".
aliases: {}
```

### Configuration rules

- Unknown keys are errors, not ignored, unless prefixed with `x-`.
- The complete user-editable configuration is plain YAML with stable keys. An agent can inspect and edit the file directly; there is no hidden settings store or database.
- Categories are independent; the configured order is presentation order, not a ranking. Each category has an intended use.
- Every numeric criterion is configurable per category; the blended price is computed from the workload mix, never assumed from the provider.
- A category may omit the score criterion; unscored models are eligible and sort after scored models.
- Cache-read fallback defaults to 10% of input; cache-write fallback defaults to input.
- Workload shares must sum to 1 within tolerance.
- Categories must reference known funding sources.
- A provider with a dedicated adapter must name it in `authoritative_source`; general catalogs then supply metadata only, and duplicate fundable offers are refused. A manual offer with an explicit `funding_source` is exempt from this suppression so it can add a model or price the dedicated API does not list.
- A funding source without `authoritative_source` may fund offers from any enabled source whose provider it names.
- A subscription with no plan price or no allowance is valid but its effective price is unavailable; the report says so.
- API keys are never written to config. The config names the environment variable.

### Secrets

- Read `api_key_env` from the environment.
- If `$XDG_CONFIG_HOME/cleverfit/.env` exists, load it as defaults; the process environment wins.
- Never log or persist secret values.
- Warn when the `.env` file is readable by group or others.

## CLI

```text
cleverfit init [--force]
cleverfit refresh [--offline] [--source <id>] [--json]
cleverfit report [--profile <id>] [--json] [--no-diff] [--output <dir>]
cleverfit check [--json] [--strict]
cleverfit usage import --opencode [--db <path>] [--profile <id>]
cleverfit sources list [--json]
cleverfit sources test [<id>] [--json]
```

Global flags: `--config <path>`, `--data-dir <path>`, `--json`, `--verbose`, `--quiet`, `--version`, `--help`.

`cleverfit help <command>` and `<command> --help` (including `sources list`, `sources test`, and `usage import`) print per-command help with options, examples, output shape, exit codes, and network/quota/write side effects. Help resolves before any configuration load: it makes no network requests, spends no Artificial Analysis quota, and writes nothing. With `--json`, stdout is exactly one JSON object — including for `--help` and `--version` — logs and warnings stay on stderr, and failures use `{"ok": false, "error": {"code", "message", "hint"?}}`. Command-specific flags are rejected on commands they do not belong to, with a hint naming the owning command.

### Command behavior

- `init` writes a commented config if none exists and prints the path. It does not write secrets.
- `refresh` fetches enabled sources, writes snapshots and `catalog.json`, and prints a summary. `--offline` uses existing snapshots and fails if none exist.
- `report` computes recommendations from the latest catalog and writes `report.md` (including the diff section) and `recommendations.json`, plus `diff.md` when the standalone diff is enabled. It never makes network calls.
- `check` validates config and snapshots, prints source and coverage status, and exits nonzero on invalid config or unusable snapshots.
- `usage import` reads the OpenCode SQLite database read-only, aggregates token counts, and writes a local profile. It copies no prompts or messages.
- `sources list` prints configured sources and their status.
- `sources test` fetches one source and reports the parsed model and offer counts.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Success, including a partial source failure that still produced usable output |
| 1 | Runtime failure: no usable snapshots, all sources failed, or analysis could not run |
| 2 | Configuration or usage error |
| 130 | Interrupted |

Partial source failures are warnings in the report and do not change a successful exit to 1. `check --strict` treats stale sources and unresolved models as a failure.

### Logging

- Human logs go to stderr; structured output goes to stdout or files.
- Levels: error, warn, info, debug.
- Secrets, authorization headers, and full query strings are redacted.
- A `--verbose` run may include source URLs but never key values.

## Outputs

Data directory: `$XDG_DATA_HOME/cleverfit` by default, overridable.

```text
<data-dir>/
  snapshots/<source-id>/<timestamp>.json
  catalog.json
  profiles/<id>.json
  reports/<timestamp>/
    report.md            # includes the diff section
    recommendations.json
    diff.md              # optional standalone diff
  latest.json          # pointer to the newest report directory
```

### recommendations.json

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-12-08T16:00:00Z",
  "profile": "agentic-coding",
  "catalog": { "schemaVersion": 1, "sources": [] },
  "thresholds": {},
  "categories": [
    {
      "id": "workhorse",
      "intendedUse": "Everyday work; good capability, speed, and low cost.",
      "ranked": [
        {
          "rank": 1,
          "modelId": "deepseek/deepseek-v4.1-flash-1017",
          "offerId": "opencode-go/deepseek-v4.1-flash/go",
          "offerNativeId": "deepseek-v4.1-flash",
          "fundingSourceId": "go",
          "score": 48.2,
          "speed": 75.0,
          "effectivePrice": {
            "input": 0.015,
            "output": 0.06,
            "cacheRead": 0.0003,
            "cacheWrite": null,
            "blendedUsdPer1m": 0.021
          },
          "allowanceConsumption": 0.248,
          "constraints": [],
          "evidence": []
        }
      ]
    }
  ],
  "coverage": {
    "unmatchedModels": [],
    "unscoredModels": [],
    "staleSources": [],
    "missingCachePrices": [],
    "excludedOffers": []
  },
  "diff": {}
}
```

The schema is versioned. Additive fields are allowed within a major version; removals and renames require a new major version.

## Extension guide

### Add a source adapter

1. Create `src/sources/<kind>.ts` implementing `SourceAdapter`.
2. Add fixtures under `tests/fixtures/<kind>/`.
3. Add unit tests for normalization and malformed records.
4. Register the kind in `src/sources/registry.ts`.
5. Add a `sources` entry to `config.example.yaml`.
6. Document the source, its terms, and its attribution in `docs/architecture/README.md` or `docs/sources.md`.

No pricing, category, or report code changes.

### Add a benchmark input

1. Add a `benchmarks` entry pointing at a JSON or CSV file, or implement a benchmark adapter.
2. Each score must include a model reference, score name, dimension, date, and source.
3. Add example rows to `examples/benchmarks/`.
4. The category engine picks up the score through the configured `score_name`.

### Add a funding source

1. Add a `funding.sources` entry.
2. If the source computes effective prices differently, extend the pricing engine with a named strategy and tests; do not special-case it in category code.

## Error and warning model

- Errors stop the command and set an exit code.
- Warnings annotate the run, appear in coverage, and never silently disappear.
- A source warning includes the source id, record index when applicable, and a redacted detail.
- A configuration error names the file, key path, and expected shape.
