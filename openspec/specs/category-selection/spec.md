# category-selection Specification

## Purpose
Assign benchmark-driven capability categories and recommend models with evidence. The system advises; it never routes requests or assigns models to tasks.

## Requirements

### Requirement: Benchmark scores

The system SHALL use the Artificial Analysis headline Intelligence Index as the default capability score. It SHALL accept optional benchmark inputs from configuration or files. Every score SHALL carry its source, dimension, and date. A missing score SHALL be unknown, not zero. A category MAY omit the score criterion; when it does, models with no score remain eligible and sort after scored models.

#### Scenario: Unscored model

- **WHEN** a model has no benchmark score from any configured source
- **THEN** it appears in coverage; it is excluded from categories that require a score and included after scored models in categories that do not

### Requirement: Frontier anchor

The system SHALL define the frontier benchmark by default as the pinned model configured by `catalog.frontier_model` (built-in default `google/gemini-4-neon`). Configuration MAY pin another model id, or set `frontier_model` to `null` to define the frontier automatically as the highest-scoring model with at least one fundable offer. Configuration MAY widen the scope to the full catalog. A pinned model SHALL respect the configured scope; if it is absent, unscored, or outside the configured scope, the system SHALL determine no frontier and SHALL note the pinned model id. The report SHALL print the frontier model, whether the benchmark is pinned or automatic, its score, the scope used, and the price basis used for relative ceilings.

#### Scenario: Automatic frontier scope

- **WHEN** `frontier_model` is `null` and the highest-scoring model in the full catalog has no fundable offer and the scope is fundable
- **THEN** the frontier is the highest-scoring model that does have a fundable offer, and the report names that scope

#### Scenario: Pinned frontier unavailable

- **WHEN** the pinned model is missing from the catalog, has no score, or is not fundable under the fundable scope
- **THEN** no frontier is determined, frontier-derived thresholds are unavailable, and the report note names the pinned model id

### Requirement: Relative price anchor

Relative category ceilings SHALL be computed from the frontier model's blended published list price by default, regardless of which funding path the user would use. Configuration MAY select the subscription-effective price or another documented basis. A subscription-included offer SHALL still be favored in the funding-class selection of a category that ranks by funding; the ceiling is a capability-cost reference, not a funding decision. The report SHALL name the basis used.

#### Scenario: Subscription frontier

- **WHEN** the frontier model is available on a subscription with a large allowance
- **THEN** its relative ceiling uses the published list-price basis, the report shows both the list price and the subscription-effective price, and, in a category that ranks by funding, a subscription-included offer remains favored over paying again through PAYG

### Requirement: Configurable category list

The system SHALL evaluate a configurable list of categories. Each category SHALL define its id, name, intended use, funding classes, capability criteria (minimum score, minimum speed, context, feature flags, and constraints), economics criteria (an absolute or relative price limit), and selection strategy. Every numeric criterion in those rules SHALL be configurable per category, including score floor, speed floor, context minimum, score delta, price ceiling, ratio, and result limit. Categories SHALL be independent; the configured list order SHALL be presentation order, not a ranking. The engine SHALL NOT hardcode the default category set, names, or criteria.

#### Scenario: Rename and retune a category

- **WHEN** a user renames `workhorse` to `daily-driver` and changes its score floor and price ceiling
- **THEN** the report uses the new name and criteria, and no built-in category named `workhorse` remains

#### Scenario: Add or remove a category

- **WHEN** a user adds a fourth category to the configuration or removes one of the defaults
- **THEN** the engine evaluates exactly the configured categories and the report shows them

#### Scenario: Different numbers per category

- **WHEN** two categories define different score floors, speed floors, ceilings, and result limits
- **THEN** each category uses its own numbers, and no numeric criterion is shared as a hidden global

#### Scenario: Independent categories

- **WHEN** one model qualifies for two categories
- **THEN** each category can recommend it, and neither category is treated as a prerequisite for the other

### Requirement: Default categories

The default configuration SHALL ship the free, workhorse, and almost-frontier categories, each with a documented intended use. The default workhorse score floor SHALL be derived from scored fundable paid offers, not from reference-only or free offers. Defaults SHALL be documented and calibrated against the configured example models.

#### Scenario: Default set

- **WHEN** no category configuration is supplied
- **THEN** the report uses the default free, workhorse, and almost-frontier categories

#### Scenario: No qualifying model

- **WHEN** no offer meets a category's criteria
- **THEN** the category reports no qualifying model and shows the closest candidates with the failing dimension named

### Requirement: Funding-class selection

