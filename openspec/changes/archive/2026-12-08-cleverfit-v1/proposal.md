## Why

Keeping a personal agent fleet on cost-effective models is a recurring research task: new models appear, prices move, subscription allowances change, and free categories rotate. Doing this by hand every few weeks is slow and drifts. Existing routers solve a different problem: they choose a model per request at runtime and cannot see free models, subscription allowances, or credit balances as funding sources. What is missing is a small, reproducible analysis tool that refreshes the economics of the models a person can actually reach.

## What Changes

- Add a new public open-source CLI, `cleverfit`, implemented in Bun and TypeScript.
- Add snapshot-based catalog ingestion for public model sources: models.dev, OpenRouter, OpenCode Go, Artificial Analysis, and a manual config source.
- Add funding-aware pricing: free, subscription quota, and pay-as-you-go, with cache-aware workload costs and allowance math.
- Distinguish fundable offers from reference-only catalog entries; use the dedicated adapter for each funded provider.
- Add benchmark-driven capability categories with a configurable category list: name, capability criteria, and economics criteria. The default set is free, workhorse, and almost-frontier, derived from benchmark scores and price ceilings anchored to the frontier's published list price.
- Apply funding-class-first selection within each category: free, then subscription, then pay-as-you-go, with alternatives shown from the other classes.
- Add Markdown, JSON, and diff outputs with coverage, provenance, and attribution.
- Add an agent-editable plain-YAML configuration surface with XDG-aware defaults and environment-only secrets. The complete user-editable setting surface lives in the file; there is no hidden settings store.
- Add OpenSpec requirements and durable architecture documentation.
- Explicitly exclude any gateway, proxy, per-request routing, or automatic task-to-model assignment.

## Capabilities

### New Capabilities

- `catalog-ingestion`: fetch public catalogs into immutable snapshots, normalize them, and resolve model identity across providers.
- `funding-pricing`: compute effective prices and allowance consumption under free, subscription, and pay-as-you-go funding.
- `category-selection`: assign benchmark-driven capability categories and recommend models with evidence.
- `reporting`: produce Markdown, JSON, and change-diff outputs with coverage and attribution.
- `cli-config`: define the command surface, configuration precedence, secret handling, offline operation, and diagnostics.

### Modified Capabilities

None. This is a greenfield project with no existing specs.

## Impact

- New repository: `invernizzie/cleverfit` (public, MIT).
- Runtime: Bun + TypeScript; CLI plus importable library; no runtime integration with OpenCode, Firstmate, or any agent.
- Data sources: public HTTP APIs with documented terms; Artificial Analysis requires a free API key and attribution.
- Privacy: no prompts, responses, or personal usage data are uploaded or committed; local usage import is optional and stays local.
- Delivery: direct pull requests with CI; no publication to npm in the first release unless separately approved.
