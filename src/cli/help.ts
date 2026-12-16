export interface CommandInfo {
  name: string;
  description: string;
  usage: string;
}

/** Canonical command list, in display order. Used by help text, --json help
 * output, unknown-command errors, and did-you-mean suggestions. */
export const COMMANDS: CommandInfo[] = [
  {
    name: "init",
    description: "Create a commented configuration file and print its path",
    usage: "cleverfit init [--force] [--config <path>] [--json]",
  },
  {
    name: "refresh",
    description: "Fetch enabled sources into immutable snapshots and build the catalog",
    usage: "cleverfit refresh [--offline] [--source <id>] [--json]",
  },
  {
    name: "report",
    description: "Render report.md, recommendations.json, and the change diff offline",
    usage: "cleverfit report [--profile <id>] [--output <dir>] [--no-diff] [--json]",
  },
  {
    name: "check",
    description: "Validate configuration, snapshots, sources, and coverage",
    usage: "cleverfit check [--strict] [--json]",
  },
  {
    name: "usage",
    description: "Import aggregate local OpenCode usage as a workload profile",
    usage: "cleverfit usage import --opencode [--db <path>] [--profile <id>] [--json]",
  },
  {
    name: "sources",
    description: "List configured sources, or fetch-test them without writing snapshots",
    usage: "cleverfit sources list [--json] | cleverfit sources test [<id>] [--json]",
  },
  {
    name: "help",
    description: "Show this help, or help for a command",
    usage: "cleverfit help [command] [--json]",
  },
];

export const GLOBAL_HELP = `cleverfit — benchmark-driven model economics for personal AI agent fleets

Usage:
  cleverfit <command> [options]

Commands:
  init              Create a commented configuration file and print its path
  refresh           Fetch enabled sources into immutable snapshots and build the catalog
  report            Render report.md, recommendations.json, and the change diff offline
  check             Validate configuration, snapshots, sources, and coverage
  usage import      Import aggregate local OpenCode usage as a workload profile
  sources list      List configured sources and their last known status
  sources test      Fetch source(s) and print normalized model, offer, and score counts
  help              Show this help, or help for a command

Per-command help:
  cleverfit help <command>        e.g. cleverfit help refresh
  cleverfit <command> --help      same thing, for one command or subcommand

Global options (accepted by every command):
  --config <path>   Configuration file (default: $XDG_CONFIG_HOME/cleverfit/config.yaml)
  --data-dir <path> Data directory (default: $XDG_DATA_HOME/cleverfit)
  --json            Machine-readable output on stdout
  --verbose         Debug logging on stderr
  --quiet           Errors only on stderr
  --version         Print the version
  --help            Print help

Quick start:
  cleverfit init                  Create the config file, then edit it
  cleverfit refresh               Fetch every enabled source and build the catalog
  cleverfit report                Write report.md and recommendations.json offline
  cleverfit check --strict        Verify config, snapshots, and coverage

Machine-readable output:
  Every command accepts --json. With --json, stdout is exactly one JSON object
  and logs/warnings go to stderr. Failures use the envelope
  {"ok": false, "error": {"code": "...", "message": "...", "hint": "..."}}
  where hint (when present) names the fix. --version and --help also honor
  --json: --version prints {"ok": true, "version": "..."} and --help prints an
  object with ok, command, help, and (for global help) commands.

Network, quota, and writes:
  help, --version, check, and sources list make no network requests and write
  nothing. report makes no network requests but writes report files. Only
  refresh (online) and sources test fetch sources; fetching the
  artificial-analysis source spends Artificial Analysis API quota.
  refresh --offline, --help, and --version never fetch anything.

Exit codes:
  0   Success, including a partial source failure that still produced usable output
  1   Runtime failure: no usable snapshots, all sources failed, or analysis could not run
  2   Configuration or usage error
  130 Interrupted

Picking a model for a subagent or spawned session:
  Run \`cleverfit check\` first; refresh, then \`report\`, only when stale or
  missing. Read the latest recommendations.json instead of picking from
  memory or a cached ranking. Map the task to a category by difficulty
  and volume using the report's category definitions, then take the
  ranked offer for that category, respecting its configured ranking
  (funding order, or selection-first when it opts out). Before spawning,
  verify the provider and source-native offer
  id exist in the target runtime's current model catalog — a free
  Console variant is not a paid plan model with a similar name. Record
  the pick with its evidence: category, offer, and score/speed/price
  basis. A missing score or speed is unknown, never zero; prices and
  speeds are point-in-time. Agent skill:
  https://github.com/invernizzie/cleverfit/blob/main/.opencode/skills/cleverfit-model-selection/SKILL.md

cleverfit never routes requests or changes agent configuration. report and check work
offline from stored snapshots. Secrets are read from environment variables named in
configuration and an optional $XDG_CONFIG_HOME/cleverfit/.env.`;

