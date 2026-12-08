# cleverfit (working name)

Benchmark-driven model economics for personal AI agent fleets.

**Status:** specification stage. The requirements and architecture are complete; implementation has not started. The working name will change before a stable release.

cleverfit answers one recurring question: given the models you can reach right now, which model is the best choice in each capability category? It refreshes public catalogs, benchmark scores, subscription allowances, and credit prices, then emits a ranked report and a diff against the previous run.

It is not a gateway, proxy, or router. It does not sit in the request path, choose a model per request, or change an agent's configuration. Task-to-model selection stays a human decision.

## What it does

- Fetches models.dev, OpenRouter, OpenCode Go, and Artificial Analysis data into reproducible snapshots.
- Prices free, subscription, and pay-as-you-go funding, including cache reads and monthly allowances.
- Assigns benchmark-driven categories from a configurable category list; the defaults are free, workhorse, and almost-frontier.
- Keeps the complete user-editable configuration in plain TOML with stable keys, so an agent can read and edit it directly.
- Emits Markdown, versioned JSON, and a change diff with coverage and attribution.

## Funding order

Free models first, then included subscription quota, then pay-as-you-go credit. The order is visible and configurable.

## Data sources and attribution

- [models.dev](https://models.dev) (MIT) for provider and model metadata and prices.
- [OpenRouter](https://openrouter.ai) public models API for live prices and free models.
- [OpenCode](https://opencode.ai) public models API for list prices and plan allowances.
- [Artificial Analysis](https://artificialanalysis.ai) free Data API for benchmark scores and performance. It requires a free API key and attribution to artificialanalysis.ai.

Personal subscription terms, plan prices, API keys, and usage data are local. They never enter this repository or the reports.

## Requirements and architecture

- Requirements: `openspec/changes/cleverfit-v1/` (OpenSpec change proposal and specs).
- Architecture: `docs/architecture/` (overview, data model, pricing, categories, interfaces, ADRs).

## Contributing

See `CONTRIBUTING.md`. The project is spec-first: behavior changes start as an OpenSpec change.

## License

MIT. See `LICENSE` and `NOTICE`.
