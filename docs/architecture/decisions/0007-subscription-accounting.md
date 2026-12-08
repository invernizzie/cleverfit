# ADR 0007: Subscription accounting is allocated and exclusive-use

**Status:** accepted
**Date:** 2026-12-08

## Context

OpenCode Go is a flat monthly plan with a shared allowance. Each model's published `monthly_usage` describes how much list-price usage the plan covers **if that model were the only model used**. The plan outlay is fixed, but a per-token effective rate is useful for comparing models inside the plan. Treating the allocated rate as an incremental bill, or summing the consumption of alternative category picks, would misstate the cost.

## Decision

- The pricing engine computes an **allocated effective rate**: list price × plan price ÷ monthly allowance.
- It computes **exclusive-use allowance consumption**: monthly list usage ÷ monthly allowance, labeled as if the model were the only paid model.
- The report shows the **plan outlay** separately from the allocated rate and never presents the allocated rate as an incremental bill.
- The report does not sum alternative category picks into a shared-allowance portfolio. A portfolio view requires an explicit usage plan and is out of scope for v1.
- Allowances are read per selected plan. One plan's allowance is never derived from another by a uniform multiplier.

## Consequences

- The report is honest about a prepaid plan: a low allocated rate is a share of a fixed cost, not a new charge.
- Users can compare models inside a plan without overcommitting the shared allowance.
- A future portfolio planner can be added without changing the per-offer math.
- The "months of allowance" figure is clearly exclusive-use, not a combined forecast.

## Alternatives considered

- **Show only the plan price.** Removes the ability to compare models inside the plan.
- **Sum all category picks.** Wrong because the picks are alternatives, not simultaneous usage.
- **Treat the allocated rate as the bill.** Misleads the user into double-counting a prepaid plan.