export const COMMAND_HELP: Record<string, string> = {
  init: `cleverfit init [--force] [--config <path>] [--json]

Create a commented config file at the XDG path (or --config) and print its path.
It never writes secrets. Existing files require --force.

Options:
  --force           Overwrite an existing config file
  --config <path>   Where to write (default: $XDG_CONFIG_HOME/cleverfit/config.yaml)
  --json            Print {"ok": true, "path": "...", "overwritten": false}

Examples:
  cleverfit init
  cleverfit init --force --config ~/.config/cleverfit/config.yaml
  cleverfit init --json

Side effects: writes only the config file. No network requests.
Next: edit the printed path, set AA_API_KEY in the environment or .env, then
run \`cleverfit refresh\`.`,
  refresh: `cleverfit refresh [--offline] [--source <id>] [--json]

Fetch every enabled source into an immutable snapshot, normalize it, and write
<data-dir>/catalog.json. Byte-identical content records the fetch without writing a
duplicate snapshot. A failed source keeps its last good snapshot and is marked stale;
the catalog is still produced. --source limits online fetching to one or more sources
(repeat the flag). --offline performs no network requests and fails when no usable
snapshot exists.

Options:
  --offline         Rebuild the catalog from stored snapshots only; no fetches
  --source <id>     Fetch only this source id (repeatable); see \`sources list\` for ids
  --json            Print catalog counts, per-source statuses, and warnings as one object

Examples:
  cleverfit refresh
  cleverfit refresh --offline --json
  cleverfit refresh --source modelsdev --source artificial-analysis

Side effects: online mode makes network requests to every enabled source and
spends Artificial Analysis API quota when that source is fetched; writes new
snapshots and catalog.json. --offline makes no network requests and spends no
quota (it still rewrites catalog.json from stored snapshots).
Exit codes: 0 when a catalog was produced (partial source failures included),
1 when no usable snapshot/source data exists, 2 for config/usage errors.
If it fails with "no usable snapshots", run \`cleverfit refresh\` online first.`,
  report: `cleverfit report [--profile <id>] [--output <dir>] [--no-diff] [--json]

Compute recommendations from the latest catalog and write report.md (with the diff
section), recommendations.json, and optionally diff.md. Makes no network requests.
--no-diff disables comparison with the previous recommendations. The profile defaults
to the config's agentic-coding workload, or $CLEVERFIT_PROFILE when set.

Options:
  --profile <id>    Workload profile id (configured workloads plus imported
                    profiles under <data-dir>/profiles/)
  --output <dir>    Report root directory (default: <data-dir>/reports)
  --no-diff         Skip the diff against the previous report
  --json            Print report paths, the top pick per category, and diff counts

Examples:
  cleverfit report
  cleverfit report --json
  cleverfit report --profile local-usage --json
  cleverfit report --output ./out --no-diff

Side effects: no network requests and no quota spent; writes a timestamped
report directory (report.md, bubble-plot.svg, recommendations.json, diff.md
when available) and updates <data-dir>/latest.json.
Exit codes: 1 when no catalog exists; run \`cleverfit refresh\` first, then retry.`,
  check: `cleverfit check [--strict] [--json]

Report configuration, source status, snapshot age, coverage, and missing scores.
Exit 0 when the catalog is usable. --strict treats stale sources and unresolved
fundable models as failures. Exit 1 when snapshots/catalog are unusable.

Options:
  --strict          Fail on stale sources and unresolved fundable models
  --json            Print the full structured result (sources, coverage,
                    warnings, failures) as one object on stdout

Examples:
  cleverfit check
  cleverfit check --strict --json

Side effects: read-only. No network requests, nothing is written, no quota spent.
Reading the result: failures[] names what to fix (for example "Run
\`cleverfit refresh\` first"); warnings[] records stale sources and missing scores.`,
  usage: `cleverfit usage import --opencode [--db <path>] [--profile <id>] [--json]

Read the OpenCode SQLite database read-only, aggregate token counts from session
columns, and write <data-dir>/profiles/<id>.json. It copies no prompts or messages.
The default profile id is local-usage. This parent command has one subcommand:
import. Run \`cleverfit help usage import\` for its options and examples.`,
  "usage import": `cleverfit usage import --opencode [--db <path>] [--profile <id>] [--json]

Read the OpenCode SQLite database read-only, aggregate token counts from session
columns, and write <data-dir>/profiles/<id>.json. It copies no prompts or messages.
The default profile id is local-usage.

Options:
  --opencode        Required; selects the OpenCode database source
  --db <path>       Database path (default: $XDG_DATA_HOME/opencode/opencode.db)
  --profile <id>    Profile id to write (default: local-usage)
  --json            Print the profile path, session count, window, and token shares

Examples:
  cleverfit usage import --opencode
  cleverfit usage import --opencode --profile local-usage --json
  cleverfit usage import --opencode --db ~/.local/share/opencode/opencode.db

Side effects: opens the database read-only; aggregates only session token
columns; writes only <data-dir>/profiles/<id>.json. No network requests.
Next: \`cleverfit report --profile <id>\` uses the imported profile.`,
  sources: `cleverfit sources list [--json]
cleverfit sources test [<id>] [--json]

list prints configured sources and their last known status (read-only, no
network). test fetches one source (or all enabled sources) and prints normalized
counts without writing snapshots. Run \`cleverfit help sources list\` or
\`cleverfit help sources test\` for details.`,
  "sources list": `cleverfit sources list [--json]

List configured sources with their kind, enabled state, last known status, and
last fetch counts, read from <data-dir>/source-status.json.

Options:
  --json            Print {"ok": true, "sources": [...]} as one object

Examples:
  cleverfit sources list
  cleverfit sources list --json

Side effects: read-only. No network requests, nothing is written, no quota spent.
Use this to find valid source ids for \`refresh --source <id>\` and
\`sources test <id>\`.`,
  "sources test": `cleverfit sources test [<id>] [--json]

Fetch one source by id (or every enabled source when no id is given), normalize
the response, and print normalized model, offer, and score counts. Writes no
snapshots and no catalog.

Options:
  --json            Print {"ok": <bool>, "results": [...]} as one object;
                    without --json, prints one JSON object per line

Examples:
  cleverfit sources test modelsdev --json
  cleverfit sources test

Side effects: makes network requests to the fetched source(s); testing
artificial-analysis spends Artificial Analysis API quota. Writes nothing.
Exit codes: 0 when every tested source normalized successfully, 1 when any
source failed (per-source errors are in the results), 2 for usage errors such
as an unknown source id (valid ids are listed in the error hint).`,
  help: `cleverfit help [command] [--json]

Show global help or help for one command or subcommand, for example
\`cleverfit help refresh\` or \`cleverfit help sources test\`. With --json, prints
an object with ok, command, subcommand (when given), and the help text; global
help also includes the commands list. Unknown topics exit 2 with a suggestion.

Examples:
  cleverfit help
  cleverfit help report
  cleverfit help sources test --json

Side effects: none. No network requests, no config is loaded, nothing is written.`,
};