Each category MAY set `rank_by_funding` (default `true`). Unless a category sets it to `false`, the system SHALL pool eligible candidates from every funding class allowed by the category into one ranked list, with one representative offer per model chosen by funding order, then effective blended price, then offer id. The pooled list SHALL be ordered by funding order (free, then subscription, then pay-as-you-go as configured), then effective blended price, then the category's selection strategy, then model id and offer id. When a category sets `rank_by_funding: false`, the category's `funding` list SHALL be an eligibility allow-list only — funding class SHALL NOT be a ranking key: the representative offer SHALL be the lowest effective price (then offer id), the pooled list SHALL be ordered by the selection strategy (for `best_score`/`best_score_under_ceiling`: score descending, then effective blended price, then speed descending; unscored candidates SHALL sort after scored ones), then model id, reasoning variant, and offer id. In every category, batch offers SHALL NOT be selected as representative offers for ranked or near-miss entries; a (model, reasoning variant) whose offers in the category are all batch SHALL have no ranked or near-miss entry. There SHALL be no selected funding class in any output. In a funding-ranked category, a lower-priority class SHALL NOT displace an eligible higher-priority candidate because of a higher score or a lower allocated price. Models failing exactly one criterion SHALL be reported as near misses with the failing dimension, excluding models already ranked, closeness-ranked by relative shortfall on the failing dimension ascending (score `(floor − score) / floor`; price `(price − ceiling) / ceiling`; speed `(floor − speed) / floor`; context `(minimum − actual) / minimum`), capped at five; misses with a missing value, an unavailable price, or a binary (feature/constraint) failure SHALL follow all numeric misses, with score descending, then price, then speed, then model id and reasoning variant, as tie-breaks.

#### Scenario: Subscription over PAYG for the same model

- **WHEN** the same model is available through a configured subscription and through pay-as-you-go
- **THEN** the subscription offer is the model's representative ranked offer, because the subscription is already paid and PAYG would add a charge, even when its allocated effective price is higher

#### Scenario: Free candidate at the floor

- **WHEN** an eligible free model meets the workhorse floor and a subscription model scores fifteen points higher
- **THEN** the free model ranks first and the subscription model appears below it in the same pooled list

#### Scenario: No free candidate

- **WHEN** no free offer meets the category's eligibility
- **THEN** subscription entries rank ahead of payg entries in the pooled list

#### Scenario: Funding ranking opted out

- **WHEN** a category sets `rank_by_funding: false`, a free model scores 40 at $0, and a payg model scores 90 at a higher price
- **THEN** the payg model ranks first and a model's representative offer is its lowest effective price regardless of funding class

#### Scenario: Closest near miss first

- **WHEN** one model scores 37 against a floor of 40, another scores 65 but exceeds the price ceiling by several hundred percent, and a third fails only a required feature
- **THEN** the 37-point model leads the near misses (7.5% short), the large price failure follows numeric misses by its relative overage, and the binary feature failure sorts after all numeric misses

#### Scenario: Batch offers are never representatives

- **WHEN** a model's cheapest offer is a batch offer and a standard offer also exists, or when its only offers in a category are batch
- **THEN** the standard offer is the representative in the first case, and the model has no ranked or near-miss entry in the second

### Requirement: Sorted category results

Each category SHALL return a sorted list of qualifying models, up to a configurable limit, with the recommended pick first. Every entry SHALL show score, speed, effective price, funding source, allowance impact, and any constraints. Tie-breaking SHALL be deterministic and documented (in a funding-ranked category: funding order, effective price, selection strategy, then model and offer id; in a category with `rank_by_funding: false`: selection strategy, then model, reasoning variant, and offer id).

#### Scenario: More than one qualifying model

- **WHEN** several offers meet a category's criteria
- **THEN** the report shows the sorted list, with the recommended pick first and the remaining qualifying models in deterministic order

#### Scenario: Tie-break

- **WHEN** two offers have equal score
- **THEN** the lower effective price wins; if prices are equal, the higher speed wins

### Requirement: Calibration

The report SHALL show the active thresholds and a calibration table comparing the recommendations with the configured example models. A threshold change SHALL be visible in the diff.

#### Scenario: Threshold change

- **WHEN** the workhorse price ceiling changes between runs
- **THEN** the diff names the threshold and any resulting category move

### Requirement: Constraints

The system SHALL exclude offers that violate configured constraints such as training on request data, missing zero-data-retention, unsupported region, or rate limits, and SHALL report each exclusion with its reason.

#### Scenario: Training-data exclusion

- **WHEN** `exclude_training` is enabled and a free model trains on request data
- **THEN** the model is excluded and listed with the reason

### Requirement: Determinism

Given the same snapshots and configuration, the system SHALL produce identical recommendations and ordering.

#### Scenario: Repeatable run

- **WHEN** `report` runs twice against the same snapshots and configuration
- **THEN** both outputs are identical apart from run timestamps

### Requirement: No routing

The system SHALL NOT automatically switch, route, or assign models to tasks. Recommendations are advisory outputs only.

#### Scenario: No runtime side effects

- **WHEN** a report is generated
- **THEN** no model provider is called and no agent configuration is changed
