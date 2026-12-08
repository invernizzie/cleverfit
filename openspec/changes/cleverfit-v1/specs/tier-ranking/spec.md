## Purpose

Assign benchmark-driven capability tiers and recommend models with evidence. The system advises; it never routes requests or assigns models to tasks.

## ADDED Requirements

### Requirement: Benchmark scores

The system SHALL use the Artificial Analysis headline Intelligence Index as the default capability score. It SHALL accept optional benchmark inputs from configuration or files. Every score SHALL carry its source, category, and date. A missing score SHALL be unknown, not zero.

#### Scenario: Unscored model

- **WHEN** a model has no benchmark score from any configured source
- **THEN** it appears in coverage and is not ranked

### Requirement: Frontier anchor

The system SHALL define the frontier by default as the highest-scoring model with at least one fundable offer. Configuration MAY widen the scope to the full catalog. The report SHALL print the frontier model, its score, the scope used, and the price basis used for relative ceilings.

#### Scenario: Default frontier scope

- **WHEN** the highest-scoring model in the full catalog has no fundable offer
- **THEN** the frontier is the highest-scoring model that does have a fundable offer, and the report names that scope

### Requirement: Relative price anchor

Relative tier ceilings SHALL be computed from the frontier model's blended pay-as-you-go list price by default, not from its subscription-effective price. Configuration MAY select another documented basis. The report SHALL name the basis used.

#### Scenario: Subscription frontier

- **WHEN** the frontier model is available on a subscription with a large allowance
- **THEN** its relative ceiling uses the list-price basis, and the report shows both the list price and the subscription-effective price

### Requirement: Configurable tier list

The system SHALL evaluate a configurable list of tiers. Each tier SHALL define its id, name, funding classes, capability criteria (minimum score, minimum speed, context, feature flags, and constraints), economics criteria (an absolute or relative price limit), and selection strategy. The engine SHALL NOT hardcode the default tier set, names, or criteria.

#### Scenario: Rename and retune a tier

- **WHEN** a user renames `workhorse` to `daily-driver` and changes its score floor and price ceiling
- **THEN** the report uses the new name and criteria, and no built-in tier named `workhorse` remains

#### Scenario: Add or remove a tier

- **WHEN** a user adds a fourth tier to the configuration or removes one of the defaults
- **THEN** the engine evaluates exactly the configured tiers and the report shows them

### Requirement: Default tiers

The default configuration SHALL ship the free, workhorse, and almost-frontier tiers. The default workhorse score floor SHALL be derived from scored fundable paid offers, not from reference-only or free offers. Defaults SHALL be documented and calibrated against the configured example models.

#### Scenario: Default set

- **WHEN** no tier configuration is supplied
- **THEN** the report uses the default free, workhorse, and almost-frontier tiers

#### Scenario: No qualifying model

- **WHEN** no offer meets a tier's criteria
- **THEN** the tier reports no qualifying model and shows the closest candidates with the failing dimension named

### Requirement: Funding-class selection

Within a tier, the system SHALL iterate the tier's configured funding classes in priority order and SHALL select the first class that has an eligible candidate. Within that class, the tier's selection strategy SHALL choose the pick. A lower-priority class SHALL NOT displace an eligible higher-priority candidate because of a higher score. The report SHALL show the best alternative from each other class.

#### Scenario: Free candidate at the floor

- **WHEN** an eligible free model meets the workhorse floor and a subscription model scores fifteen points higher
- **THEN** the free model is selected and the subscription model appears as an alternative

#### Scenario: No free candidate

- **WHEN** no free offer meets the tier's eligibility
- **THEN** the subscription class is considered next, then pay-as-you-go

### Requirement: Selection and evidence

Each tier SHALL return one recommended pick and up to three alternatives. Every recommendation SHALL show score, speed, effective price, funding source, allowance impact, and any constraints. Tie-breaking SHALL be deterministic and documented.

#### Scenario: Tie-break

- **WHEN** two offers have equal score
- **THEN** the lower effective price wins; if prices are equal, the higher speed wins

### Requirement: Calibration

The report SHALL show the active thresholds and a calibration table comparing the recommendations with the configured example models. A threshold change SHALL be visible in the diff.

#### Scenario: Threshold change

- **WHEN** the workhorse price ceiling changes between runs
- **THEN** the diff names the threshold and any resulting tier move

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
