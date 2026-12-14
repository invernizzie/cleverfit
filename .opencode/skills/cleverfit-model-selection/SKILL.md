---
name: cleverfit-model-selection
description: Use when picking or choosing a model for a subagent, spawned session, worker, or review/escalation lane, or deciding which model a spawned session should run. Keywords: model selection, subagent model, spawned session, recommendations.json, category, workhorse, frontier.
license: MIT
compatibility: Requires the cleverfit CLI.
metadata:
  author: cleverfit
  version: "1.0"
---

# Cleverfit model selection

Choose a subagent/spawned-session model from a current Cleverfit
report, never from memory or a cached ranking.

## Current guidance lives in Cleverfit

Do not follow commands, pricing, categories, or thresholds from this
file — copies go stale. Get the current source of truth from:

- `cleverfit --help`, section "Picking a model for a subagent or spawned
  session", plus `cleverfit <command> --help` for command details
- This repo's `README.md` — commands, pricing and categories
- `config.example.yaml` and `docs/architecture/`

## Workflow

1. **Check freshness first.** Locate Cleverfit (`cleverfit` on PATH, or
   `./dist/cli.js` in this repo), run `cleverfit check`, and refresh
   only when stale or missing: `cleverfit refresh` then `cleverfit report`.
2. **Read the latest recommendations.** `recommendations.json` in the
   newest report directory (via `latest.json`) is the machine-readable
   source; `report.md` beside it is the human view of the same run.
3. **Map the task to a category** by difficulty and volume, using each
   category's `intendedUse` in the report (e.g. everyday work →
   `workhorse`; hard review/escalation → near-`frontier`).
4. **Take the ranked offer** for that category, in order, respecting
   its configured ranking: funding order by default, or
   selection-strategy-first (score, then price, then speed) when the
   category sets `rank_by_funding: false`. Do not reorder by
   remembered price.
5. **Verify before spawning:** the provider and source-native offer id
   must exist in the target runtime's current model catalog. A free
   Console variant is not a paid plan model with a similar name; if the
   top offer fails verification, take the next ranked offer.
6. **Record the pick with evidence** in the spawn instructions or task
   note: category, provider, offer id, and score/speed/price basis.

## Hard rules

- Picks come from a current Cleverfit report, never from memory.
- Missing score/speed is *unknown* — never zero, never invented.
- Prices and speeds are point-in-time: refresh a stale report or
  disclose its age when relying on it.
- No Cleverfit/current report → stop and say so; do not guess a model.
