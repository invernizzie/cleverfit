# ADR 0004: User data lives outside the repository

**Status:** accepted
**Date:** 2026-12-08

## Context

The project is public. A user's subscriptions, plan prices, allowances, API keys, and usage profile are personal data. They must not enter the repository, snapshots, reports, or logs.

## Decision

- The repository contains `config.example.toml` with placeholders only.
- Real configuration lives at `$XDG_CONFIG_HOME/cleverfit/config.toml`.
- Secrets come from environment variables named in config; an optional `$XDG_CONFIG_HOME/cleverfit/.env` is a local convenience.
- Snapshots, catalogs, reports, and imported usage profiles live under `$XDG_DATA_HOME/cleverfit` (or a configured data directory).
- Logs redact secrets and authorization headers.

## Consequences

- The public repo is safe to share and contribute to.
- The tool works for any subscription mix without code changes.
- A user must create a local config; `init` scaffolds it.
- Usage import is optional and never leaves the machine.

## Alternatives considered

- **Commit a personal config.** Leaks plan terms and invites mistakes; rejected.
- **Store keys in config.** Higher risk and harder to rotate; rejected.
