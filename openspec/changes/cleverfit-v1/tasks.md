## 1. Project foundation

- [ ] 1.1 Create `package.json` with Bun scripts (`build`, `test`, `typecheck`, `lint`, `format`) and a `bin` entry for `cleverfit`
- [ ] 1.2 Add `tsconfig.json` with strict TypeScript settings and path aliases
- [ ] 1.3 Add Biome configuration for lint and format
- [ ] 1.4 Add `.gitignore` for `node_modules`, `.cache`, `.local`, `.env`, `reports`, and build output
- [ ] 1.5 Add the MIT `LICENSE`, `README.md` skeleton, `CONTRIBUTING.md`, `SECURITY.md`, and `NOTICE`
- [ ] 1.6 Add `.github/workflows/ci.yml` running install, typecheck, lint, tests, and build on push and pull request
- [ ] 1.7 Add a test harness and shared fixture loader under `tests/`

## 2. Configuration and secrets

- [ ] 2.1 Define the config schema for general, network, sources, funding, workloads, categories, calibration, coverage, and output, including arbitrary category ids, names, capability criteria, and economics criteria
- [ ] 2.2 Implement config loading with precedence: flags, environment, XDG file, defaults
- [ ] 2.3 Implement XDG config and data path resolution with test overrides
- [ ] 2.4 Implement `init` to create a commented config and print its path without writing secrets
- [ ] 2.5 Implement secret resolution from `api_key_env` and optional `$XDG_CONFIG_HOME/cleverfit/.env`, with redaction
- [ ] 2.6 Validate workloads (shares sum to one), funding references, categories, and units; produce actionable errors
- [ ] 2.7 Add config fixtures for valid, invalid, and partial configurations
- [ ] 2.8 Validate funding authority mapping (no duplicate fundable offers from a general catalog), frontier scope and basis, cache fallback policy, and example monthly volumes
- [ ] 2.9 Add an agent-editable configuration contract test: every user-editable setting is documented in `config.example.yaml` with stable keys and no hidden store

## 3. HTTP and snapshots

- [ ] 3.1 Implement a fetch helper with timeout, bounded retries, user agent, and rate-limit-aware backoff
- [ ] 3.2 Implement content hashing and immutable snapshot writing under the data directory
- [ ] 3.3 Implement source status tracking (`ok`, `stale`, `failed`) and last-successful pointers
- [ ] 3.4 Implement `refresh --offline` and snapshot discovery for offline runs
- [ ] 3.5 Add tests for timeout, retry, stale fallback, and offline behavior

## 4. Source adapters and catalog

- [ ] 4.1 Implement the `SourceAdapter` interface and adapter registry
- [ ] 4.2 Implement the models.dev adapter with fixtures
- [ ] 4.3 Implement the OpenRouter adapter with fixtures, including free models and cache prices
- [ ] 4.4 Implement the OpenCode Go adapter with fixtures, including `go.monthly_usage`, constraints, and free models
- [ ] 4.5 Implement the Artificial Analysis adapter with pagination (200 models per page, four pages as of 2026-12-08), fixtures, `AA_API_KEY`, rate-limit handling, and attribution metadata
- [ ] 4.6 Implement the manual adapter for config-defined offers and scores
- [ ] 4.7 Implement model identity resolution: exact alias, exact canonical id, exact source-native id, unresolved candidates
- [ ] 4.8 Implement the catalog builder with provenance, coverage lists, and schema versioning
- [ ] 4.9 Implement fundable versus reference-only classification and authoritative-adapter dedupe
- [ ] 4.10 Add normalization tests for malformed records and missing fields
- [ ] 4.11 Add tests for fundable filtering, reference-only exclusion, and duplicate suppression

## 5. Pricing engine

- [ ] 5.1 Implement funding source resolution and the configurable priority order
- [ ] 5.2 Implement pay-as-you-go pricing with fees
- [ ] 5.3 Implement subscription pricing with plan price and per-model monthly allowance
- [ ] 5.4 Implement allowance consumption and the over-one-month flag
- [ ] 5.5 Implement workload blending over input, output, cache read, and cache write shares; compute the blend from configured shares and never require a provider-published blend
- [ ] 5.6 Implement the cache-price fallback policy (`fraction`, `input`, `exclude`, `manual`) with provenance
- [ ] 5.7 Implement context-tier selection from `context_p95`
- [ ] 5.8 Implement optional time-multiplier weighting and peak reporting
- [ ] 5.9 Implement the price explanation object used by the report
- [ ] 5.10 Distinguish the allocated effective rate from the fixed plan outlay in the explanation
- [ ] 5.11 Label allowance consumption as exclusive-use and prevent summing alternative recommendations
- [ ] 5.12 Read allowances per selected plan and test non-uniform plan values
- [ ] 5.13 Add the documented example monthly volume to built-in profiles with `provenance: example`
- [ ] 5.14 Set the default cache-read fallback to 10% of input price and the cache-write fallback to input; test the estimate flag and direction
- [ ] 5.15 Add unit tests for every formula, edge case, and missing-data path

