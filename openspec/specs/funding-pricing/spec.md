# funding-pricing Specification

## Purpose
Convert list prices and funding terms into effective per-token prices and monthly allowance consumption for free, subscription, and pay-as-you-go sources.

## Requirements

### Requirement: Funding sources and priority

Configuration SHALL define funding sources of type `free`, `subscription`, or `payg`, with a configurable priority order defaulting to free, subscription, pay-as-you-go. The system SHALL apply priority only after a candidate meets the category's capability and eligibility requirements.

#### Scenario: Free wins over a cheaper subscription

- **WHEN** a free offer and a subscription offer both meet a category's requirements
- **THEN** the free offer is preferred even if the subscription's effective per-token price is lower

#### Scenario: Ineligible free model

- **WHEN** a free offer fails the category's capability or feature requirements
- **THEN** it does not receive priority and the next eligible funding source is considered

### Requirement: Pay-as-you-go pricing

The effective pay-as-you-go price SHALL equal the list price multiplied by the configured fee factor, calculated as 1 plus the fee percentage divided by 100. A fee of zero SHALL leave the list price unchanged.

#### Scenario: Credit fee

- **WHEN** the list input price is $0.05 per 1M tokens and the configured fee is 5.5%
- **THEN** the effective input price is $0.05275 per 1M tokens

### Requirement: Subscription pricing

For a subscription with a per-model monthly allowance, the effective price SHALL equal the list price multiplied by the plan price divided by the monthly allowance. Allowance consumption SHALL be computed as the workload's monthly list-price usage divided by the monthly allowance and SHALL be labeled as exclusive use of that model. The report SHALL show the plan outlay separately from the allocated effective rate and SHALL NOT sum alternative recommendations as if they were used simultaneously.

#### Scenario: Effective subscription price

- **WHEN** DeepSeek V4.1 Flash lists at $0.15 per 1M input tokens on a $10 plan with a $100 monthly allowance
- **THEN** the effective input price is $0.015 per 1M tokens

#### Scenario: Exclusive-use consumption

- **WHEN** one month of a model's workload costs $24.79 at list prices and the model's allowance is $100
- **THEN** the report shows about 25% of the monthly allowance if that model were the only paid model, and separately shows the plan outlay

#### Scenario: Alternatives are not additive

- **WHEN** the workhorse and almost-frontier picks each consume part of the same Go allowance
- **THEN** the report does not sum them into one portfolio figure and states that the allowance is shared

#### Scenario: Missing allowance

- **WHEN** a subscription offer has no allowance value
- **THEN** its effective price is reported as unavailable, not as zero

### Requirement: Plan-specific allowances

Subscription allowances SHALL be read for the selected plan from the source or manual config. The system SHALL NOT derive one plan's allowance from another plan by a uniform multiplier.

#### Scenario: Non-uniform plans

- **WHEN** a model's included monthly usage differs between two plans by a non-uniform amount
- **THEN** the report uses the selected plan's value and does not assume a multiple

### Requirement: Cache-aware workload cost

The blended workload price SHALL include input, output, cache-read, and cache-write shares. Missing cache prices SHALL be reported as unknown and costed with an explicit, configurable fallback; they SHALL NOT be treated as zero. The default cache-read fallback SHALL be 10% of the input price, the most common observed cache-read/input ratio in the free Artificial Analysis data; the default cache-write fallback SHALL be the input price. The report SHALL state the direction of the estimate. Configuration MAY choose a different fraction, the input price, or exclusion.

#### Scenario: Cache-dominant workload

- **WHEN** a workload profile is 97% cache reads and a model has no cache-read price
- **THEN** the report flags the model's cost as estimated and shows the 10%-of-input fallback used

#### Scenario: Cache write missing

- **WHEN** a model publishes a cache-read price but no cache-write price
- **THEN** the cache-write share is costed with the configured fallback and the report flags the estimate

#### Scenario: Default cache-read fraction

- **WHEN** a model has no cache-read price and the default policy is active
- **THEN** the cache-read share is costed at 10% of the input price and the report flags the estimate

### Requirement: Workload profiles

The system SHALL provide built-in workload profiles and allow configuration overrides. Each built-in profile SHALL carry a documented example monthly token volume, labeled as an example until a local import replaces it. The system SHALL optionally import local OpenCode usage read-only to derive a profile and SHALL state the profile and assumptions in outputs.

#### Scenario: Local usage import

- **WHEN** the user runs `usage import --opencode`
- **THEN** the system writes a local profile containing aggregate token counts and copies no prompts or messages

#### Scenario: Example volume

- **WHEN** no local usage profile exists
- **THEN** the report uses the built-in example volume, labels it as an example, and tells the user how to import their own

### Requirement: Computed blended price

The system SHALL compute a blended USD-per-1M price from the configured workload shares and the offer's input, output, cache-read, and cache-write prices. It SHALL NOT require or assume a provider-published blended price. The report SHALL show the mix used and the resulting blend.

#### Scenario: Provider publishes separate prices

- **WHEN** a provider publishes input, output, cache-read, and cache-write prices but no blended price
- **THEN** cleverfit computes the blended price from the configured workload mix and the report shows the mix and the result

### Requirement: Context tiers and time multipliers

The system SHALL apply configured context-tier prices and time-of-day multipliers. Defaults SHALL use the base tier and base time; the report SHALL show the peak multiplier when one exists.

#### Scenario: Context-tier price

- **WHEN** a model charges a higher price above a context threshold and the configured assumption is above that threshold
- **THEN** the effective price uses the higher tier and the report shows both the base and tier prices

### Requirement: Currency and units

Prices SHALL be expressed in USD per 1M tokens. The system SHALL reject unsupported currencies or units in configuration rather than converting silently.

#### Scenario: Unsupported unit

- **WHEN** a manual price is declared per 1K tokens
- **THEN** configuration validation fails and names the accepted unit

### Requirement: Price provenance

Every effective price SHALL be explainable from displayed inputs: list price, funding source, plan price, allowance, fee, and workload mix.

#### Scenario: Explain one price

- **WHEN** a recommendation shows an effective input price
- **THEN** the report shows the list price and the funding calculation that produced it
