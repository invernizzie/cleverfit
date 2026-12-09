import { UsageError } from "../core/errors";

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
}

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
      if (inlineValue !== null) return inlineValue;
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new UsageError(`Flag ${name} requires a value`);
      }
      index += 1;
      return next;
    };
    switch (flag) {
      case "--help":
      case "-h":
        args.help = true;
        break;
      case "--version":
        args.version = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--offline":
        args.offline = true;
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--no-diff":
        args.noDiff = true;
        break;
      case "--force":
        args.force = true;
        break;
      case "--opencode":
        args.opencode = true;
        break;
      case "--verbose":
        args.verbose = true;
        break;
      case "--quiet":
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