/** First (usage) line of a command's help, for embedding in error hints. */
export function usageFor(command: string | null, subcommand?: string | null): string {
  if (!command) return "cleverfit <command> [options]";
  const key =
    subcommand && COMMAND_HELP[`${command} ${subcommand}`] ? `${command} ${subcommand}` : command;
  const text = COMMAND_HELP[key];
  if (text) return text.split("\n")[0] ?? `cleverfit ${command}`;
  return COMMANDS.find((entry) => entry.name === command)?.usage ?? `cleverfit ${command}`;
}

export function helpFor(command: string | null, subcommand?: string | null): string {
  if (!command) return GLOBAL_HELP;
  const key =
    subcommand && COMMAND_HELP[`${command} ${subcommand}`] ? `${command} ${subcommand}` : command;
  const help = COMMAND_HELP[key];
  if (!help) return GLOBAL_HELP;
  return `${help}\n\nRun \`cleverfit --help\` for the command list and exit codes.`;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  let curr: number[] = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? 0;
}

/** Closest candidate by edit distance (<= 2) or prefix match, else null. */
export function suggestClosest(input: string, candidates: readonly string[]): string | null {
  if (!input) return null;
  let best: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const distance = editDistance(input, candidate);
    const prefix = candidate.startsWith(input) || input.startsWith(candidate);
    const score = prefix ? Math.min(distance, 1) : distance;
    const acceptable = distance <= 2 || prefix;
    if (acceptable && score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
