# Category model

The category engine answers the product question: for each capability category, which model should a person use right now? It is benchmark-driven and advisory.

## Score source

The default capability score is the Artificial Analysis headline Intelligence Index. The free API exposes the headline index, Performance v3 mean speed (`performance_v3.mean_output_tokens_per_second`), and several specialist indices (finance and accounting, strategy and operations, legal, healthcare, engineering, economics) where available. The API paginates 200 models per page across four pages. On 2026-12-08 (UTC 2026-12-09) the live run saw four pages and 782 models; 171 carried a non-null headline score, and the coding and agentic indices were null for every model. The adapter fetches all pages and records missing scores as unknown.

The engine therefore supports two score layers:

1. **Headline** — the default, available for tracked models.
2. **Category or custom** — optional inputs from a configured file or adapter. A user can add coding, agentic, or organization-specific scores with source and date.

Every score carries `source`, `scoreName`, `dimension`, and `fetchedAt`. A model with no score is unknown and is not ranked.

## Frontier

The frontier benchmark is pinned by default to Gemini 4 Neon (`google/gemini-4-neon`, configured as `catalog.frontier_model`). It anchors the almost-frontier rule. Setting `frontier_model` to another model id pins that model instead; setting it to `null` restores automatic anchoring, where the frontier is the highest-scoring model in scope.

- Default scope: fundable models only.
- Configurable scope: the full catalog, when the user wants an external reference point.
- A pinned model must respect the scope: if it is absent from the catalog, has no score under the configured `score_name`, or is not fundable under the fundable scope, no frontier is determined and the report carries a note naming the pinned model. Frontier-derived floors and relative ceilings are then unavailable.
- The report prints the frontier model, whether the benchmark is pinned or automatic, score, scope, and the price basis used for relative ceilings.
- If the frontier changes between runs, the diff names it.

The frontier is a capability reference, not a recommendation. The recommended model usually sits below it on price.

### Price anchor for relative ceilings

Relative ceilings are computed from the frontier's **published list-price blend**, regardless of which funding path the user would use. A subscription-included offer is still favored in the funding-class selection; the ceiling is a capability-cost reference, not a funding decision. A $100 monthly allowance can make the effective frontier price a fraction of list; applying a 10% ceiling to that fraction would produce a target no paid model can meet. The published list-price basis keeps the category meaningful.

- Default: `frontier_model = "google/gemini-4-neon"` (pinned), `frontier_price_basis = "list"`.
- The anchor offer must be fundable. The engine prefers an unvariant standard interactive offer. If no unvariant offer exists, it falls back to a non-batch/non-free variant; if only a variant is available, the report names the fallback variant and the threshold note carries the same caveat.
- Fallback: if the frontier has no published list price, use its subscription-effective price and say so.
- The report always shows both the list-price basis and the frontier's subscription-effective price when one exists. It prints the anchor offer id and variant, and each relative threshold note names the basis offer.

## Categories

Categories are a configuration list, not a fixed enum. They are independent; the configured list order is presentation order, not a ranking. Each category defines its id, name, intended use, funding classes, capability criteria, economics criteria, and selection strategy. Every numeric criterion is per-category configuration. The blended price is computed from the configured workload shares; cleverfit never assumes a provider publishes a blended price. The default configuration ships `free`, `workhorse`, and `almost-frontier`; the engine evaluates exactly the categories defined. The three subsections below describe the default set; rename, retune, add, or remove them in configuration.

### Free (default)

Funding type `free`. The category answers "what is the best free model available?" In the shipped configuration it covers the OpenCode Console provider (`opencode`) and OpenRouter, not `opencode-go`; Go included models are `subscription:go` offers.

- Default intended use: the best no-cost option for low-stakes or budget-sensitive work.
- Score: no score criterion by default; unscored free models are eligible and sort after scored models.
- Eligibility: $0 effective price, required features, constraints.
- Selection: highest score; tie-break speed, context, then no-training-on-data.
- If the best free model is below the workhorse score floor, the report says so.

### Workhorse (default, good + fast + cheap)

