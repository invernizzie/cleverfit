# Pricing model

The pricing engine turns list prices and funding terms into effective prices and allowance consumption. It is the part most likely to be subtly wrong, so it favors explicit inputs and visible provenance over convenience.

## Units and scope

- All prices are USD per 1M tokens.
- Token classes: input, output, cache read, cache write.
- A price may vary by context size and time of day.
- A funding source may add a fee or define a plan and allowance.
- The engine does not convert currencies and does not infer missing values.

## Funding hierarchy

The configured order defaults to:

1. `free` — a $0 offer.
2. `subscription` — included quota on a paid plan.
3. `payg` — pay-as-you-go credit.

Priority is applied **after** capability and eligibility. A free model that cannot do the job does not win. Within a funding class, offers are ranked by the category rule (usually score first, then effective price, then speed). If the same model is available through a subscription and through PAYG, the subscription offer is favored because the plan is already paid; PAYG would add a charge.

The hierarchy is a preference, not a claim that a subscription token is free. A subscription token consumes a finite allowance, which the report shows. In the shipped configuration the `free` source covers the OpenCode Console provider (`opencode`) and OpenRouter, not `opencode-go`. Go included models are `subscription:go` offers with a monthly allowance.

## Pay-as-you-go

```text
effective = list * (1 + feePercent / 100)
```

`feePercent` is a property of the funding source. For OpenRouter credit it defaults to 5.5% and is configurable because provider terms change. A fee of 0 leaves the list price unchanged.

## Subscription

A subscription has a plan price, a period, and an allowance. The default allowance shape is **per-model monthly USD**: the source publishes how many list-price dollars of each model the plan includes.

```text
effective = list * planPrice / monthlyAllowance
allowanceConsumption = monthlyListUsage(profile) / monthlyAllowance
```

- `monthlyListUsage` is the list-price cost of one month of the selected workload profile for that model, including cache classes.
- A consumption value above 1.0 means the subscription alone cannot carry that model at that volume. The report flags it.
- If the allowance is missing or zero, the subscription price is **unavailable**, not zero.
- Allowances are read for the selected plan from the source or manual config. One plan's allowance is never derived from another by a uniform multiplier. OpenCode Go publishes a different per-model allowance on each plan. On 2026-12-08 the live `go` plan values ranged from $10 to $200 per model; `go-plus` ranged from $40 to $400 and `go-teams` from $15 to $205, both with different per-model shapes. Three models had no published allowance. cleverfit reads the selected plan's value for each model and emits one offer per configured subscription plan; a missing allowance makes that offer's effective price unavailable.
- `allowanceConsumption` is **exclusive use**: the share of the monthly allowance the model would consume if it were the only paid model used that month. The report labels it that way.
- A shared allowance is not summed across alternative recommendations. The workhorse and almost-frontier picks are alternatives, not a simultaneous portfolio. A portfolio view needs an explicit usage plan and is out of scope for v1.

Worked example: DeepSeek V4.1 Flash lists at $0.15 input / $0.60 output with a $100 monthly allowance on a $10 plan.

```text
effective input  = 0.15 * 10 / 100 = $0.015 / 1M
effective output = 0.60 * 10 / 100 = $0.060 / 1M
```

If one month of the profile costs $24.79 at list prices, consumption is 24.79 / 100 = 0.2479, or about 25% of the allowance, if that model were the only paid model.

### Allocated rate versus plan outlay

The subscription formula produces an **allocated effective rate** for comparing models inside a plan. It is not an incremental bill. The plan outlay is the fixed monthly price ($10 for Go, $40 for Go Plus, and so on). The report shows both:

- **Plan outlay:** fixed monthly cost.
- **Allocated rate:** list price x plan price / allowance, used for model comparison.
- **Exclusive-use consumption:** the share of the allowance one model would take.

This distinction matters because a per-token effective price of $0.015 does not mean the user is billed $0.015 per token; it means that is the model's share of a prepaid plan. The report says so explicitly.

## Workload blending

```text
blended = inputShare * inputPrice
        + outputShare * outputPrice
        + cacheReadShare * cacheReadPrice
        + cacheWriteShare * cacheWritePrice
```

