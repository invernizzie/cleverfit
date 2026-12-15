# cli-config Specification

## Purpose
Provide a predictable command surface and configuration that is safe for a public open-source tool and works offline.

## Requirements

### Requirement: Commands

The CLI SHALL provide `init`, `refresh`, `report`, `check`, `usage import`, and `sources list` and `sources test`. Each command SHALL document its flags and exit behavior.

#### Scenario: Help surface

- **WHEN** the user runs `cleverfit --help`
- **THEN** the command lists every command and a one-line purpose for each

#### Scenario: Per-command help

- **WHEN** the user runs `cleverfit help <command>`, `cleverfit <command> --help`, or the same for a subcommand (`sources list`, `sources test`, `usage import`)
- **THEN** the help shows the usage line, options, concrete examples, output shape, exit behavior, and network/quota/write side effects for that command alone
- **AND** no configuration file is loaded, no network request is made, and nothing is written, even when `--config` names a missing file

#### Scenario: Actionable usage errors

- **WHEN** the user mistypes a command, subcommand, or flag, passes an unexpected argument, or passes a flag that belongs to another command
- **THEN** the command exits 2 and the error names the valid choices (with a did-you-mean suggestion when one is close) and the owning command for misplaced flags

### Requirement: Configuration precedence

Configuration SHALL resolve in the order command-line flags, environment, XDG configuration file, then built-in defaults. The configuration format SHALL be YAML. Invalid configuration SHALL produce an actionable error naming the file and problem, and SHALL exit nonzero.

#### Scenario: Malformed configuration

- **WHEN** the YAML file is malformed
- **THEN** the command fails with the file path and parse line

### Requirement: Agent-editable configuration

The complete user-editable configuration SHALL be a plain-text YAML file with stable, documented keys. An agent SHALL be able to inspect and change every user-editable setting by reading and writing that file, without a UI, database, or hidden settings store. The CLI SHALL provide `init` to create a commented file and SHALL document the file as the configuration interface.

#### Scenario: Agent edits a setting

- **WHEN** an agent changes a category definition, funding source, workload, or output setting in the YAML file
- **THEN** the next command uses the new value without a migration or hidden copy

#### Scenario: No opaque settings

- **WHEN** a user-editable setting exists
- **THEN** it is represented in the YAML file, or in a documented file-based include, and is not stored only in a database or UI

### Requirement: Secrets

API keys SHALL be supplied through environment variables named in configuration. The CLI MAY read an XDG configuration `.env` file as a convenience. Secrets SHALL never be written to snapshots, reports, logs, or committed files.

#### Scenario: Missing key

- **WHEN** `AA_API_KEY` is unset
- **THEN** the run still produces an unscored report and names the missing variable

### Requirement: Offline operation

`report` and `check` SHALL operate from stored snapshots without network access. `refresh --offline` SHALL fail if no usable snapshots exist.

#### Scenario: Offline check

- **WHEN** no network is available and snapshots exist
- **THEN** `check` reports snapshot status without attempting a fetch

### Requirement: Diagnostics

`check` SHALL report source status, snapshot age, coverage, missing scores, and configuration warnings. It SHALL exit nonzero on invalid configuration or unusable snapshots.

#### Scenario: Stale snapshot

- **WHEN** a source's latest snapshot is older than the configured freshness window
- **THEN** `check` reports the source as stale and exits nonzero only if the snapshot is unusable

### Requirement: Machine-readable mode

Commands that produce structured output SHALL support `--json` without changing the human default. With `--json`, stdout SHALL be exactly one JSON object (logs and warnings stay on stderr), including for `--help`, `--version`, and argument-parse failures. Failures SHALL use an `ok`/`error` envelope whose `error.hint`, when present, names the fix.

#### Scenario: JSON check

- **WHEN** `cleverfit check --json` runs
- **THEN** it prints a machine-readable status document and exits with the documented code

#### Scenario: JSON parse failure

- **WHEN** the user runs `cleverfit --bogus --json`
- **THEN** stdout is one JSON error object with the usage error code, and the exit code is 2

### Requirement: Extensibility

Adding a source adapter or benchmark input SHALL not require changes to the pricing, category, or reporting cores.

#### Scenario: New source adapter

- **WHEN** a new adapter supplies normalized records
- **THEN** pricing, category, and reporting consume them without core edits

### Requirement: Network discipline

The tool SHALL make network requests only to configured source URLs, identify itself with a project user agent and version, respect source rate limits, and SHALL NOT include telemetry or analytics.

#### Scenario: No sources configured

- **WHEN** no sources are configured
- **THEN** a run makes no network requests
