# Contributing

cleverfit is spec-first. Read `openspec/specs/` for the current requirements, `openspec/changes/archive/` for completed changes, and `docs/architecture/` for the design before changing behavior.

## Workflow

- Start a behavior change with `openspec new change <name>` and fill the proposal, specs, design, and tasks.
- Validate with `openspec validate`.
- Implement against the specs and add fixture-based tests. CI must not call live APIs.
- Keep the architecture docs current when a decision or interface changes.
- Use conventional commit messages.

## Local checks

```sh
bun install
bun run typecheck
bun run lint
bun test
bun run build
```

Live contract tests are opt-in and never required in CI:

```sh
CLEVERFIT_LIVE=1 AA_API_KEY=... bun run test:live
```

## Adding a source adapter

1. Implement `SourceAdapter` in `src/sources/<kind>.ts`.
2. Add small fixtures under `tests/fixtures/<kind>/` and normalization tests.
3. Register the kind in `src/sources/registry.ts`.
4. Add a `sources` entry to `config.example.yaml` and regenerate `src/config/template.ts`.
5. Document the source terms and attribution in `docs/architecture/README.md` or `docs/sources.md`.

No pricing, category, or report core changes are needed.

## Adding a benchmark input

Add a `benchmarks` entry with a JSON file containing model_id, score, and optional score_name, dimension, speed, and fetched_at. The category engine reads it through the configured `score_name`.

## Regenerating the init template

`src/config/template.ts` is generated from `config.example.yaml`. After editing the example:

```sh
python3 - <<'PY'
import json
text = open("config.example.yaml").read()
open("src/config/template.ts", "w").write(
    "// Generated from config.example.yaml; a contract test keeps them identical.\n"
    "export const CONFIG_TEMPLATE = " + json.dumps(text) + ";\n"
)
PY
```

The configuration contract test fails when the two files differ.

## Boundaries

- No gateway, proxy, per-request routing, or automatic model switching.
- No secrets, personal usage data, prompts, or responses in the repository, fixtures, snapshots, or reports.
- No agent name as a commit co-author.
