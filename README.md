# cleverfit

Benchmark-driven model economics for personal AI agent fleets.

**Status:** v0.1.0. The CLI and importable library are implemented. The package is not published to npm in this release.

cleverfit answers one recurring question: given the models you can reach right now, which model is the best choice in each capability category? It refreshes public catalogs, benchmark scores, subscription allowances, and credit prices, then writes a ranked report and a diff against the previous run.

It does not proxy, route, or change agent configuration. It produces advice.

## Quick start

Requires Bun 1.4 or newer.

```sh
bun install
bun run build
./dist/cli.js init
```

Edit `$XDG_CONFIG_HOME/cleverfit/config.yaml` (usually `~/.config/cleverfit/config.yaml`). Add `AA_API_KEY` to your environment or to `$XDG_CONFIG_HOME/cleverfit/.env`, and protect that file:

```sh
chmod 600 ~/.config/cleverfit/.env
```

Then refresh and report:

```sh
./dist/cli.js refresh
./dist/cli.js report
./dist/cli.js check --strict
```

`bun link` installs `cleverfit` on your PATH. Running `bun run src/cli/index.ts` works without a build.

The package also exposes a library surface for scripts and future integrations:

```ts
import { loadConfig, refreshSources, generateReport } from "cleverfit";
```

## Commands

| Command | Purpose |
|---|---|
| `cleverfit init [--force]` | Create a commented config file and print its path. Never writes secrets. |
| `cleverfit refresh [--offline] [--source <id>]` | Fetch enabled sources into immutable snapshots and write `catalog.json`. |
| `cleverfit report [--profile <id>] [--output <dir>] [--no-diff]` | Write `report.md` (embedding `bubble-plot.svg`), `recommendations.json`, and optionally `diff.md` from stored data. |
| `cleverfit check [--strict]` | Report configuration, source status, snapshot age, coverage, and missing scores. |
| `cleverfit usage import --opencode [--db <path>] [--profile <id>]` | Read OpenCode's SQLite database read-only and write an aggregate workload profile. |
| `cleverfit sources list` | List configured sources and their last known status. |
| `cleverfit sources test [<id>]` | Fetch one source or all enabled sources and print normalized counts. |

Global flags: `--config <path>`, `--data-dir <path>`, `--json`, `--verbose`, `--quiet`, `--version`, `--help`.

`cleverfit help <command>` (or `<command> --help`, including subcommands such as `sources test` and `usage import`) documents each command's options, concrete examples, output, and network/quota/write side effects. Every command accepts `--json`; with `--json`, stdout is a single JSON object (logs and warnings stay on stderr) and failures use `{"ok": false, "error": {"code", "message", "hint"?}}`, where `hint` names the fix. `--help` and `--version` honor `--json` too. Flags that belong to another command are usage errors rather than silently ignored. Help and `--version` load no configuration, make no network requests, and write nothing, so they never spend Artificial Analysis quota.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | Success, including a partial source failure that still produced usable output |
| 1 | Runtime failure: no usable snapshots, all sources failed, or analysis could not run |
| 2 | Configuration or usage error |
| 130 | Interrupted |

`report` and `check` work offline. `refresh --offline` makes no network requests and fails when no usable snapshot exists. Partial source failures keep the last good snapshot, mark the source stale, and still exit 0 when a catalog is produced.

## Configuration

The complete user-editable configuration is plain YAML at `$XDG_CONFIG_HOME/cleverfit/config.yaml`. `config.example.yaml` documents every key. The CLI resolves settings in this order: command-line flags, environment, the YAML file, built-in defaults. Unknown keys are errors unless prefixed with `x-`.

There is no hidden settings store. Rename categories, change thresholds, add funding sources, edit workloads, or add manual offers and benchmark scores directly in the file. `init` generates a commented copy.

