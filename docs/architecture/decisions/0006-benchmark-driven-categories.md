# ADR 0006: Benchmark-driven categories with visible, configurable thresholds

**Status:** accepted
**Date:** 2026-12-08

> **Superseded in part (2026-12-14):** Within a category, funding classes are pooled into one ranked list ordered by funding order (free, then subscription, then pay-as-you-go) rather than the first eligible class supplying the pick; there is no selected class, and models failing exactly one criterion are near misses rather than other-class alternatives. The frontier benchmark is also pinned by default to Gemini 4 Neon (`catalog.frontier_model`) rather than always being the highest-scoring model. A category may additionally set `rank_by_funding: false` (the almost-frontier default): funding classes then stay an eligibility allow-list, ranking is by selection strategy (score, then price, then speed), representatives are the lowest-priced non-batch offers. Near misses in every category are closeness-ranked by relative shortfall on the failing dimension. Batch offers are never category representatives in any category. The rest of this decision stands.

## Context

The product needs three capability categories: free, workhorse, and almost-frontier. A fixed list of model names would rot. Pure price ranking would pick weak models. Pure benchmark ranking would ignore cost.

## Decision

Derive categories from a benchmark score and a price ceiling. The frontier is the highest-scoring model with a fundable offer. Almost-frontier means within a score delta of the frontier at a fraction of its **published list price**. Workhorse means a score floor plus a speed floor plus an absolute or relative price ceiling. Free means $0. Within a category, funding classes are tried in order: free, subscription, pay-as-you-go; the first eligible class supplies the pick, and the others supply alternatives. All thresholds are configuration, shown in every report and changed visibly in the diff.

## Consequences

- The rules are inspectable and adjustable.
- Defaults need calibration against real examples.
- A missing score means an unranked model, not a guessed one.
- Dimension-specific scoring can be added without changing the engine.
- A free model at the capability floor can beat a stronger paid model. That is the stated preference; alternatives make the tradeoff visible.
- A subscription-included offer is favored over paying again through PAYG for the same model.
- Relative ceilings stay meaningful because the subscription discount is not baked into the frontier price anchor.

## Alternatives considered

- **Fixed model list.** Rots within weeks.
- **Score-only ranking.** Ignores the cost objective.
- **Price-only ranking.** Picks models that cannot do the work.
