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

Global options:
  --config <path>   Configuration file (default: $XDG_CONFIG_HOME/cleverfit/config.yaml)
  --data-dir <path> Data directory (default: $XDG_DATA_HOME/cleverfit)
  --json            Machine-readable output on stdout
  --verbose         Debug logging on stderr
  --quiet           Errors only on stderr
  --version         Print the version
  --help            Print help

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
  init: `cleverfit init [--force] [--config <path>]

Create a commented config file at the XDG path (or --config) and print its path.
It never writes secrets. Existing files require --force.`,
  refresh: `cleverfit refresh [--offline] [--source <id>] [--json]

Fetch every enabled source into an immutable snapshot, normalize it, and write
<data-dir>/catalog.json. Byte-identical content records the fetch without writing a
duplicate snapshot. A failed source keeps its last good snapshot and is marked stale;
the catalog is still produced. --source limits online fetching to one or more sources.
--offline performs no network requests and fails when no usable snapshot exists.`,
  report: `cleverfit report [--profile <id>] [--output <dir>] [--no-diff] [--json]

Compute recommendations from the latest catalog and write report.md (with the diff
section), recommendations.json, and optionally diff.md. Makes no network requests.
--no-diff disables comparison with the previous recommendations.`,
  check: `cleverfit check [--strict] [--json]

Report configuration, source status, snapshot age, coverage, and missing scores.
Exit 0 when the catalog is usable. --strict treats stale sources and unresolved
fundable models as failures. Exit 1 when snapshots/catalog are unusable.`,
  usage: `cleverfit usage import --opencode [--db <path>] [--profile <id>] [--json]

Read the OpenCode SQLite database read-only, aggregate token counts from session
columns, and write <data-dir>/profiles/<id>.json. It copies no prompts or messages.
The default profile id is local-usage.`,
  sources: `cleverfit sources list [--json]
cleverfit sources test [<id>] [--json]

list prints configured sources and their last known status.
test fetches one source (or all enabled sources) and prints normalized counts without
writing snapshots.`,
  help: `cleverfit help [command]

Show global help or help for one command.`,
};

export function helpFor(command: string | null): string {
  if (!command) return GLOBAL_HELP;
  const help = COMMAND_HELP[command];
  if (!help) return GLOBAL_HELP;
  return `${help}\n\nRun \`cleverfit --help\` for the command list and exit codes.`;
}
