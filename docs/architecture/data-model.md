# Data model

The catalog is a single versioned JSON document (`catalog.json`) produced from immutable raw snapshots. It is the only input the pricing and category engines need.

## Snapshots

A snapshot is the raw response from one source at one time.

```json
{
  "schemaVersion": 1,
  "sourceId": "opencode-go",
  "url": "https://opencode.ai/inference/go/v1/models",
  "fetchedAt": "2026-12-08T16:00:00Z",
  "contentHash": "sha256:...",
  "contentType": "application/json",
  "body": {}
}
```

Snapshots are written under the data directory as `snapshots/<source-id>/<timestamp>.json`. They are never edited. A catalog points at the latest successful snapshot per source and records the source status. A refresh with byte-identical content records the successful fetch against the existing snapshot and does not write a duplicate.

## Source status

```json
{
  "sourceId": "openrouter",
  "status": "ok",
  "lastSuccessAt": "2026-12-08T16:00:00Z",
  "lastAttemptAt": "2026-12-08T16:00:00Z",
  "snapshot": "snapshots/openrouter/2026-12-08T16-00-00Z.json",
  "error": null
}
```

`status` is `ok`, `stale`, `failed`, or `skipped`. A skipped source (for example, a missing API key) keeps its last successful snapshot and reports the reason. A stale source keeps its last successful snapshot; a failed source with no snapshot contributes nothing and appears in coverage.

## Model

One conceptual model, independent of where it is sold.

```json
{
  "id": "deepseek/deepseek-v4.1-flash-1017",
  "name": "DeepSeek V4.1 Flash 1017",
  "family": "deepseek-flash",
  "creator": "DeepSeek",
  "releaseDate": "2026-10-17",
  "openWeights": true,
  "contextWindow": 1000000,
  "maxOutput": 384000,
  "modalities": { "input": ["text", "image"], "output": ["text"] },
  "capabilities": { "tools": true, "reasoning": true, "structuredOutput": true },
  "aliases": ["opencode-go/deepseek-v4.1-flash", "deepseek-v4.1-flash-1017"]
}
```

`id` is the canonical id chosen by the identity resolver. Source-native ids live in `aliases` so provenance is never lost.

## Offer

A way to reach a model through one provider and one funding source.

```json
{
  "id": "opencode-go/deepseek-v4.1-flash/go",
  "modelId": "deepseek/deepseek-v4.1-flash-1017",
  "provider": "opencode-go",
  "fundingSourceId": "go",
  "sourceId": "opencode-go",
  "sourceFetchedAt": "2026-12-08T16:00:00Z",
  "price": {
    "currency": "USD",
    "unit": "per_1m_tokens",
    "input": 0.15,
    "output": 0.6,
    "cacheRead": 0.003,
    "cacheWrite": null,
    "contextTiers": [],
    "timeMultipliers": [
      { "when": "weekday 01:00-04:00, 06:00-10:00 UTC", "factor": 2 }
    ]
  },
  "allowance": { "kind": "monthly_usd", "amount": 100, "plan": "go" },
  "constraints": { "training": false, "zdr": true, "limitedRegions": false },
  "fundable": true,
  "provenance": "api"
}
```

The same model can have several offers, each with its own price and funding source. Offers are never merged across providers; only the model identity is merged.

### Offer universe and authority

- **Fundable offer:** a configured funding source explicitly covers the offer's provider. Only fundable offers participate in category ranking.
- **Reference-only offer:** the provider has no configured funding path. The offer stays in the catalog for context, coverage, and future configuration, but it never enters a category.
- **Deprecated rows:** models.dev rows with `status: "deprecated"` are skipped because the provider no longer serves them. They do not create models, offers, or free picks.
- **Authoritative adapter:** for a provider with a dedicated adapter, that adapter is the only source of fundable offers. General catalogs such as models.dev supply model metadata and identifiers for the same provider, not duplicate offers. A manual offer with an explicit `funding_source` is exempt so users can add models or prices the dedicated API does not list.

The default frontier scope is the set of fundable models. A config option may widen it to the full catalog, in which case the report says so. This keeps a 10,000-model catalog from turning the category population into noise. By default the benchmark is pinned to `google/gemini-4-neon` (`catalog.frontier_model`); `null` restores automatic highest-scored anchoring inside the configured scope.

## Price schedule

- `input`, `output`, `cacheRead`, `cacheWrite`: USD per 1M tokens.
- `contextTiers`: optional list of `{ aboveContextTokens, input, output, cacheRead, cacheWrite }`.
- `timeMultipliers`: optional list of conditions and factors; defaults use the base price.
- `feePercent`: gateway or credit fee, held on the funding source rather than the offer unless the fee is provider-specific.
- `currency` and `unit` are explicit; unsupported values are rejected.

