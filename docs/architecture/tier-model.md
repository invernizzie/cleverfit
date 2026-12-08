# Tier model

The tier engine answers the product question: for each capability tier, which model should a person use right now? It is benchmark-driven and advisory.

## Score source

The default capability score is the Artificial Analysis headline Intelligence Index. The free API exposes the headline index, median speed, and several category indices (finance and accounting, strategy and operations, legal, healthcare, engineering, economics) where available. The coding and agentic indices are null on the free tier as of 2026-12-08. The API paginates 200 models per page across four pages; the adapter fetches all of them.

The engine therefore supports two score layers:

1. **Headline** — the default, available for tracked models.
2. **Category or custom** — optional inputs from a configured file or adapter. A user can add coding, agentic, or organization-specific scores with source and date.

Every score carries `source`, `scoreName`, `category`, and `fetchedAt`. A model with no score is unknown and is not ranked.

## Frontier

The frontier is the highest-scoring model with at least one fundable offer. It anchors the almost-frontier rule.

- Default scope: fundable models only.
- Configurable scope: the full catalog, when the user wants an external reference point.
- The report prints the frontier model, score, scope, and the price basis used for relative ceilings.
- If the frontier changes between runs, the diff names it.

The frontier is a capability reference, not a recommendation. The recommended model usually sits below it on price.

### Price anchor for relative ceilings

Relative ceilings are computed from the frontier's **pay-as-you-go list-price blend**, not its subscription-effective blend. A $100 monthly allowance can make the effective frontier price a fraction of list; applying a 10% ceiling to that fraction would produce a target no paid model can meet. The list-price basis keeps the tier meaningful.

- Default: `frontier_price_basis = "payg_list"`.
- Fallback: if the frontier has no pay-as-you-go offer, use its list price from the source and say so.
- The report always shows both the list-price basis and the frontier's subscription-effective price when one exists.

## Tiers

Tiers are a configuration list, not a fixed enum. The default configuration ships `free`, `workhorse`, and `almost-frontier`; the engine evaluates exactly the tiers defined. Each tier defines its id, name, funding classes, capability criteria, economics criteria, and selection strategy. The three subsections below describe the default set; rename, retune, add, or remove them in configuration.

### Free (default)

Funding type `free`. The tier answers "what is the best free model available?"

- Eligibility: $0 effective price, required features, constraints.
- Selection: highest score; tie-break speed, context, then no-training-on-data.
- If the best free model is below the workhorse score floor, the report says so.

### Workhorse (default, good + fast + cheap)

The everyday tier.

- Eligibility: score at or above the workhorse floor, speed at or above `minSpeed`, required features and constraints.
- Cost ceiling: absolute blended USD per 1M tokens, or a fraction of the frontier's blended price.
- Selection: highest score under the ceiling; tie-break lower effective price, then higher speed.
- Defaults (calibrated after the first scored run):
  - `minSpeed`: 40 output tokens/second.
  - `minScore`: median score of scored **fundable paid** offers. Reference-only and free offers do not set the paid floor.
  - `costCeiling`: the lower of $0.50 per 1M blended or 10% of the frontier's pay-as-you-go list-price blend.

### Almost-frontier (default)

Near-frontier capability at a fraction of the frontier's cost.

- Eligibility: score at or above `frontierScore - delta` (default 5 points or 90% of the frontier, whichever is tighter), speed floor, features and constraints.
- Cost ceiling: `frontierBlendedPrice * ratio` (default 0.10).
- Selection: highest score under the ceiling; tie-break lower effective price.
- If no model qualifies, report the closest candidates and the failing dimension (score, price, or speed).

All thresholds are configuration. Defaults are documented, visible in the report, and calibrated against example models.

## Eligibility and constraints

A candidate must satisfy:

- **Score:** present and at or above the tier floor.
- **Speed:** at or above the tier floor when a speed is known. An unknown speed is treated as unknown, not as passing.
- **Context:** at least the tier's minimum context when configured.
- **Features:** tools, reasoning, structured output, modalities as required.
- **Constraints:** training on request data, ZDR, region, rate limits, as configured.

Excluded candidates are listed in coverage with the failing reason. They are not silently dropped.

## Funding-class selection

Within a tier, funding classes are tried in the configured order, defaulting to free, subscription, pay-as-you-go. The first class with an eligible candidate supplies the pick. The other classes contribute alternatives.

This is intentionally lexicographic, not a weighted score. The captain's preference is free first, then included subscription quota, then pay-as-you-go. A free model that clears the tier's capability floor wins even if a subscription model scores higher; the subscription model remains visible as an alternative. If the free candidate does not clear the tier's floor, the next class is considered.

The Free tier contains only free offers; the Workhorse and Almost-frontier tiers default to all three classes in that order and can be configured differently.

## Selection algorithm

For each tier:

1. Filter models and offers by eligibility, constraints, and the tier's price ceiling.
2. Partition the eligible candidates by funding class.
3. Iterate the configured funding order; the first non-empty class is selected.
4. Apply the tier's selection strategy within that class.
5. Return the pick plus up to three alternatives, including the best candidate from each other class.
6. Render evidence: score, speed, effective price, funding source, allowance consumption, constraints, source dates.

Tie-breaking is explicit and stable:

- Score descending.
- Effective blended price ascending.
- Speed descending.
- Model id ascending.

## Calibration

The report includes a calibration table:

| Example | Expected tier | Current placement | Score | Effective price |
|---|---|---|---|---|
| DeepSeek V4.1 Flash | workhorse | workhorse | ... | ... |
| GLM 5.3 Flash | workhorse | workhorse | ... | ... |
| Kimi K3.1 Pro | almost-frontier | almost-frontier | ... | ... |
| Best free model | free | free | ... | ... |

Examples are configuration, not hardcoded model names. The table shows whether the active thresholds reproduce the intended shape. A threshold change appears in the diff.

## Determinism

Given the same catalog and config, the algorithm produces the same picks and ordering. Sort comparators are total and stable. The report includes the schema version and threshold values so a result can be reproduced later.

## Limitations

- **Benchmark validity.** A public index is a proxy for a person's tasks. The tool cannot measure fitness for a specific workflow. Category scores and local evaluation are the escape hatch.
- **Free-tier coverage.** The AA free tier lacks category detail. The design supports adding a paid tier or a local benchmark file later without changing the tier engine.
- **Score drift.** Benchmark providers update models and methodology. Scores carry dates; the diff shows changes.
- **Price drift.** Prices and allowances change. Snapshots and source dates make the change visible.
- **Lexicographic funding preference can leave capability on the table.** A free model at the floor can beat a much stronger paid model. This is the stated product preference; the alternatives section makes the tradeoff visible for a manual override.
- **Relative ceilings depend on the price basis.** A subscription-effective frontier price would make relative ceilings unrealistic; the engine defaults to the list-price basis and names it.
- **Gaming and marketing.** A high score is not a guarantee. The tool reports evidence, not a verdict.
- **Unknown speed.** A model with no speed is not assumed fast. It must clear the tier another way or be reported as unknown.

## Non-goal: routing

The engine does not choose a model per request, call a provider, or change an agent's configuration. It produces an advisory report. The human remains the router.

A future decision or zero-shot classifier could read an initial prompt or session transcript and suggest a tier. That would be a separate feature with its own privacy, accuracy, and authority review; it is not v1. V1 never routes.
