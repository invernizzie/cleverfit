# catalog-ingestion Specification

## Purpose
Fetch public model catalogs into immutable snapshots, normalize them into one catalog, and resolve model identity across providers without silent merges.

## Requirements

### Requirement: Snapshot refresh

The system SHALL fetch each enabled source and write an immutable raw snapshot containing the source id, URL, fetch timestamp, content hash, and raw payload. The system SHALL update a catalog pointer to the latest successful snapshot for each source. When the content is byte-identical to the previous successful fetch, the system SHALL record the successful fetch against the existing snapshot and SHALL NOT write a duplicate snapshot.

#### Scenario: Successful refresh

- **WHEN** every enabled source responds successfully
- **THEN** the system writes one snapshot per source, produces a normalized catalog, and exits 0

#### Scenario: Unchanged content

- **WHEN** a source returns byte-identical content to its previous fetch
- **THEN** the system records the new fetch, leaves the previous snapshot untouched, and writes no duplicate snapshot

### Requirement: Partial source failure

The system SHALL keep the last successful snapshot for a failed source, mark that source stale in the catalog, continue with the remaining sources, and report the failure. It SHALL exit nonzero only when no source is readable or the configuration is invalid.

#### Scenario: One source is unavailable

- **WHEN** OpenRouter times out during a refresh
- **THEN** the catalog is produced from the other sources and the report lists OpenRouter as stale with its last successful fetch date

### Requirement: Offline analysis

The system SHALL allow `report` to operate from stored snapshots without network access. `refresh --offline` SHALL not perform network requests and SHALL fail when no usable snapshot exists.

#### Scenario: Report without a network

- **WHEN** the machine has no network access and usable snapshots exist
- **THEN** `report` succeeds and states the snapshot dates it used

### Requirement: Model identity resolution

The system SHALL merge model records only when they share an exact canonical identifier or a configured alias. It SHALL keep each provider-specific offer as a separate offer, list unmatched models in a coverage section, and SHALL NOT silently merge on fuzzy name matching. A fuzzy candidate SHALL be reported as unresolved and excluded from recommendations until an alias resolves it.

#### Scenario: Same model from two gateways

- **WHEN** OpenCode Go and OpenRouter both list the same canonical model
- **THEN** the catalog contains one model with two distinct offers

#### Scenario: Unknown model variant

- **WHEN** a source lists a model variant with no canonical match and no alias
- **THEN** the model appears in coverage and is not used in recommendations

#### Scenario: Fuzzy candidate

- **WHEN** two names are similar but no exact identifier or alias matches
- **THEN** the pair is reported as unresolved and no automatic merge occurs

### Requirement: Fundable and reference-only offers

The catalog SHALL mark an offer as fundable only when a configured funding source explicitly covers its provider. Offers from providers with no configured funding source SHALL be reference-only. The category engine SHALL consider only fundable offers. When a dedicated adapter is authoritative for a provider, the system SHALL NOT create duplicate fundable offers from a general catalog source.

#### Scenario: Unmapped provider

- **WHEN** models.dev lists models from a provider with no configured funding source
- **THEN** those offers are reference-only and are excluded from category ranking

#### Scenario: Dedicated adapter authority

- **WHEN** models.dev and the dedicated OpenCode Go adapter both list the same Go model
- **THEN** only the dedicated adapter creates the fundable Go offer, and the models.dev record supplies model metadata and identifiers

### Requirement: Manual entries

The system SHALL merge config-defined manual offers and benchmark scores, label them as manual, and retain their provenance.

#### Scenario: Subscription without a public API

- **WHEN** the user declares a subscription and its offers in config
- **THEN** those offers appear in the catalog with `manual` provenance

### Requirement: Provenance

Every normalized model, offer, price, and score SHALL retain its source id and fetch date. The catalog SHALL record each source's status and last successful fetch.

#### Scenario: Source dates in the report

- **WHEN** a report is generated from a mix of fresh and stale sources
- **THEN** the report shows each source's fetch date and marks the stale ones