## 6. Category engine

- [ ] 6.1 Implement benchmark score ingestion from the catalog and optional benchmark files
- [ ] 6.2 Implement the frontier computation and configurable scope
- [ ] 6.3 Implement eligibility filters: optional score, speed, context, features, training, ZDR, region, rate limits
- [ ] 6.4 Implement the configurable category list, all per-category numeric criteria, and declarative rules; ship free, workhorse, and almost-frontier as the default set
- [ ] 6.5 Implement selection strategies and deterministic tie-breaks, including unscored-last ordering
- [ ] 6.6 Implement calibration against configured example models
- [ ] 6.7 Implement sorted category results, configurable result limits, and exclusion reporting
- [ ] 6.8 Implement fundable-only frontier scope and the published list-price basis
- [ ] 6.9 Implement funding-class-first selection, the ranked list from the selected class, and alternatives from the other classes
- [ ] 6.10 Derive the workhorse floor from scored fundable paid offers
- [ ] 6.11 Add tests for lexicographic selection, fundable scope, price basis, ceilings, tie-breaks, missing scores, and determinism

## 7. Reporting and diff

- [ ] 7.1 Implement the Markdown report renderer with all required sections
- [ ] 7.2 Implement the versioned `recommendations.json` writer
- [ ] 7.3 Implement the diff engine for models, prices, scores, categories, allowances, and sources; render the diff as a section of `report.md` and optionally as a standalone file
- [ ] 7.4 Implement coverage rendering for unmatched, unscored, stale, missing-cache, and excluded items
- [ ] 7.5 Add the Artificial Analysis attribution and models.dev MIT notice to the report footer and README
- [ ] 7.6 Add a privacy check that fails tests if prompts, messages, or keys appear in outputs
- [ ] 7.7 Add a golden report test over a fixed catalog
- [ ] 7.8 Render the subscription plan outlay, allocated rate, exclusive-use consumption, and shared-allowance warning

## 8. CLI

- [ ] 8.1 Implement the CLI entrypoint and global flags
- [ ] 8.2 Implement `refresh`, `report`, `check`, and `init` commands with exit codes
- [ ] 8.3 Implement `sources list` and `sources test`
- [ ] 8.4 Implement `--json` output for structured commands
- [ ] 8.5 Implement logging levels and secret redaction
- [ ] 8.6 Add CLI integration tests using fixtures and `refresh --offline`

## 9. Local usage import

- [ ] 9.1 Implement read-only access to the OpenCode SQLite database with a configurable path
- [ ] 9.2 Aggregate token counts by model and month without reading message content
- [ ] 9.3 Write a local workload profile with provenance and assumptions
- [ ] 9.4 Add a test that the import copies no prompt or message text

## 10. Verification and calibration

- [ ] 10.1 Run the full fixture suite and build
- [ ] 10.2 Run a live refresh with `AA_API_KEY` and inspect source coverage
- [ ] 10.3 Calibrate default thresholds against the captain's example models
- [ ] 10.4 Generate a real report and review it for correctness and clarity
- [ ] 10.5 Run `check --strict` and resolve actionable warnings
- [ ] 10.6 Update `README.md`, `docs/architecture/`, and `config.example.yaml` with the final behavior
- [ ] 10.7 Validate the live Go allowance values per plan and update the example config if needed
- [ ] 10.8 Confirm reference-only providers do not enter categories and that coverage counts are reasonable

## 11. Release

- [ ] 11.1 Write the `CHANGELOG.md` entry for `0.1.0`
- [ ] 11.2 Add issue templates for source drift, identity mismatch, and category-rule questions
- [ ] 11.3 Run the final CI pipeline on the pull request
- [ ] 11.4 Open the direct pull request and address review
- [ ] 11.5 Archive the OpenSpec change after acceptance and sync the main specs