API keys come from environment variables named in the configuration. An optional `$XDG_CONFIG_HOME/cleverfit/.env` is loaded as defaults; the process environment wins. Secrets are never written to snapshots, reports, logs, or committed files.

Data lives under `$XDG_DATA_HOME/cleverfit` by default:

```text
<data-dir>/
  snapshots/<source-id>/<timestamp>.json
  catalog.json
  profiles/<id>.json
  source-status.json
  latest.json
  reports/<timestamp>/
    report.md
    bubble-plot.svg
    recommendations.json
    diff.md
```

### Identity and funding

cleverfit merges model records on exact canonical identifiers or configured aliases. Canonical id comparison ignores letter case. Fuzzy names never merge; unresolved records appear in coverage and stay out of recommendations. Add an alias in `aliases:` when a source uses a new id.

An offer is fundable only when a configured funding source covers its provider. Other offers remain reference-only for context and coverage. For a provider with a dedicated adapter, that adapter is the only source of fundable offers; general catalogs supply metadata and identifiers. A manual offer with an explicit `funding_source` is exempt from that suppression.

### Manual entries and benchmarks

Use `manual.models`, `manual.offers`, and `manual.scores` for subscriptions without a public API. Prices are USD per 1M tokens; per-1K units are rejected. Use `benchmarks` to attach local JSON score files to canonical model ids.

## Sources

