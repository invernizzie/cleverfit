# cleverfit report

Generated 2026-01-02T00:00:00Z · cleverfit 0.1.0 · catalog schema 1 · profile `agentic-coding` (example)

> cleverfit is advisory. It does not route requests or change agent configuration. Prices are point-in-time estimates, not a bill.

## Source status

| Source | Status | Last success | Models | Offers | Scores | Snapshot |
|---|---|---|---:|---:|---:|---|
| modelsdev | ok | 2026-01-02T00:00:00Z | 5 | 5 | 0 | — |
| openrouter | ok | 2026-01-02T00:00:00Z | 3 | 3 | 0 | — |
| opencode-go | ok | 2026-01-02T00:00:00Z | 3 | 3 | 0 | — |
| artificial-analysis | ok | 2026-01-02T00:00:00Z | 0 | 0 | 5 | — |
| manual | ok | 2026-01-02T00:00:00Z | 0 | 0 | 0 | — |

## Run assumptions

- Workload mix: 10.0% input, 2.0% output, 87.0% cache read, 1.0% cache write.
- Context p95 assumption: 120,000 tokens.
- Monthly example volume: 10,000,000 input, 2,000,000 output, 87,000,000 cache read, 1,000,000 cache write tokens.
- The monthly volume is a documented example, not a claim about any person&#39;s usage. Run \`cleverfit usage import --opencode\` and \`cleverfit report --profile &lt;id&gt;\` to use local aggregates.
- Generic example volume, not a claim about any person&#39;s usage.
- Run \`cleverfit usage import --opencode\` to derive a local profile.

- Score name: `artificial_analysis_intelligence_index`; frontier scope: `fundable`; frontier price basis: `list`; frontier model: automatic (highest-scored in scope).
- Funding coverage: free covers \[opencode, openrouter\]; go = opencode-go (subscription, plan go, $10.00/month); openrouter = openrouter (payg, 5.50% fee). Free covers OpenCode Console (opencode) and OpenRouter, not OpenCode Go; Go included models are subscription:go.
- Output is deterministic for the same catalog and configuration apart from timestamps and paths.

## Model landscape

Overview only — the category tables below remain authoritative. Each bubble is one model-variant, positioned by the effective blended price of its model's selected best paid fundable offer (x, log scale; free offerings are excluded) and headline AA Intelligence Index (y); bubble area encodes speed and bubble colour identifies the lab. Labelled bubbles — the Pareto frontier and category leads (each category's highest-ranked plotted model-variant point) — carry shortened display names (with the reasoning variant in parentheses) coloured by lab; see the caption for the labelled total.

![Bubble plot of effective blended price in USD per 1M tokens (horizontal axis, log scale) versus headline AA Intelligence Index (vertical axis). Each bubble is one model-variant coloured by lab; bubble area is proportional to speed in output tokens per second. 1 of 2 bubbles are labelled (Pareto frontier and category leads). 2 model-variant points plotted, 5 omitted.](bubble-plot.svg)

Bubble plot: one bubble per model-variant (2 plotted of 7 model-variant points from 7 catalog models), positioned by the selected best paid fundable offer&#39;s effective blended price in USD per 1M tokens (x, log scale; tick labels are true prices; the best paid offer is shared by all variants of a model) and headline AA Intelligence Index (y). Bubble area is proportional to speed in output tokens/s (legend references: 25, 100, and 400 tok/s); 0 plotted model-variant point(s) have unknown speed and are drawn as hollow dashed bubbles of a fixed size that is not to scale. Bubble colour identifies the lab (see legend); 1 bubble(s) are labelled in total by shortened display name: the 1 Pareto-frontier model-variant point(s) and category leads (each category&#39;s highest-ranked plotted model-variant point). Omitted: 3 with no headline AA Intelligence Index score; 1 with a headline score but no fundable offer; 1 with a headline score but only free fundable offers (free offerings are excluded from this plot); 0 with paid fundable offers but no available positive effective price. Data: catalog generated 2026-01-02T00:00:00Z; headline AA scores fetched 2026-01-02; selected offers fetched 2026-01-02. The text tables remain authoritative.

## Free — Best no-cost option for low-stakes work

Funding order: `free` · Selection: `best_score` · Qualifying: 1

Thresholds: score floor none (none); speed floor 0; context minimum none; rate limit none; price ceiling none; max results 10.

| # | Model | Provider | Offer | Score | Speed | Effective $/1M | Funding | Allowance | Constraints |
|---:|---|---|---|---:|---:|---:|---|---:|---|
| 1 | **Free Model**<br><code>acme/free-model</code> | opencode | <code>opencode/free-model</code> | 20.00 | 50.0 | $0.0000 | free:free | — | — |

**Recommended pick:** Free Model — $0.0000/1M effective blended.

Evidence:
- Score 20.00 (artificial\_analysis\_intelligence\_index) from artificial-analysis, fetched 2026-01-02.
- Speed 50.0 output tokens/s.
- List blended $0.0000/1M; effective blended $0.0000/1M via free funding &quot;free&quot;.
- Estimated cacheWrite price: cache writes costed at the input price; actual may be higher.
- Offer opencode opencode/free-model (catalog opencode/opencode/free-model/free), source adapter modelsdev, fetched 2026-01-02.

## Workhorse — Everyday work; good capability, speed, and low cost

Funding order: `free` → `subscription` → `payg` · Selection: `best_score_under_ceiling` · Qualifying: 1

Thresholds: score floor 40.00 (median_fundable_paid); speed floor 40; context minimum none; rate limit none; price ceiling $0.5000/1M; max results 10.

| # | Model | Provider | Offer | Score | Speed | Effective $/1M | Funding | Allowance | Constraints |
|---:|---|---|---|---:|---:|---:|---|---:|---|
| 1 | **Go Model**<br><code>acme/go-model</code> | opencode-go | <code>go-model</code> | 45.00 | 80.0 | $0.0031 | subscription:go | 3.1% (exclusive) | no training on request data; zero data retention |

**Recommended pick:** Go Model — $0.0031/1M effective blended.

Evidence:
- Score 45.00 (artificial\_analysis\_intelligence\_index) from artificial-analysis, fetched 2026-01-02.
- Speed 80.0 output tokens/s.
- List blended $0.0311/1M; effective blended $0.0031/1M via subscription funding &quot;go&quot;.
- Plan outlay $10.00/month; allocated rate uses allowance $100.00/month on plan &quot;go&quot;.
- Exclusive-use allowance consumption 3.1% if this were the only paid model; allowance is shared across models.
- Estimated cacheWrite price: cache writes costed at the input price; actual may be higher.
- Offer opencode-go go-model (catalog opencode-go/go-model/go), source adapter opencode-go, fetched 2026-01-02.

Near misses (one criterion short):
- **payg**: Acme: OpenRouter Only — score 35.00, $0.0877/1M effective blended; failed score: score 35.00 is below the category floor 40.00.
- **free**: Free Model — score 20.00, $0.0000/1M effective blended; failed score: score 20.00 is below the category floor 40.00.
- **subscription**: Go Free — score unscored, $0.0000/1M effective blended, 0.0% exclusive-use allowance; failed score: no artificial\_analysis\_intelligence\_index score; category floor is 40.00.
- **subscription**: Tier Model — score unscored, $0.0115/1M effective blended, 11.5% exclusive-use allowance; failed score: no artificial\_analysis\_intelligence\_index score; category floor is 40.00.

> Subscription accounting: plan outlay $10.00/month is a fixed outlay; the allocated rate is for comparison, not an incremental bill. Allowance consumption is exclusive use and is not summed into a portfolio.

- Score floor derived as the median of 40.00 from scored fundable paid offers.

5 offer(s) were excluded from this category; see coverage for the recorded reasons (showing up to 25).

## Almost-frontier — Near-frontier capability at a fraction of the frontier cost

Funding classes: `free`, `subscription`, `payg` (eligibility only) · Selection: `best_score_under_ceiling` (primary) · Qualifying: 1

Thresholds: score floor 26.55 (frontier_delta); speed floor 30; context minimum none; rate limit none; price ceiling $0.0037/1M; max results 10.

| # | Model | Provider | Offer | Score | Speed | Effective $/1M | Funding | Allowance | Constraints |
|---:|---|---|---|---:|---:|---:|---|---:|---|
| 1 | **Go Model**<br><code>acme/go-model</code> | opencode-go | <code>go-model</code> | 45.00 | 80.0 | $0.0031 | subscription:go | 3.1% (exclusive) | no training on request data; zero data retention |

**Recommended pick:** Go Model — $0.0031/1M effective blended.

Evidence:
- Score 45.00 (artificial\_analysis\_intelligence\_index) from artificial-analysis, fetched 2026-01-02.
- Speed 80.0 output tokens/s.
- List blended $0.0311/1M; effective blended $0.0031/1M via subscription funding &quot;go&quot;.
- Plan outlay $10.00/month; allocated rate uses allowance $100.00/month on plan &quot;go&quot;.
- Exclusive-use allowance consumption 3.1% if this were the only paid model; allowance is shared across models.
- Estimated cacheWrite price: cache writes costed at the input price; actual may be higher.
- Offer opencode-go go-model (catalog opencode-go/go-model/go), source adapter opencode-go, fetched 2026-01-02.

Near misses (one criterion short):
- **free**: Free Model — score 20.00, $0.0000/1M effective blended; failed score: score 20.00 is below the category floor 26.55.
- **payg**: Acme: OpenRouter Only — score 35.00, $0.0877/1M effective blended; failed price: effective blended $0.0877/1M is above the ceiling $0.0037/1M.
- **subscription**: Go Free — score unscored, $0.0000/1M effective blended, 0.0% exclusive-use allowance; failed score: no artificial\_analysis\_intelligence\_index score; category floor is 26.55.

> Subscription accounting: plan outlay $10.00/month is a fixed outlay; the allocated rate is for comparison, not an incremental bill. Allowance consumption is exclusive use and is not summed into a portfolio.

- Score floor = max(frontier 45.00 − 22, frontier × 0.59) = 26.55.
- Relative ceiling = frontier $0.0311/1M from opencode-go/go-model/go × 0.12 = $0.0037/1M.

6 offer(s) were excluded from this category; see coverage for the recorded reasons (showing up to 25).

## Frontier and calibration

| Frontier | Score | Speed | Scope | List blend | Effective blend | Basis | Offer | Offer variant | Funding | Fetched |
|---|---:|---:|---|---:|---:|---|---|---|---|---|
| Go Model<br><code>acme/go-model</code> | 45.00 | 80.0 | fundable | $0.0311 | $0.0031 | list | opencode-go/go-model/go | standard | go | 2026-01-02T00:00:00Z |

- Frontier benchmark automatic: highest-scored model in scope.
- Scope: fundable models only.
- Price basis: published list price.
- Price anchor offer: opencode-go/go-model/go (standard interactive offer).

| Category | Score floor | Score rule | Speed floor | Context min | Price ceiling | Max results |
|---|---:|---|---:|---:|---:|---:|
| Free | none | none | 0 | none | none | 10 |
| Workhorse | 40.00 | median_fundable_paid | 40 | none | $0.5000 | 10 |
| Almost-frontier | 26.55 | frontier_delta | 30 | none | $0.0037 | 10 |

Calibration:

| Example | Expected | Current placement | Score | Effective $/1M |
|---|---|---|---:|---:|
| Best free model | free | free (#1) | 20.00 | $0.0000 |
| acme/go-model | workhorse | workhorse (#1) | 45.00 | $0.0031 |
| acme/go-model | almost-frontier | almost-frontier (#1) | 45.00 | $0.0031 |

Relative ceilings use the frontier's published list-price blend, not its subscription-effective blend; a subsidy does not make the capability-cost target artificially low.

## Change diff

No diff: diff disabled with --no-diff.

## Coverage

| Area | Count |
|---|---:|
| Unmatched models | 0 |
| Unscored fundable models | 2 |
| Stale/skipped sources | 0 |
| Failed sources | 0 |
| Missing cache prices | 8 |
| Excluded offers | 11 |
| Reference-only offers | 4 |
| Unmatched benchmark rows | 0 |

- Coverage is scoped to 7 models and 11 offers; 7 offers are fundable and 4 are reference-only.
- Reference-only offers never enter category ranking; they remain in the catalog for context and future funding configuration.
- artificial-analysis: agentic index was null for all 4 models across 2 page(s) on 2026-01-02; recorded as missing, not zero
- artificial-analysis: coding index was null for all 4 models across 2 page(s) on 2026-01-02; recorded as missing, not zero
- 2 fundable model(s) have no artificial\_analysis\_intelligence\_index score; they are excluded from scored categories and sort after scored models in categories without a score criterion.
- Fundable providers: opencode, opencode-go, openrouter (3).

### Catalog and source warnings

| Source | Kind | Detail |
|---|---|---|
| artificial-analysis | null-index | agentic index was null for all 4 models across 2 page(s) on 2026-01-02; recorded as missing, not zero |
| artificial-analysis | null-index | coding index was null for all 4 models across 2 page(s) on 2026-01-02; recorded as missing, not zero |
| modelsdev | other | skipped 1 model rows with status &quot;deprecated&quot; (no longer served by the provider API) |

### Unscored fundable models

| Model | Model id | Has fundable offer |
|---|---|---|
| Go Free | acme/go-free | yes |
| Tier Model | acme/tier-model | yes |

### Missing cache prices (estimated)

| Model | Provider | Token class | Fallback |
|---|---|---|---|
| Go Free<br><code>acme/go-free</code> | opencode-go | cacheWrite | input |
| Go Model<br><code>acme/go-model</code> | opencode-go | cacheWrite | input |
| Free Model<br><code>acme/free-model</code> | opencode | cacheWrite | input |
| Free Model<br><code>acme/free-model</code> | openrouter | cacheRead | 10.00% of input |
| Free Model<br><code>acme/free-model</code> | openrouter | cacheWrite | input |
| Go Model<br><code>acme/go-model</code> | openrouter | cacheWrite | input |
| Acme: OpenRouter Only<br><code>acme/or-only</code> | openrouter | cacheRead | 10.00% of input |
| Acme: OpenRouter Only<br><code>acme/or-only</code> | openrouter | cacheWrite | input |

### Excluded offers

| Model | Offer | Funding class | Reason |
|---|---|---|---|
| Free Model<br><code>acme/free-model</code> | opencode/opencode/free-model/free | free | score 20.00 is below the category floor 26.55 |
| Free Model<br><code>acme/free-model</code> | opencode/opencode/free-model/free | free | score 20.00 is below the category floor 40.00 |
| Free Model<br><code>acme/free-model</code> | openrouter/acme/free-model:free/free | free | score 20.00 is below the category floor 26.55 |
| Free Model<br><code>acme/free-model</code> | openrouter/acme/free-model:free/free | free | score 20.00 is below the category floor 40.00 |
| Go Free<br><code>acme/go-free</code> | opencode-go/go-free/go | subscription | no artificial\_analysis\_intelligence\_index score; category floor is 26.55 |
| Go Free<br><code>acme/go-free</code> | opencode-go/go-free/go | subscription | no artificial\_analysis\_intelligence\_index score; category floor is 40.00 |
| Go Model<br><code>acme/go-model</code> | openrouter/acme/go-model/openrouter | payg | effective blended $0.0584/1M is above the ceiling $0.0037/1M |
| Acme: OpenRouter Only<br><code>acme/or-only</code> | openrouter/acme/or-only/openrouter | payg | effective blended $0.0877/1M is above the ceiling $0.0037/1M |
| Acme: OpenRouter Only<br><code>acme/or-only</code> | openrouter/acme/or-only/openrouter | payg | score 35.00 is below the category floor 40.00 |
| Tier Model<br><code>acme/tier-model</code> | opencode-go/tier-model/go | subscription | no artificial\_analysis\_intelligence\_index score; category floor is 26.55 |
| Tier Model<br><code>acme/tier-model</code> | opencode-go/tier-model/go | subscription | no artificial\_analysis\_intelligence\_index score; category floor is 40.00 |

### Reference-only offers

| Provider | Offer | Reason |
|---|---|---|
| opencode-go | opencode-go/opencode-go/go-model/reference | dedicated adapter &quot;opencode-go&quot; is authoritative for provider &quot;opencode-go&quot; |
| opencode | opencode/opencode/paid-model/reference | offer is not eligible for its configured funding path |
| openrouter | openrouter/openrouter/acme/go-model/reference | dedicated adapter &quot;openrouter&quot; is authoritative for provider &quot;openrouter&quot; |
| other | other/other/unfunded/reference | no configured funding source covers provider &quot;other&quot; |

## Methodology

cleverfit is an advisory analysis tool. It does not route requests, choose a model per request, call a model provider, or change any agent configuration.

Pricing:

- All prices are USD per 1M tokens. The blended price is computed from the configured workload shares (10.0% input, 2.0% output, 87.0% cache read, 1.0% cache write); no provider-published blend is assumed.
- Funding order: free → subscription → payg. Priority applies only after a candidate meets the category's capability and eligibility criteria. Categories that opt out of funding ranking (Almost-frontier) use funding class as eligibility only there — it is not a ranking key in those categories.
- Funding coverage: free covers \[opencode, openrouter\]; go = opencode-go (subscription, plan go, $10.00/month); openrouter = openrouter (payg, 5.50% fee). Free covers OpenCode Console (opencode) and OpenRouter, not OpenCode Go; Go included models are subscription:go.
- Pay-as-you-go: effective = list × (1 + fee / 100). Subscription: allocated rate = list × plan price / per-model monthly allowance; the plan outlay is shown separately and is not an incremental bill.
- Allowance consumption is labeled exclusive use: the share of a shared monthly allowance this model would consume if it were the only paid model. Category picks are never summed into a portfolio.
- Missing cache-read prices use the configured "fraction" policy (10.00% of input); missing cache-write prices use "input". Estimated prices are flagged with the direction of the estimate.
- Context tiers are selected from the profile's context p95. Time-of-day multipliers default to the base price unless the profile carries a peak share; the peak factor is shown when one exists.
- Relative ceilings use the frontier's published list-price blend by default. Ranking still prefers free and already-paid subscription offers by funding order, except in Almost-frontier, which rank by their selection strategy first.

Ranking:

- Within a category, eligible candidates from every funding class are pooled and ranked together: funding order first (free, then subscription, then pay-as-you-go as configured), then effective blended price, then the category selection strategy, then model id, reasoning variant, and offer id. One ranked entry per (model, reasoning variant) at the shared offer price, using its representative offer by funding order and price; each reasoning variant is ranked as its own entry. Batch offers are never category representatives: the representative is the best non-batch offer, and a (model, reasoning variant) with only batch offers has no ranked or near-miss entry. Tie-breaks are deterministic. Categories that opt out of funding ranking (Almost-frontier) instead rank by the category selection strategy first — for best_score and best_score_under_ceiling, score descending, then effective blended price, then speed — then model id, reasoning variant, and offer id; funding class is not a ranking key there and their representative offer is the lowest effective price.
- Models failing exactly one criterion are listed as near misses (one criterion short), ordered by relative shortfall on the failing dimension — score, price, speed, or context — closest first; misses with a missing value, an unavailable price, or a binary (feature/constraint) failure follow numeric misses, with score descending, then effective price, then speed as tie-breaks; a (model, reasoning variant) entry already ranked is not repeated there, with the failing dimension named.
- The same snapshots and configuration produce the same recommendations and ordering; only timestamps and output paths change.

Data:

- Catalog generated 2026-01-02T00:00:00Z with schema version 1. Source dates are shown above; stale sources fall back to their last successful snapshot.
- The Artificial Analysis free tier exposes the headline Intelligence Index and specialist indices where available. Its coding and agentic indices are null on the free tier; missing scores are recorded as unknown, never zero. The headline index is the default capability score.
- Report generation is offline over stored catalog data and makes no network requests.
- The model-landscape bubble plot (bubble-plot.svg) is generated offline from the same catalog: effective blended USD per 1M tokens for the model's selected best paid fundable offer (shared across variants; x, log scale; free offerings are excluded), headline AA Intelligence Index (y), speed (bubble area), and lab (bubble colour, per the legend). Each bubble is one model-variant; points it cannot place — including model-variants with only free fundable offers — are counted in its caption; hollow dashed bubbles have unknown speed and are not to scale. Labelled bubbles (by shortened display name with the reasoning variant in parentheses, coloured by lab) are the Pareto frontier and category leads (each category's highest-ranked plotted model-variant point); the caption states how many bubbles are labelled in total.

Privacy:

- Reports and JSON contain public catalog data and aggregate usage assumptions only. They contain no prompts, responses, messages, tool output, API keys, personal identifiers, or raw local usage rows.
- Secrets are read from environment variables named in configuration and an optional local XDG `.env`; they are never written to snapshots, reports, logs, or the repository.

## Attribution and licenses

- **Artificial Analysis** (https://artificialanalysis.ai) free Data API provides benchmark scores and performance data. Attribution to Artificial Analysis is required; this report uses that data. cleverfit is not affiliated with or endorsed by Artificial Analysis.
- **models.dev** (https://models.dev) is MIT licensed and provides provider, model, and price metadata.
- **OpenRouter** (https://openrouter.ai) public models API provides live prices and free-model availability; use is subject to OpenRouter's terms.
- **OpenCode** (https://opencode.ai) public model catalog and Go plan data provide list prices and plan allowances; use is subject to OpenCode's terms.
- Raw data remains subject to each source's terms. cleverfit stores point-in-time snapshots locally and does not redistribute proprietary data beyond what the source permits.
