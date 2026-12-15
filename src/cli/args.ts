import { UsageError } from "../core/errors";
import { suggestClosest } from "./help";

export interface CliArgs {
  command: string | null;
  subcommand: string | null;
  positionals: string[];
  configPath: string | null;
  dataDir: string | null;
  profile: string | null;
  output: string | null;
  sources: string[];
  db: string | null;
  json: boolean;
  offline: boolean;
  strict: boolean;
  noDiff: boolean;
  force: boolean;
  opencode: boolean;
  verbose: boolean;
  quiet: boolean;
  help: boolean;
  version: boolean;
  /** Canonical flag names actually present, in order (e.g. "--offline"). */
  flagsUsed: string[];
}

/** Metavars for flags that take a value, used in requires-a-value errors. */
const VALUE_METAVARS: Record<string, string> = {
  "--config": "<path>",
  "--data-dir": "<path>",
  "--profile": "<id>",
  "--output": "<dir>",
  "--source": "<id>",
  "--db": "<path>",
};

const BOOLEAN_FLAGS = [
  "--help",
  "-h",
  "--version",
  "--json",
  "--offline",
  "--strict",
  "--no-diff",
  "--force",
  "--opencode",
  "--verbose",
  "--quiet",
];

const ALL_FLAGS = [...BOOLEAN_FLAGS, ...Object.keys(VALUE_METAVARS)];

function emptyArgs(): CliArgs {
  return {
    command: null,
    subcommand: null,
    positionals: [],
    configPath: null,
    dataDir: null,
    profile: null,
    output: null,
    sources: [],
    db: null,
    json: false,
    offline: false,
    strict: false,
    noDiff: false,
    force: false,
    opencode: false,
    verbose: false,
    quiet: false,
    help: false,
    version: false,
    flagsUsed: [],
  };
}

export function parseArgs(argv: string[]): CliArgs {
  const args = emptyArgs();
  const positional: string[] = [];
  let stopFlags = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) continue;
    if (stopFlags) {
      positional.push(token);
      continue;
    }
    if (token === "--") {
      stopFlags = true;
      continue;
    }
    if (!token.startsWith("-")) {
      positional.push(token);
      continue;
    }
    const equals = token.indexOf("=");
    const flag = equals >= 0 ? token.slice(0, equals) : token;
    const inlineValue = equals >= 0 ? token.slice(equals + 1) : null;
    const valueFor = (name: string): string => {
      const metavar = VALUE_METAVARS[name] ?? "<value>";
      const missing = () =>
        new UsageError(
          `Flag ${name} requires a value.`,
          undefined,
          `Pass a value, for example: ${name} ${metavar}. Run \`cleverfit --help\` for all flags.`,
        );
      if (inlineValue !== null) {
        if (inlineValue.trim() === "") throw missing();
        return inlineValue;
      }
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw missing();
      }
      index += 1;
      return next;
    };
    const noValue = (name: string): void => {
      if (inlineValue !== null) {
        throw new UsageError(
          `Flag ${name} does not take a value.`,
          undefined,
          `Run \`${name}\` on its own, or run \`cleverfit --help\` for all flags.`,
        );
      }
    };
    if (!ALL_FLAGS.includes(flag)) {
      const suggestion = suggestClosest(flag, ALL_FLAGS);
      throw new UsageError(
        `Unknown flag "${flag}".`,
        undefined,
        suggestion
          ? `Did you mean "${suggestion}"? Valid flags: ${ALL_FLAGS.join(", ")}. Run \`cleverfit --help\` for details.`
          : `Valid flags: ${ALL_FLAGS.join(", ")}. Run \`cleverfit --help\` for details.`,
      );
    }
    args.flagsUsed.push(flag === "-h" ? "--help" : flag);
    switch (flag) {
      case "--help":
      case "-h":
        noValue(flag);
        args.help = true;
        break;
      case "--version":
        noValue(flag);
        args.version = true;
        break;
      case "--json":
        noValue(flag);
        args.json = true;
        break;
      case "--offline":
        noValue(flag);
        args.offline = true;
        break;
      case "--strict":
        noValue(flag);
        args.strict = true;
        break;
      case "--no-diff":
        noValue(flag);
        args.noDiff = true;
        break;
      case "--force":
        noValue(flag);
        args.force = true;
        break;
      case "--opencode":
        noValue(flag);
        args.opencode = true;
        break;
      case "--verbose":
        noValue(flag);
        args.verbose = true;
        break;
      case "--quiet":
        noValue(flag);
        args.quiet = true;
        break;
      case "--config":
        args.configPath = valueFor(flag);
        break;
      case "--data-dir":
        args.dataDir = valueFor(flag);
        break;
      case "--profile":
        args.profile = valueFor(flag);
        break;
      case "--output":
        args.output = valueFor(flag);
        break;
      case "--source":
        args.sources.push(valueFor(flag));
        break;
      case "--db":
        args.db = valueFor(flag);
        break;
      default:
        throw new UsageError(`Unknown flag "${flag}". Run \`cleverfit --help\`.`);
    }
  }
  args.positionals = positional;
  args.command = positional[0] ?? null;
  args.subcommand = positional[1] ?? null;
  return args;
}
