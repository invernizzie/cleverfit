# ADR 0003: Adapters at the source boundary

**Status:** accepted
**Date:** 2026-12-08

## Context

Sources differ in schema, identity, price units, allowance fields, and terms. The pricing and category logic should not know those differences. New sources and subscriptions must be addable without rewriting the core.

## Decision

Each source implements a `SourceAdapter` that fetches a raw snapshot and normalizes it into shared model, offer, price, and score shapes. The core consumes only normalized data. Manual config entries use the same shapes with `provenance: "manual"`.

For a provider with a dedicated adapter, that adapter is authoritative for offers. A general catalog such as models.dev supplies metadata and identifiers only. The catalog marks an offer fundable only when a configured funding source covers its provider; everything else is reference-only and excluded from category ranking.

## Consequences

- Source-specific quirks stay in one place.
- Pricing and category tests use fixtures, not live APIs.
- A new source requires an adapter, fixtures, tests, and a config block; no core changes.
- The normalized shape becomes a stable contract and needs versioning.
- A 10,000-model catalog does not flood the category population; the fundable set stays small and intentional.
- The frontier defaults to fundable models, so an inaccessible benchmark leader cannot set an impossible price ceiling.

## Alternatives considered

- **One parser with source branches.** Grows into an unmaintainable switch statement.
- **Let each source drive the report.** Couples presentation to source quirks and prevents comparison.