The everyday category.

- Default intended use: everyday work where good capability, speed, and low cost matter more than the last few benchmark points.
- Eligibility: score at or above the workhorse floor, speed at or above `minSpeed`, required features and constraints.
- Cost ceiling: absolute blended USD per 1M tokens, or a fraction of the frontier's blended price.
- Selection strategy: `best_score_under_ceiling`, applied after funding order and effective price in the pooled ranking.
- Defaults (calibrated after the first scored run):
  - `minSpeed`: 40 output tokens/second.
  - `minScore`: median score of scored **fundable paid** offers. Reference-only and free offers do not set the paid floor.
  - `costCeiling`: the lower of $0.50 per 1M blended or 10% of the frontier's published list-price blend.

### Almost-frontier (default)

Near-frontier capability at a fraction of the frontier's cost.

- Default intended use: near-frontier capability for demanding work at a fraction of the frontier's cost.
- Eligibility: score at or above `max(frontierScore - 25, frontierScore * 0.59)`, speed floor 30, features and constraints.
- Cost ceiling: `frontierListBlendedPrice * 0.12`.
- Selection strategy: `best_score_under_ceiling`, applied after funding order and effective price in the pooled ranking.
- The defaults (`score_delta` 25, `score_fraction` 0.59, speed floor 30, cost ratio 0.12) were chosen by a grid search over the 2026-12-14 catalog under the pinned Gemini 4 Neon benchmark and the pooled funding ranking: among floor/speed/ratio combinations in the searched grid (floor at candidate scores from 35 to 44, speed 30 down to 0, ratio 0.12 to 0.25) yielding at least 3 ranked qualifiers, the winner minimises summed relative relaxations from the previous defaults (floor 44, speed 30, ratio 0.12). The winning floor is 37 (`62 - 25`; `62 * 0.59 = 36.58`). In that catalog Neon scored 62.00 and its standard interactive fundable offer had a published list blend of $0.7313 per 1M tokens, producing a score floor of 37.00 and a ceiling of $0.0878 per 1M; the pooled ranked list is Muse Ember 1.1 (free, 41.00, $0), Muse Spark 1.3 (subscription, 37.00, $0.0028), and Step-5 (subscription, 40.00, $0.0418). The nearest infeasible floor was 40.00, which yields only two ranked models (Muse Ember 1.1 and Step-5). The engine prefers an unvariant fundable offer; a reference-only offer never anchors a fundable frontier, and any variant fallback is disclosed with the offer and threshold note.
- If no model qualifies, report the closest candidates and the failing dimension (score, price, or speed).

All thresholds are configuration. Defaults are documented and visible in the report.

## Eligibility and constraints

A candidate must satisfy:

- **Score:** when the category sets a score floor, present and at or above it. A category may omit the score criterion; unscored models remain eligible and sort after scored models.
- **Speed:** a known speed below the category floor fails. An unmeasured (unknown) speed does not fail the floor; the candidate must still clear the other criteria, and its evidence line says the speed is unmeasured and the floor was not applied to it.
- **Context:** at least the category's minimum context when configured.
- **Features:** tools, reasoning, structured output, modalities as required.
- **Constraints:** training on request data, ZDR, region, and a configurable minimum rate limit (`min_rate_limit_rpm`), as configured.

Excluded candidates are listed in coverage with the failing reason. They are not silently dropped.

## Funding order and pooling

Within a category, eligible candidates from every funding class allowed by the category are pooled into a single ranked list (one entry per model). There is no selected funding class.

Ranking is primarily by the configured funding order, defaulting to free, subscription, pay-as-you-go, then by effective blended price, then by the category's selection strategy, then by model and offer id. This is intentionally lexicographic, not a weighted score. The captain's preference is free first (spends nothing), then included subscription quota (already paid), then pay-as-you-go (new expense). A free model that clears the category's floor therefore ranks ahead of a higher-scoring subscription or payg model, but those models remain in the same pooled list below it rather than being hidden behind a class gate.

