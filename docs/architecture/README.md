# cleverfit architecture

This directory is the durable technical reference for cleverfit. Requirements live in `openspec/specs/` and `openspec/changes/`; this directory explains how the system is shaped, why, and where it is allowed to change.

## What cleverfit is

A periodic model-economics engine for personal AI agent fleets. It answers one question: **given the models a person can reach right now, which model is the best choice in each capability category?** It refreshes from public catalogs, benchmark data, and subscription terms, then emits a ranked report and a diff against the previous run.

It is not a gateway, proxy, or router. It makes no request-path decisions and changes no agent configuration. Task-to-model selection remains a human decision.

## Quality attributes

1. **Reproducible.** A run is a pure function of stored snapshots and configuration. The same inputs produce the same recommendations.
2. **Explainable.** Every price and recommendation shows its inputs: list price, funding source, plan price, allowance, fee, workload mix, score, and source date.
3. **Honest about missing data.** A missing benchmark, cache price, or source never becomes zero or a silent guess. It becomes an explicit coverage entry.
4. **Safe by default.** No secrets in the repository, no personal usage data in outputs, no telemetry, and network access only to configured sources.
5. **Extensible at the edges.** New sources, subscriptions, and benchmark inputs are adapters or config. The pricing, category, and reporting cores stay stable.
6. **Agent-editable.** The complete user-editable configuration is plain YAML with stable keys. An agent can read and change it directly; there is no hidden settings store.
7. **Small.** One CLI, a library, a handful of adapters, fixture-based tests. No service, database, or daemon.

## System context

```text
                 public sources                          local inputs
  +--------------------------------------+      +---------------------------+
  | models.dev                           |      | config.yaml               |
  | OpenRouter models API                |      | .env (secrets, optional)  |
  | OpenCode Go models API               |      | OpenCode usage DB         |
  | Artificial Analysis free API         |      | (optional, read-only)     |
  | manual config entries                |      +---------------------------+
  +------------------+-------------------+                  |
                     |                                      |
                     v                                      v
              +--------------------------------------------------+
              |                    cleverfit                     |
              |                                                  |
              |  fetch -> snapshot -> normalize -> price -> category |
              |                                      -> report   |
              +------------------------+-------------------------+
                                       |
                                       v
        report.md (with diff)   recommendations.json   diff.md (optional)
```

## Components

| Component | Responsibility | Owns |
|---|---|---|
| `sources/` | Fetch and normalize each external source | HTTP, source schemas, source-specific quirks |
| `catalog/` | Build the normalized catalog and resolve identities | Canonical ids, aliases, unresolved matches |
| `pricing/` | Apply funding sources, fees, allowances, and workload profiles | Effective prices, allowance consumption, provenance |
| `categories/` | Score models, derive the frontier, apply category rules | Eligibility, selection, tie-breaks, calibration |
| `report/` | Render Markdown, JSON, and the diff | Output schema, coverage, attribution |
| `config/` | Resolve configuration and secrets | Precedence, validation, XDG paths |
| `cli/` | Command surface and exit codes | Flags, help, diagnostics |

The dependency direction is one way: `cli -> config -> sources -> catalog -> pricing -> categories -> report`. Lower layers never import higher layers.

## Data flow

1. **Refresh.** Each enabled source is fetched with a timeout and bounded retries. The raw payload, URL, fetch time, and content hash are written to an immutable snapshot. A failed source keeps its last successful snapshot and is marked stale. If the content is byte-identical to the previous successful fetch, the successful fetch is recorded against the existing snapshot and no duplicate is written.
2. **Normalize.** Source adapters map their payloads to the shared model, offer, price, and score shapes. Identity resolution merges only exact canonical ids or configured aliases. Everything else is reported as unresolved.
3. **Price.** For each offer, the pricing engine computes effective prices for every applicable funding source under the selected workload profile. Subscription offers also get an allowance-consumption estimate.
4. **Rank.** The category engine filters by eligibility and constraints, computes the frontier, applies the category rules, and returns a sorted list per category with the pick first.
5. **Report.** The report engine renders the human report with the diff section, the versioned JSON, and an optional standalone diff. Coverage and attribution are mandatory sections.

## Invariants

