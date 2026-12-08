## 1. Project foundation

- [x] 1.1 Create `package.json` with Bun scripts (`build`, `test`, `typecheck`, `lint`, `format`) and a `bin` entry for `cleverfit`
- [x] 1.2 Add `tsconfig.json` with strict TypeScript settings and path aliases
- [x] 1.3 Add Biome configuration for lint and format
- [x] 1.4 Add `.gitignore` for `node_modules`, `.cache`, `.local`, `.env`, `reports`, and build output
- [x] 1.5 Add the MIT `LICENSE`, `README.md` skeleton, `CONTRIBUTING.md`, `SECURITY.md`, and `NOTICE`
- [x] 1.6 Add `.github/workflows/ci.yml` running install, typecheck, lint, tests, and build on push and pull request
- [x] 1.7 Add a test harness and shared fixture loader under `tests/`

## 2. Configuration and secrets

- [x] 2.1 Define the config schema for general, network, sources, funding, workloads, categories, calibration, coverage, and output, including arbitrary category ids, names, capability criteria, and economics criteria
- [x] 2.2 Implement config loading with precedence: flags, environment, XDG file, defaults
- [x] 2.3 Implement XDG config and data path resolution with test overrides
- [x] 2.4 Implement `init` to create a commented config and print its path without writing secrets
- [x] 2.5 Implement secret resolution from `api_key_env` and optional `$XDG_CONFIG_HOME/cleverfit/.env`, with redaction
- [x] 2.6 Validate workloads (shares sum to one), funding references, categories, and units; produce actionable errors
- [x] 2.7 Add config fixtures for valid, invalid, and partial configurations
- [x] 2.8 Validate funding authority mapping (no duplicate fundable offers from a general catalog), frontier scope and basis, cache fallback policy, and example monthly volumes
- [x] 2.9 Add an agent-editable configuration contract test: every user-editable setting is documented in `config.example.yaml` with stable keys and no hidden store

## 3. HTTP and snapshots

- [x] 3.1 Implement a fetch helper with timeout, bounded retries, user agent, and rate-limit-aware backoff
- [x] 3.2 Implement content hashing and immutable snapshot writing under the data directory
- [x] 3.3 Implement source status tracking (`ok`, `stale`, `failed`) and last-successful pointers
- [x] 3.4 Implement `refresh --offline` and snapshot discovery for offline runs
- [x] 3.5 Add tests for timeout, retry, stale fallback, and offline behavior

## 4. Source adapters and catalog

- [x] 4.1 Implement the `SourceAdapter` interface and adapter registry
- [x] 4.2 Implement the models.dev adapter with fixtures
- [x] 4.3 Implement the OpenRouter adapter with fixtures, including free models and cache prices
- [x] 4.4 Implement the OpenCode Go adapter with fixtures, including `go.monthly_usage`, constraints, and free models
- [x] 4.5 Implement the Artificial Analysis adapter with pagination (200 models per page, four pages as of 2026-12-08), fixtures, `AA_API_KEY`, rate-limit handling, and attribution metadata
- [x] 4.6 Implement the manual adapter for config-defined offers and scores
- [x] 4.7 Implement model identity resolution: exact alias, exact canonical id, exact source-native id, unresolved candidates
- [x] 4.8 Implement the catalog builder with provenance, coverage lists, and schema versioning
- [x] 4.9 Implement fundable versus reference-only classification and authoritative-adapter dedupe
- [x] 4.10 Add normalization tests for malformed records and missing fields
- [x] 4.11 Add tests for fundable filtering, reference-only exclusion, and duplicate suppression

## 5. Pricing engine

- [x] 5.1 Implement funding source resolution and the configurable priority order
- [x] 5.2 Implement pay-as-you-go pricing with fees
- [x] 5.3 Implement subscription pricing with plan price and per-model monthly allowance
- [x] 5.4 Implement allowance consumption and the over-one-month flag
- [x] 5.5 Implement workload blending over input, output, cache read, and cache write shares; compute the blend from configured shares and never require a provider-published blend
- [x] 5.6 Implement the cache-price fallback policy (`fraction`, `input`, `exclude`, `manual`) with provenance
- [x] 5.7 Implement context-tier selection from `context_p95`
- [x] 5.8 Implement optional time-multiplier weighting and peak reporting
- [x] 5.9 Implement the price explanation object used by the report
- [x] 5.10 Distinguish the allocated effective rate from the fixed plan outlay in the explanation
- [x] 5.11 Label allowance consumption as exclusive-use and prevent summing alternative recommendations
- [x] 5.12 Read allowances per selected plan and test non-uniform plan values
- [x] 5.13 Add the documented example monthly volume to built-in profiles with `provenance: example`
- [x] 5.14 Set the default cache-read fallback to 10% of input price and the cache-write fallback to input; test the estimate flag and direction
- [x] 5.15 Add unit tests for every formula, edge case, and missing-data path