The representative offer for a model is chosen by funding order first, then effective blended price (unavailable last), then offer id. So the same model available through a subscription and through PAYG is represented by the subscription offer because the plan is already paid, even when the PAYG allocated price would be cheaper.

Models that fail exactly one criterion are listed separately as near misses (one criterion short), with the failing dimension and detail, deduplicated per model and capped at five. Models already ranked are not repeated as near misses. Exclusions elsewhere still record the first failed criterion.

The Free category contains only free offers; the Workhorse and Almost-frontier categories default to all three classes in that order and can be configured differently.

## Selection algorithm

For each category:

1. Filter models and offers by eligibility, constraints, and the category's price ceiling, recording every failed criterion per candidate.
2. Pool eligible candidates across all allowed funding classes and choose one representative offer per model (funding order, then effective price, then offer id).
3. Sort the pooled list by funding order, then effective blended price (unavailable last), then the category's selection strategy, then model id and offer id.
4. Return the sorted list, up to the configured limit, with the pick first and the other qualifying models in deterministic order.
5. List near misses: unranked models whose representative offer fails exactly one criterion, sorted by funding order, effective price, score descending, speed descending, then model id, capped at five.
6. Render evidence: score, speed, effective price, funding source, allowance consumption, constraints, source dates.

Tie-breaking is explicit and stable:

- Funding order ascending (as configured).
- Effective blended price ascending (unavailable last).
- The category's selection strategy (score, price, and speed comparisons).
- Model id, then offer id, ascending.

## Calibration

The report includes a calibration table:

| Example | Expected category | Current placement | Score | Effective price |
|---|---|---|---|---|
| DeepSeek V4.1 Flash | workhorse | workhorse (#2 on 2026-12-09 UTC) | 32.0 | $0.0000 (Console free variant) |
| Kimi K3.1 Pro | almost-frontier | almost-frontier (#1 on 2026-12-09 UTC) | 47.0 | $0.0990 (Go subscription) |
| Best free model | free | free (#1 on 2026-12-09 UTC) | 41.0 | $0.0000 (Console free variant) |

Examples are configuration, not hardcoded model names. The table shows whether the active thresholds reproduce the intended shape. A threshold change appears in the diff.

## Determinism

Given the same catalog and config, the algorithm produces the same picks and ordering. Sort comparators are total and stable. The report includes the schema version and threshold values so a result can be reproduced later.

## Limitations

- **Benchmark validity.** A public index is a proxy for a person's tasks. The tool cannot measure fitness for a specific workflow. Category scores and local evaluation are the escape hatch.
- **Free-tier coverage.** The AA free tier lacks specialist detail. The design supports adding a paid tier or a local benchmark file later without changing the category engine.
- **Score drift.** Benchmark providers update models and methodology. Scores carry dates; the diff shows changes.
- **Price drift.** Prices and allowances change. Snapshots and source dates make the change visible.
- **Funding order can leave capability on the table.** Because funding order ranks ahead of score and price across classes, a free model at the floor ranks ahead of a much stronger paid model, and the same model's already-paid subscription offer outranks its payg offer. This is the stated product preference; the pooled list keeps the tradeoff visible for a manual override.
- **Relative ceilings depend on the price basis.** A subscription-effective frontier price would make relative ceilings unrealistic; the engine defaults to the published list-price basis and names it.
- **Gaming and marketing.** A high score is not a guarantee. The tool reports evidence, not a verdict.
- **Unknown speed.** A model with no measured speed is not assumed fast: unknown speed stays the lowest sentinel in speed comparisons, so it sorts last under `fastest` and loses speed tie-breaks. But unmeasured speed does not fail the speed floor — the model can rank on capability and effective price if it clears the other criteria, and its evidence line says the speed is unmeasured and the floor was not applied to it.

## Non-goal: routing

The engine does not choose a model per request, call a provider, or change an agent's configuration. It produces an advisory report. The human remains the router.

A future decision or zero-shot classifier could read an initial prompt or session transcript and suggest a category. That would be a separate feature with its own privacy, accuracy, and authority review; it is not v1. V1 never routes.