| Source | Data | Attribution |
|---|---|---|
| [models.dev](https://models.dev) | Provider, model, context, capability, and price metadata | MIT |
| [OpenRouter](https://openrouter.ai) | Public model list, live prices, free variants | OpenRouter terms |
| [OpenCode](https://opencode.ai) | Public model catalog, Go list prices, per-model plan allowances | OpenCode terms |
| [Artificial Analysis](https://artificialanalysis.ai) | Headline Intelligence Index, specialist indices, speed | Attribution required |

The Artificial Analysis free API paginates 200 models per page. cleverfit fetches every page. The live run on 2026-12-08 (UTC 2026-12-09) saw 4 pages and 782 models, with 171 non-null headline Intelligence Index scores. The free tier's coding and agentic indices were null for all 782 models. cleverfit records those as missing and never as zero. The report includes this evidence in coverage.

## Pricing and categories

Funding priority applies after capability and eligibility: free, subscription, pay-as-you-go. Within a category, eligible candidates from every funding class are pooled into one ranked list (one entry per model), ordered by funding order, then effective price, then the category's selection strategy. A category can opt out with `rank_by_funding: false` (almost-frontier does by default): funding class is then an eligibility allow-list only, the selection strategy is primary (score, then price, then speed for `best_score`/`best_score_under_ceiling`), the representative offer is the lowest effective price. Batch offers are never category representatives (ranked or near-miss), in any category; a model whose only offers in a category are batch has no entry there. Models failing exactly one criterion appear separately as near misses, closeness-ranked by relative shortfall on the failing dimension (score, price, speed, or context), closest first, in every category.

- Pay-as-you-go: effective = list × (1 + fee / 100).
- Subscription: allocated rate = list × plan price / per-model monthly allowance. The plan outlay is shown separately. Allowance consumption is exclusive use, and category picks are never summed into a portfolio.
- Blended price = configured input, output, cache-read, and cache-write shares applied to the offer's prices.
- Missing cache-read price defaults to 10% of input. Missing cache-write price defaults to input. Both are flagged as estimates.
- Context tiers use the workload's context p95. Time-of-day multipliers use the base price unless the profile carries a peak share.

Default categories ship in the configuration. The engine evaluates exactly that list and contains no category names or numeric thresholds.

In a live run on 2026-12-09 UTC (before the pinned-baseline change), the defaults produced:

| Category | Default criteria | Live result |
|---|---|---|
| Free | No score criterion; unscored free models sort after scored ones | Muse Ember 1.1, current OpenCode Console free variant |
| Workhorse | Score floor = median scored fundable paid offer; speed ≥ 40; effective blend ≤ $0.50/1M | Muse Ember 1.1 first; DeepSeek V4.1 Flash 1017 placed |
| Almost-frontier | Score floor = max(frontier − 22, frontier × 0.59); speed ≥ 30; effective blend ≤ 12% of the frontier's published list blend; `rank_by_funding: false` (score-first) | Kimi K3.1 Pro placed first |

Every category table names the offer provider and the source-native offer id alongside the canonical model, so a free Console variant is not mistaken for a paid Go model. The frontier benchmark is now pinned by default to Gemini 4 Neon (`catalog.frontier_model: google/gemini-4-neon`); set it to `null` to restore automatic highest-scored anchoring. In the 2026-12-14 catalog, Neon scores 62.00 and its unvariant, standard interactive, fundable offer has a published list blend of $0.7313 per 1M tokens, so the almost-frontier floor resolves to 40.00 (`max(62 − 22, 62 × 0.59) = max(40, 36.58)`) and the ceiling to $0.0878 per 1M. The almost-frontier parameters (score delta 22, fraction 0.59, speed floor 30, ratio 0.12, `rank_by_funding: false`) trace to a grid search over that catalog under the pooled funding ranking (which originally chose delta 25, floor 37, for at least 3 qualifiers); the delta was later tightened to 22. An offline scratch render of that catalog then ranks 2 models in almost-frontier, in score order (Muse Ember 1.1 free at $0, 41.00; Step-5 subscription at $0.0418/1M, 40.00): Muse Spark 1.3 (37.00) falls below the raised floor by 7.5% and tops the closeness-ranked near misses (next are Muse Ember at 36, HY4 at 35, DeepSeek V4.1 Flash at 32, and Ernie 5.5 Flash at 31, all score misses); the frontier-class price failures — Gemini 4 Neon at about 779% over the ceiling and Claude Fable 5.2 at about 2153% over — drop out of the displayed five. Batch removal on the same catalog takes the full workhorse list from 21 to 14 qualifiers with its displayed top 10 unchanged, and the free and almost-frontier displayed lists had no batch representatives to remove. The engine prefers an unvariant fundable offer; if none exists it falls back to a disclosed non-batch/non-free variant. It never anchors a fundable frontier on a reference-only offer, and the report names the anchor offer and variant.

## Testing

```sh
bun test
bun run typecheck
bun run lint
bun run build
```

CI runs those checks with no network access. Fixture tests cover every source, pricing, categories, identity resolution, snapshots, the CLI, reporting, and privacy. A golden report test fixes the Markdown contract.

Live contract tests are opt-in:

```sh
CLEVERFIT_LIVE=1 AA_API_KEY=... bun run test:live
```

They are never required in CI.

## Privacy and security

The tool contacts only configured source URLs and sends no telemetry. Reports and JSON contain public catalog data and aggregate usage assumptions. They contain no prompts, responses, messages, tool output, API keys, or personal identifiers. OpenCode usage import reads only aggregate session token columns; it never queries message or part content.

Report a security issue through GitHub's private vulnerability reporting. Do not open a public issue.

## Requirements and architecture

- Main specs: `openspec/specs/`.
- Archived change: `openspec/changes/archive/2026-12-08-cleverfit-v1/` (proposal, delta specs, design, completed tasks).
- Architecture: `docs/architecture/` (overview, data model, pricing, categories, interfaces, ADRs).
- Contributing: `CONTRIBUTING.md`.

The project is spec-first. Behavior changes start as an OpenSpec change.

## Attribution and license

Artificial Analysis provides benchmark data through its free Data API. cleverfit credits artificialanalysis.ai in every report. OpenRouter and OpenCode data are subject to their terms. models.dev is MIT licensed.

cleverfit is not affiliated with or endorsed by any of these providers. Prices, allowances, and scores are point-in-time data.

MIT. See `LICENSE` and `NOTICE`.
