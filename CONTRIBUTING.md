# Contributing

cleverfit is spec-first. Read `openspec/changes/cleverfit-v1/` for requirements and `docs/architecture/` for the design before changing behavior.

## Workflow

- Start a behavior change with `openspec new change <name>` and fill the proposal, specs, design, and tasks.
- Validate with `openspec validate`.
- Implement against the specs; add fixture-based tests. CI must not call live APIs.
- Keep the architecture docs current when a decision or interface changes.
- Use conventional commit messages.

## Adding a source adapter

1. Implement `SourceAdapter` in `src/sources/<kind>.ts` once the interface lands.
2. Add small fixtures and normalization tests.
3. Register the kind and add a `[[sources]]` example.
4. Document the source terms and attribution.

## Adding a benchmark input

Add a score file with a model reference, score name, dimension, date, and source. The category engine consumes it without core changes.

## Boundaries

- No gateway, proxy, per-request routing, or automatic model switching.
- No secrets, personal usage data, prompts, or responses in the repository or fixtures.
- No agent name as a commit co-author.

## Tests

Once the implementation lands:

```sh
bun test
bun run typecheck
bun run lint
bun run build
```

Live contract tests are opt-in and never required in CI.