## Funding source

```json
{
  "id": "go",
  "type": "subscription",
  "priority": 1,
  "provider": "opencode-go",
  "authoritativeSource": "opencode-go",
  "plan": "go",
  "planPrice": 10,
  "period": "month",
  "allowanceSource": "api",
  "feePercent": 0
}
```

Types are `free`, `subscription`, and `payg`. The priority order is configurable and defaults to free, subscription, payg. A `free` source has no fees and no allowance. `authoritativeSource` names the adapter allowed to create fundable offers for that provider. `allowanceSource` is `api` or `manual`; a manual source supplies per-model values in config.

## Workload profile

```json
{
  "id": "agentic-coding",
  "shares": { "input": 0.10, "output": 0.02, "cacheRead": 0.87, "cacheWrite": 0.01 },
  "contextP95": 120000,
  "monthly": {
    "inputTokens": 10000000,
    "outputTokens": 2000000,
    "cacheReadTokens": 87000000,
    "cacheWriteTokens": 1000000
  },
  "provenance": "example"
}
```

Shares must sum to 1. The built-in profiles carry a documented **example** monthly volume so allowance impact can be computed out of the box; the report labels it as an example and points at `usage import`. A profile derived from local usage is marked `provenance: "local-usage"` and replaces the example in the report.

## Benchmark score

```json
{
  "modelId": "moonshotai/kimi-k3.1-pro",
  "source": "artificial-analysis",
  "scoreName": "artificial_analysis_intelligence_index",
  "dimension": "headline",
  "score": 57.4,
  "speedTokensPerSecond": 61.2,
  "fetchedAt": "2026-12-08T16:00:00Z",
  "provenance": "api"
}
```

Scores are keyed by model and score name. A model can have a headline score and optional dimension scores. The category engine uses the configured score name, defaulting to the headline index. Missing is unknown; it is never zero.

## Category rule

The category list is configuration. The engine evaluates the configured list; ids and names are not reserved. Categories are independent, and list order is presentation order, not a ranking. The default set ships `free`, `workhorse`, and `almost-frontier`. Each entry is one rule:

```json
{
  "id": "workhorse",
  "name": "Workhorse",
  "intendedUse": "Everyday work; good capability, speed, and low cost.",
  "eligibility": {
    "minScore": null,
    "minSpeed": 40,
    "minContext": 100000,
    "features": ["tools"],
    "excludeTraining": true,
    "requireZdr": false,
    "minRateLimitRpm": null
  },
  "costCeiling": { "kind": "absolute", "usdPer1mBlended": 0.5 },
  "selection": "best_score_under_ceiling",
  "maxResults": 10
}
```

Rules are declarative. The engine does not contain category-specific branches; it evaluates the configured rule against each offer. A null `minScore` means no score criterion; unscored models are eligible and sort after scored models.

## Category result

```json
{
  "category": "workhorse",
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
      "effectivePrice": { "blendedUsdPer1m": 0.021, "input": 0.015, "output": 0.06 },
      "allowanceConsumption": 0.248,
      "evidence": ["..."],
      "constraints": []
    }
  ]
}
```

## Identity resolution

Resolution is deliberately conservative:

1. Exact configured alias.
2. Exact canonical identifier from any source. Ids are compared case-insensitively for grouping; the preferred display id is preserved.
3. Exact source-native identifier for the same source.

Anything else is unresolved. Normalized names produce candidates for the coverage report but never an automatic merge. Each unresolved entry records whether a fundable funding path exists and the closest candidate ids. An unresolved pair can be fixed by adding an alias in config or by correcting the adapter's canonical-id mapping.

For a provider with a dedicated adapter, that adapter is authoritative for offers; a general catalog contributes metadata and identifiers only. This prevents a models.dev record and a dedicated Go or OpenRouter record from becoming two fundable offers for the same model.

## Catalog versioning

`catalog.json` carries `schemaVersion`. A schema change that removes or renames fields increments the major version. Additive fields do not. Reports and recommendations carry the schema version they were produced from. The catalog also records unmatched benchmark rows, source warnings, and coverage counts.

## Invariants

- Every offer references one model and one funding source.
- Every model has at least one source-native id in `aliases`.
- Every price and score has `sourceId` and `fetchedAt`.
- A model with no score has no recommendation in a category that requires a score; a category with no score criterion may list it after scored models.
- Unresolved models never enter the category engine.
- Manual entries are marked `provenance: "manual"`.
