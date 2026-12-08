## Context

See `proposal.md` for motivation. This is a greenfield public repository. The durable architecture reference is `docs/architecture/`; this document records the implementation decisions specific to the first release and points to the deeper material instead of restating it.

Constraints that shape the implementation:

- Bun + TypeScript, minimal dependencies, CLI plus importable library.
- Public data sources only; Artificial Analysis requires a free key and attribution.
- No secrets or personal usage data in the repository, snapshots, reports, or logs.
- Offline, fixture-based tests; CI never depends on a live third-party API.
- Direct pull requests with CI; no npm publication in the first release without separate approval.

## Goals / Non-Goals

**Goals:**

- Deliver a working `cleverfit` CLI that refreshes the supported sources, builds a catalog, computes funding-aware prices, assigns benchmark-driven categories, and emits Markdown, JSON, and a diff.
- Keep the pricing and category engines pure functions over the catalog and config so they are easy to test and explain.
- Make a new source, funding source, workload profile, or benchmark input an additive change.
- Ship architecture and contribution documentation good enough for an outside contributor to add a source adapter.

**Non-Goals:**

- A gateway, proxy, router, or runtime integration.
- Automatic model selection for tasks.
- Classifier-based session-to-category routing; this is a future concern, not v1.
- A database, service, daemon, or web UI.
- Paid benchmark data or a paid API dependency for the core.
- npm publication or a stable 1.0 schema in this change.

## Decisions

### 1. Snapshot pipeline with a normalized catalog

Follow ADR 0001 and 0003. `refresh` fetches and snapshots; `normalize` builds `catalog.json`; `report` is pure over the catalog. This gives reproducibility, reliable diffs, and offline tests.

Alternative rejected: fetching inside `report` (no reliable diff, network-dependent tests).

### 2. Adapters at the source boundary, pure engines in the core

Each source implements `SourceAdapter` (`docs/architecture/interfaces.md`). The catalog normalizes identities; pricing and categories consume only the normalized shapes. Source quirks never leak into the core.

For a provider with a dedicated adapter, that adapter is authoritative for fundable offers. General catalogs such as models.dev supply metadata and identifiers only. An offer is fundable only when a configured funding source explicitly covers its provider; everything else is reference-only and never ranked. The frontier defaults to fundable models, so a 10,000-model catalog cannot flood the category population or anchor an unreachable price ceiling.

Alternative rejected: one parser with per-source branches, or letting sources drive the report.

### 3. Identity resolution is exact or alias-only

Follow ADR 0005. No fuzzy merge. Unresolved models go to coverage. A new model may need an alias before it can rank; that is an acceptable cost for correctness.

Alternative rejected: automatic fuzzy merge.

### 4. Funding math is a first-class engine, not a formatting rule

The pricing engine computes effective prices per funding source, including pay-as-you-go fees, subscription plan price divided by allowance, cache classes, context categories, and optional time multipliers. It returns provenance so the report can explain every number.

Subscription math separates the **allocated effective rate** from the fixed **plan outlay** and labels allowance consumption as **exclusive use** ("if this model were your only paid model"). Alternative recommendations are never summed into one portfolio figure. Allowances are read per selected plan; one plan's value is never derived from another by a uniform multiplier. Missing cache prices default to the input price with an explicit estimate flag and the direction of the error. The built-in workload profiles carry a documented example monthly volume, labeled as an example until `usage import` replaces it.

Alternative rejected: computing prices inside the report templates. It would be untestable and easy to diverge from the spec.

### 5. Category rules are declarative configuration

Follow ADR 0006. The engine evaluates a configured list of categories; it has no built-in category set, names, or model names. Each category defines its id, name, funding classes, capability criteria, economics criteria, and selection strategy. The default configuration ships free, workhorse, and almost-frontier, calibrated against example models after the first scored run.

Relative ceilings use the frontier model's **published list-price blend**, not its subscription-effective blend, because a large allowance would otherwise make the ceiling impossible to meet. Within a category, funding classes are tried in the configured order and the first eligible class supplies the ranked list; the other classes supply alternatives. A subscription-included offer is favored over paying again through PAYG. A free model at the capability floor can therefore beat a stronger subscription model, which is the stated preference and is made visible in the alternatives.

Alternative rejected: hardcoded model lists or a single composite score.

### 6. User data lives outside the repository

Follow ADR 0004. Config and secrets are XDG-local; the repo ships `config.example.yaml`. The complete user-editable configuration is plain YAML with stable keys; an agent can edit it directly, and there is no hidden settings store. Snapshots and reports live in the data directory. The optional OpenCode usage import is read-only and local.

Alternative rejected: committing a personal config or storing keys in config.

### 7. CLI and library share the same core

`src/cli/` is a thin command layer over `src/core/`. The library exports the refresh, report, and check functions so a future integration can reuse them without shelling out.

Alternative rejected: CLI-only code with logic in command handlers.

### 8. Output schema is versioned from day one

`catalog.json` and `recommendations.json` carry `schemaVersion`. Additive fields are allowed within a major version; removals and renames require a new major version. The report includes the schema version and active thresholds so a result can be reproduced.

Alternative rejected: an unversioned ad-hoc JSON shape.

### 9. Fixtures for every source, optional live checks

Each adapter ships small checked-in fixtures and normalization tests. A separate `CLEVERFIT_LIVE=1` suite exercises live endpoints and is never required in CI. This keeps CI deterministic while still catching source drift on demand.

Alternative rejected: network tests in CI.

### 10. Delivery is direct-PR with CI

The repository has no no-mistakes pipeline available in this home. The first release is delivered through a direct pull request with CI (typecheck, lint, tests, build). The captain may require the full pipeline later.

## Risks / Trade-offs

| Risk | Mitigation |
|---|---|
| Artificial Analysis free tier lacks specialist indices | Headline index is the default; dimension and custom benchmark inputs are pluggable; the report marks missing scores |
| Model identity drifts across sources | Exact/alias matching plus a coverage section; aliases are config, not code |
| Source schemas change without notice | Adapters isolate parsing; fixtures and optional live tests catch drift; stale snapshots keep the tool usable |
| Default category thresholds are wrong at first | Calibration table, visible thresholds, and a first-run calibration against the captain's examples |
| Subscription terms are not machine-readable everywhere | Manual config entries use the same normalized shapes; the report marks manual provenance |
| Cache prices are missing in some sources | Explicit fallback policy, never zero; cache reads default to 10% of input, cache writes to input; the report flags the estimate |
| Users treat recommendations as financial advice | The report states assumptions, source dates, and that costs are estimates |
| Lexicographic funding preference leaves capability on the table | The report shows the best alternative from each funding class; the user can override manually |
| Allocated subscription rate is mistaken for a bill | The report separates plan outlay from allocated rate and labels consumption exclusive-use |
| Scope creep toward a gateway | ADR 0002 and the non-goals; PRs adding routing machinery are out of scope |

## Migration Plan

Greenfield. No migration. The first release is `0.1.0`. Rollback is deleting the local data directory; the repository has no runtime side effects.

## Open Questions

- Which additional benchmark file format to support first (JSON versus CSV) — deferrable; JSON is enough for v1 and CSV can be added without changing the category engine.
- Whether to publish to npm at the first release — deferred to the captain.
- The exact default threshold values — calibrated after the first live scored run; the config schema and engine do not change.

## Future concerns

- **Classifier-assisted category selection.** A decision or zero-shot classifier could read an initial prompt or session transcript and suggest a category. This is not v1: v1 is advisory and never routes. A future version would need its own privacy, accuracy, and authority review, and would not change the core pricing or category engine.