Shares come from the selected workload profile and must sum to 1. The default `agentic-coding` profile is cache-heavy because real agent traffic is: long stable prefixes, repeated context, and relatively little output. The blend is always computed by cleverfit from the configured shares; a provider-published blended price is never required or assumed.

Each built-in profile carries a documented **example** monthly volume (the default `agentic-coding` example is 10M input, 2M output, 87M cache read, and 1M cache write tokens per month). This is a generic illustration, not a claim about any person's usage. `usage import` replaces it with the user's own aggregate profile.

The profile is an assumption. The report names it, shows its shares and monthly volume, and states whether it came from config, a built-in example, or a local usage import.

## Cache prices

Cache reads usually cost less than fresh input, and cache writes often cost more. The model treats all four classes explicitly.

When a source omits a cache price:

- The offer's cache cost is marked `unknown`.
- The engine applies the configured fallback policy per class:
  - `fraction` (default for cache reads): use a configured fraction of the input price. The default fraction is 0.10, the most common cache-read/input ratio observed in the free Artificial Analysis data (median 0.10; mode 0.10 across 364 models with both prices on 2026-12-08).
  - `input` (default for cache writes): use the input price. Cache writes often cost at or above input, so input is the conservative fallback.
  - `exclude`: drop the offer from cost-ranked categories and list it in coverage.
  - `manual`: use a configured value.
- The report labels the resulting price as an estimate, shows the fallback used, and states the direction of the error. The input price is a poor proxy for cache reads; the 10% fraction is closer to typical cached-input pricing but can still be wrong for a specific provider.

A missing cache write price is common; Go's DeepSeek V4.1 Flash publishes cache read but not cache write. The fallback is applied per class, so one missing class does not discard the known one.

## Context tiers

Some models charge more above a context threshold. The profile carries a `contextP95`. The engine selects the matching tier and reports both the base and selected tier prices. If the profile has no context assumption, the base tier is used and the report says so.

## Time multipliers

Some providers charge more or less by time of day. The offer carries optional conditions and factors. The default calculation uses the base price. A profile may carry a `timeMix` (for example, the share of usage in peak hours), in which case the engine computes a weighted factor. The report always shows the peak factor when one exists, so a reader can see the range.

## Fees and taxes

- Gateway or credit fees belong to the funding source unless a provider-specific fee is declared on the offer.
- The engine does not model taxes, currency conversion, or invoicing.
- A fee is shown as a line item in the price explanation.

## Price explanation

Every effective price can be rendered as a sentence with its inputs:

> DeepSeek V4.1 Flash on Go: list $0.15 input, plan $10/month, allowance $100/month, effective $0.015/1M; workload 87% cache reads, 10% input, 2% output, 1% cache writes; blended $0.021/1M; allowance consumption 25%.

This explanation is the contract between the pricing engine and the report. If the report cannot render it, the engine is missing provenance.

## Monthly cost and allowance

When the profile includes monthly volumes, the engine computes:

- Monthly list-price cost per offer.
- Monthly effective cost per funding source.
- Allowance consumption for subscription offers.
- A funding-plan total: how much of the month fits in free, subscription, and pay-as-you-go.

The total is an estimate, not a bill. The report labels it as such and shows the assumptions.

## Edge cases

| Case | Behavior |
|---|---|
| Free offer with missing price | Treated as $0 only when the source marks it free; otherwise unavailable |
| Subscription with no allowance | Effective price unavailable; offer listed but not cost-ranked |
| Cache write price missing | Fallback policy applies; flagged |
| Context above the largest tier | Use the largest tier and flag the assumption |
| Negative or non-finite price | Configuration/source error; offer excluded with a coverage entry |
| Mixed currencies | Rejected; no conversion |
| Same model, different prices per gateway | Separate offers; the report shows both |
| Plan price changed | Config change; diff shows the new value |

## What this model does not do

- It does not predict future prices or allowances.
- It does not model promotional credits as a recurring funding source; a credit is a payg balance with a fee.
- It does not decide which workload a person will run. The profile is an input.
- It does not route or switch models. It prices and recommends.
