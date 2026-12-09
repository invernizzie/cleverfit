# reporting Specification

## Purpose
Produce human-readable and machine-readable outputs with a change diff, coverage, and source attribution.

## Requirements

### Requirement: Markdown report

The Markdown report SHALL contain a run header with date and source status, category cards with a sorted list of qualifying models, the recommended pick highlighted, evidence, and the category's intended use, a frontier and calibration table, a change-diff section, coverage, methodology, and attribution. The diff section SHALL show ranking moves, new and removed models, and price and score changes in a scannable table or compact visual.

#### Scenario: Degraded run

- **WHEN** one source fails during refresh
- **THEN** the report still renders and names the failed source and its last successful date

### Requirement: Machine-readable output

The system SHALL emit `recommendations.json` with a versioned schema containing the same recommendations and evidence as the report. The schema SHALL remain stable within a major version.

#### Scenario: JSON consumer

- **WHEN** a downstream script reads `recommendations.json`
- **THEN** it can obtain each category's sorted list, with the pick, price, score, funding source, and allowance impact for every entry, without parsing Markdown

### Requirement: Diff

The diff SHALL include new and removed models, price changes above a configurable threshold, score changes, category moves, allowance changes, and source failures. The diff SHALL be a section of the Markdown report and SHALL also be available in the versioned JSON. A standalone Markdown file MAY be written when configured.

#### Scenario: Price increase

- **WHEN** a model's input price rises by 10% and the threshold is 2%
- **THEN** the diff lists the old and new prices and any category move

#### Scenario: Ranking move

- **WHEN** a model moves from workhorse to almost-frontier between runs
- **THEN** the report's diff section shows the move with both categories and the changed evidence

### Requirement: Subscription cost presentation

For every subscription recommendation the report SHALL show the plan outlay, the allocated effective rate, the exclusive-use allowance consumption, and a shared-allowance warning. It SHALL NOT present an allocated rate as an incremental bill or sum alternative recommendations into one portfolio total.

#### Scenario: Go plan recommendation

- **WHEN** the workhorse pick is a Go model
- **THEN** the report shows the $10 plan as a fixed outlay, the allocated rate for that model, the exclusive-use allowance share, and a note that Go allowances are shared across models

### Requirement: Coverage

The report SHALL list unmatched models, unscored models, stale or failed sources, missing cache prices, and excluded offers with reasons.

#### Scenario: Unmatched model

- **WHEN** a new model cannot be matched to any canonical identifier or alias
- **THEN** it appears in coverage rather than disappearing from the output

### Requirement: Attribution and licenses

The report and README SHALL attribute Artificial Analysis as required, identify models.dev as MIT, and note source terms. The tool SHALL NOT redistribute proprietary raw data beyond what the source permits.

#### Scenario: Attribution present

- **WHEN** a report uses Artificial Analysis data
- **THEN** the report footer credits artificialanalysis.ai and the README carries the same attribution

### Requirement: Privacy

Reports and JSON SHALL contain only public catalog data and aggregate usage assumptions. They SHALL NOT contain prompts, responses, messages, tool output, or personal identifiers.

#### Scenario: Usage-derived profile

- **WHEN** the report uses an imported local usage profile
- **THEN** it shows only aggregate token shares and monthly volumes, never message content