- A snapshot is immutable. A refresh never edits an older snapshot.
- Every offer belongs to exactly one model and one funding source.
- Every price and score keeps its source id and fetch date.
- Only fundable offers are ranked. Reference-only offers stay in the catalog for context and coverage but never enter a category.
- A model without a score is never ranked in a category that requires a score; a category without a score criterion lists it after scored models.
- Cache prices are never treated as zero by default.
- Cache-read fallback defaults to 10% of the input price; cache-write fallback defaults to the input price.
- Funding priority never overrides a capability or eligibility failure.
- Funding-class selection within a category is lexicographic: free, then subscription, then pay-as-you-go. A subscription-included offer is favored over paying again through PAYG for the same model.
- Category definitions are configuration; the engine has no hardcoded category names or criteria.
- Each category result names the offer provider and source-native offer id, so a free Console variant is not confused with a paid Go model.
- models.dev rows marked `deprecated` are skipped; the provider no longer serves them.
- Every user-editable setting is represented in the YAML configuration file.
- Relative category ceilings use the frontier's published list-price blend, not its subscription-effective blend.
- Subscription allowance consumption is exclusive-use; alternative recommendations are never summed into one portfolio figure.
- A recommendation never causes a network call or a configuration write.
- Outputs never contain prompts, responses, messages, tool output, or secret values.
- The same snapshots and config produce the same output, apart from timestamps and paths.

## Failure model

| Failure | Behavior |
|---|---|
| One source times out or returns malformed data | Keep the last snapshot, mark the source stale, continue, report the failure |
| No source is readable | Exit nonzero; no recommendations are fabricated |
| Missing benchmark scores | Keep the model in coverage; exclude it from ranked categories |
| Missing cache price | Use an explicit configurable fallback and flag the cost as uncertain |
| Invalid configuration | Exit nonzero with the file and problem named |
| Missing API key | Continue with unscored categories and name the missing variable |
| Rate limit | Back off, use cached data, report the limit; never bypass it |

## Security and privacy

- Secrets are read from environment variables named in config. An optional `$XDG_CONFIG_HOME/cleverfit/.env` is a local convenience and is never read from the repository.
- URLs, headers, and error messages are redacted before logging.
- Snapshots and reports contain public catalog data only; the optional usage import aggregates token counts and copies no content.
- The tool has no telemetry. It contacts only configured source URLs.
- Reports and README carry the attribution required by Artificial Analysis and the license notice for models.dev.

## Extension points

- **Source adapter:** implement the adapter contract in `docs/architecture/interfaces.md`, add a `sources` entry, and map the payload to normalized records. No pricing or category code changes.
- **Funding source:** add a `funding.sources` entry with a type and priority. Subscription allowances can come from an adapter field or a manual table.
- **Benchmark input:** add a `benchmarks` entry or a local file with model ids, scores, dimension, and date. The category engine consumes it without changes.
- **Workload profile:** add a `[workloads.<id>]` block or import local usage.

## Testing

- Unit tests for pricing, allowances, fees, blending, context tiers, time multipliers, identity resolution, category eligibility, and tie-breaks.
- Fixture tests for every source adapter using small checked-in JSON files.
- A golden report test over a fixed catalog.
- CLI integration tests with `refresh --offline` and `report` against fixtures.
- Privacy checks that reports, profiles, and JSON contain no prompts, messages, or keys.
- Optional live contract tests behind `CLEVERFIT_LIVE=1`; never required in CI.
- CI runs typecheck, lint, unit tests, integration tests, and a production build with no network.

The live verification on 2026-12-08 (UTC 2026-12-09) exercised all four Artificial Analysis pages (782 models, 171 non-null headline scores). The free tier returned null coding and agentic indices for every model; the report records that as missing coverage. The same run calibrated the default almost-frontier thresholds against the documented examples.

## Known v0.1 follow-ups

- **R7 huge finite price bound:** add an upper sanity bound for finite prices; `1e308` currently overflows arithmetic and renders as `n/a`.
- **R8 dropped category placements:** the diff reports new placements and real rank moves, but does not yet report a model that leaves one category while remaining in another.

## Reading guide

- `data-model.md` — the normalized catalog, provenance, and identity resolution.
- `pricing-model.md` — funding math, cache, allowances, and worked examples.
- `category-model.md` — benchmark scores, frontier, category rules, and calibration.
- `interfaces.md` — adapter contract, configuration, CLI, outputs, and exit codes.
- `decisions/` — short records for the choices that constrain the design.
