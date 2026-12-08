# ADR 0002: Analysis engine, not a gateway

**Status:** accepted
**Date:** 2026-12-08

## Context

Router.com, OpenRouter Auto, and similar products choose a model per request. The product requirement is different: a periodic, benchmark-driven category list with manual task-to-model selection. Building a gateway would add latency, failover, streaming, caching, and spend-control scope that the product does not need.

## Decision

cleverfit never sits in the request path. It fetches public data, computes effective prices and categories, and emits a report and JSON. It does not proxy, route, call model providers, or change agent configuration.

## Consequences

- The scope stays small enough to test and maintain.
- The output is advisory; the human remains the router.
- The tool can complement a gateway rather than compete with it.
- Runtime features such as failover and spend controls remain out of scope.

## Alternatives considered

- **Gateway.** Much larger surface and a different product. Rejected.
- **Per-request routing library.** Would require a runtime integration and does not serve the category-list requirement.
