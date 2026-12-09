# ADR 0005: Exact and alias identity matching only

**Status:** accepted
**Date:** 2026-12-08

## Context

The same model appears under different ids across models.dev, OpenRouter, OpenCode Go, and Artificial Analysis. Fuzzy name matching can merge different models or split the same one. A wrong merge corrupts prices and categories.

## Decision

Merge only on an exact configured alias or an exact canonical identifier. Canonical ids are compared case-insensitively for grouping, and the preferred display id is preserved. Names are never fuzzy-matched. Keep every provider-specific offer separate. Report everything else as unresolved in coverage; never silently merge a fuzzy candidate. A user resolves ambiguity by adding an alias.

## Consequences

- The catalog is conservative and auditable.
- New models may appear in coverage until an alias or adapter mapping is added.
- The coverage section becomes a first-class maintenance surface.
- No silent corruption from name similarity.

## Alternatives considered

- **Automatic fuzzy merge.** Cheap, but a single wrong merge silently prices the wrong model. Rejected.
- **Manual catalog only.** Too much upkeep and defeats automation.
