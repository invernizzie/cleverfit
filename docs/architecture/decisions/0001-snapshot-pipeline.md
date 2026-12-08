# ADR 0001: Snapshot pipeline, not live queries

**Status:** accepted
**Date:** 2026-12-08

## Context

The tool refreshes every few weeks. A run must be comparable with the previous run, and a source outage must not produce a different answer. Tests must run without third-party network access.

## Decision

Every refresh writes an immutable raw snapshot per source. Analysis runs against the normalized catalog built from those snapshots. `report` never fetches. `refresh --offline` exists for reproducibility.

## Consequences

- A run can be replayed and audited.
- A source failure degrades to the last successful snapshot, marked stale.
- The data directory grows with snapshots; a retention command can be added later.
- The report must show source dates so stale data is visible.

## Alternatives considered

- **Live query on every run.** Simpler, but no reliable diff, slower, and dependent on the network. Rejected.
- **Database of record.** Overkill for a local CLI; snapshots plus a catalog are enough.