## 6. Category engine

- [x] 6.1 Implement benchmark score ingestion from the catalog and optional benchmark files
- [x] 6.2 Implement the frontier computation and configurable scope
- [x] 6.3 Implement eligibility filters: optional score, speed, context, features, training, ZDR, region, rate limits
- [x] 6.4 Implement the configurable category list, all per-category numeric criteria, and declarative rules; ship free, workhorse, and almost-frontier as the default set
- [x] 6.5 Implement selection strategies and deterministic tie-breaks, including unscored-last ordering
- [x] 6.6 Implement calibration against configured example models
- [x] 6.7 Implement sorted category results, configurable result limits, and exclusion reporting
- [x] 6.8 Implement fundable-only frontier scope and the published list-price basis
- [x] 6.9 Implement funding-class-first selection, the ranked list from the selected class, and alternatives from the other classes
- [x] 6.10 Derive the workhorse floor from scored fundable paid offers
- [x] 6.11 Add tests for lexicographic selection, fundable scope, price basis, ceilings, tie-breaks, missing scores, and determinism

## 7. Reporting and diff

- [x] 7.1 Implement the Markdown report renderer with all required sections
- [x] 7.2 Implement the versioned `recommendations.json` writer
- [x] 7.3 Implement the diff engine for models, prices, scores, categories, allowances, and sources; render the diff as a section of `report.md` and optionally as a standalone file
- [x] 7.4 Implement coverage rendering for unmatched, unscored, stale, missing-cache, and excluded items
- [x] 7.5 Add the Artificial Analysis attribution and models.dev MIT notice to the report footer and README
- [x] 7.6 Add a privacy check that fails tests if prompts, messages, or keys appear in outputs
- [x] 7.7 Add a golden report test over a fixed catalog
- [x] 7.8 Render the subscription plan outlay, allocated rate, exclusive-use consumption, and shared-allowance warning

## 8. CLI

- [x] 8.1 Implement the CLI entrypoint and global flags
- [x] 8.2 Implement `refresh`, `report`, `check`, and `init` commands with exit codes
- [x] 8.3 Implement `sources list` and `sources test`
- [x] 8.4 Implement `--json` output for structured commands
- [x] 8.5 Implement logging levels and secret redaction
- [x] 8.6 Add CLI integration tests using fixtures and `refresh --offline`

## 9. Local usage import

- [x] 9.1 Implement read-only access to the OpenCode SQLite database with a configurable path
- [x] 9.2 Aggregate token counts by model and month without reading message content
- [x] 9.3 Write a local workload profile with provenance and assumptions
- [x] 9.4 Add a test that the import copies no prompt or message text

## 10. Verification and calibration

- [x] 10.1 Run the full fixture suite and build
- [x] 10.2 Run a live refresh with `AA_API_KEY` and inspect source coverage
- [x] 10.3 Calibrate default thresholds against the captain's example models
- [x] 10.4 Generate a real report and review it for correctness and clarity
- [x] 10.5 Run `check --strict` and resolve actionable warnings
- [x] 10.6 Update `README.md`, `docs/architecture/`, and `config.example.yaml` with the final behavior
- [x] 10.7 Validate the live Go allowance values per plan and update the example config if needed
- [x] 10.8 Confirm reference-only providers do not enter categories and that coverage counts are reasonable

## 11. Release

- [x] 11.1 Write the `CHANGELOG.md` entry for `0.1.0`
- [x] 11.2 Add issue templates for source drift, identity mismatch, and category-rule questions
- [ ] 11.3 Run the final CI pipeline on the pull request
- [ ] 11.4 Open the direct pull request and address review
- [ ] 11.5 Archive the OpenSpec change after acceptance and sync the main specs
