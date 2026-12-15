#!/usr/bin/env bun
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../config/load";
import { defaultConfigFile, xdgDataHome } from "../config/paths";
import { secretValues } from "../config/secrets";
import { CONFIG_TEMPLATE } from "../config/template";
import type { LoadedConfig } from "../config/types";
import { checkSetup, renderCheckHuman } from "../core/check";
import { CleverfitError, ConfigError, errorMessage, UsageError } from "../core/errors";
import { Logger, redact } from "../core/logging";
import { refreshSources } from "../core/refresh";
import { generateReport } from "../core/report";
import { SnapshotStore } from "../snapshot/store";
import { getAdapter, validateSourceKinds } from "../sources/registry";
import type { FetchContext, NormalizeContext } from "../sources/types";
import { importOpenCodeUsage } from "../usage/opencode";
import { sleep as defaultSleep, terminalSafe } from "../util/text";
import { VERSION } from "../version";
import { type CliArgs, parseArgs } from "./args";
import { COMMANDS, GLOBAL_HELP, helpFor, suggestClosest, usageFor } from "./help";

function jsonPrint(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function loggerFor(args: CliArgs, loaded?: LoadedConfig): Logger {
  const level = args.quiet ? "error" : args.verbose ? "debug" : "info";
  const secrets = [...secretValues(process.env), ...Object.values(loaded?.secrets ?? {})];
  return new Logger({ level, secrets });
}

const COMMAND_NAMES = COMMANDS.map((entry) => entry.name);

const SUBCOMMANDS: Record<string, string[]> = {
  usage: ["import"],
  sources: ["list", "test"],
};

/** Flags accepted by every command, including help/version pseudo-commands. */
const GLOBAL_FLAGS = new Set([
  "--config",
  "--data-dir",
  "--json",
  "--verbose",
  "--quiet",
  "--version",
  "--help",
]);

/** Command-specific flags, keyed by top-level command. */
const COMMAND_FLAGS: Record<string, string[]> = {
  init: ["--force"],
  refresh: ["--offline", "--source"],
  report: ["--profile", "--output", "--no-diff"],
  check: ["--strict"],
  usage: ["--opencode", "--db", "--profile"],
  sources: [],
  help: [],
};

function flagOwners(flag: string): string[] {
  return Object.entries(COMMAND_FLAGS)
    .filter(([, flags]) => flags.includes(flag))
    .map(([command]) => command)
    .filter((command) => command !== "help");
}

function subcommandHint(command: string, subcommand: string | null): string {
  const subs = SUBCOMMANDS[command] ?? [];
  const suggestion = subcommand ? suggestClosest(subcommand, subs) : null;
  const lead = suggestion ? `Did you mean "${suggestion}"? ` : "";
  return `${lead}Valid subcommands for "${command}": ${subs.join(", ")}. Run \`cleverfit help ${command}\` for examples.`;
}

/**
 * Reject flags that belong to a different command instead of silently
 * ignoring them. Global flags are accepted everywhere.
 */
function validateFlagScope(args: CliArgs): void {
  const command = args.command;
  const own = command ? (COMMAND_FLAGS[command] ?? []) : [];
  for (const flag of args.flagsUsed) {
    if (GLOBAL_FLAGS.has(flag) || own.includes(flag)) continue;
    const invocation = command ?? "<command>";
    const owners = flagOwners(flag);
    const usage = usageFor(command, args.subcommand);
    const ownerHint =
      owners.length > 0
        ? `Flag ${flag} belongs to ${owners.map((owner) => `\`cleverfit ${owner}\``).join(" / ")}. `
        : "";
    throw new UsageError(
      `Flag ${flag} is not valid for "${invocation}".`,
      undefined,
      `${ownerHint}Usage: ${usage}. Run \`cleverfit help ${invocation}\` for this command's flags.`,
    );
  }
}

function requireNoExtra(args: CliArgs, allowed: number): void {
  if (args.positionals.length > allowed) {
    const usage = usageFor(args.command, args.subcommand);
    const helpTopic = args.command ? `cleverfit help ${args.command}` : "cleverfit --help";
    throw new UsageError(
      `Unexpected argument "${args.positionals[allowed]}".`,
      undefined,
      `Usage: ${usage}. Run \`${helpTopic}\` for examples.`,
    );
  }
}

function environmentConfigPath(): string | null {
  const value = process.env.CLEVERFIT_CONFIG;
  return value && value.trim() !== "" ? value : null;
}

async function runInit(args: CliArgs): Promise<number> {
  const configFile = args.configPath ?? environmentConfigPath() ?? defaultConfigFile(process.env);
  const existed = existsSync(configFile);
  if (existed && !args.force) {
    throw new ConfigError(
      `Configuration already exists at ${configFile}; use --force to overwrite it.`,
      undefined,
      "Re-run with --force to overwrite it, or edit the existing file directly. Run `cleverfit help init` for examples.",
    );
  }
  mkdirSync(resolve(configFile, ".."), { recursive: true });
  writeFileSync(configFile, CONFIG_TEMPLATE, "utf8");
  if (args.json) {
    jsonPrint({ ok: true, path: configFile, overwritten: existed });
  } else {
    process.stdout.write(`${configFile}\n`);
  }
  return 0;
}

async function runRefresh(args: CliArgs, loaded: LoadedConfig): Promise<number> {
  requireNoExtra(args, 1);
  const logger = loggerFor(args, loaded);
  const result = await refreshSources({
    loaded,
    offline: args.offline,
    sourceIds: args.sources.length > 0 ? args.sources : undefined,
    logger,
  });
  const alreadyLogged = new Set(loaded.warnings);
  for (const warning of result.warnings) {
    if (!alreadyLogged.has(warning)) logger.warn(warning);
  }
  if (args.json) {
    jsonPrint({
      ok: true,
      offline: result.offline,
      catalog: {
        generatedAt: result.catalog.generatedAt,
        schemaVersion: result.catalog.schemaVersion,
        counts: result.catalog.counts,
      },
      sources: result.statuses,
      fetchedSourceIds: result.fetchedSourceIds,
      wroteSnapshots: result.wroteSnapshots,
      warnings: result.warnings,
    });
  } else {
    process.stdout.write(
      `Catalog ${result.offline ? "(offline) " : ""}written to ${resolve(loaded.paths.dataDir, "catalog.json")} at ${result.catalog.generatedAt}\n`,
    );
    process.stdout.write(
      `${result.catalog.counts.models} models, ${result.catalog.counts.offers} offers (${result.catalog.counts.fundableOffers} fundable, ${result.catalog.counts.referenceOnlyOffers} reference-only), ${result.catalog.counts.scores} scores, ${result.catalog.counts.unresolved} unresolved.\n`,
    );
    for (const status of result.statuses) {
      process.stdout.write(
        `  ${status.sourceId}: ${status.status}${status.error ? ` (${terminalSafe(redact(status.error, Object.values(loaded.secrets)))})` : ""}\n`,
      );
    }
    if (result.wroteSnapshots.length > 0) {
      process.stdout.write(`Wrote ${result.wroteSnapshots.length} new snapshot(s).\n`);
    }
  }
  return 0;
}

async function runReport(args: CliArgs, loaded: LoadedConfig): Promise<number> {
  requireNoExtra(args, 1);
  const result = await generateReport({
    loaded,
    profileId: args.profile,
    outputDir: args.output,
    noDiff: args.noDiff,
    envDefaultProfile: process.env.CLEVERFIT_PROFILE,
  });
  const picks = result.recommendations.categories.map((category) => {
    const pick = category.ranked[0] ?? null;
    return {
      id: category.id,
      name: category.name,
      pick: pick
        ? {
            modelId: pick.modelId,
            modelName: pick.modelName,
            score: pick.score,
            effectiveBlendedUsdPer1m: pick.price.effective.blended,
            fundingClass: pick.fundingClass,
            fundingSourceId: pick.fundingSourceId,
            allowanceConsumption: pick.allowanceConsumption,
          }
        : null,
      ranked: category.ranked.length,
      qualifying: category.qualifyingCount,
    };
  });
  if (args.json) {
    jsonPrint({
      ok: true,
      reportDir: result.reportDir,
      reportPath: result.reportPath,
      bubblePlotPath: result.bubblePlotPath,
      recommendationsPath: result.recommendationsPath,
      diffPath: result.diffPath,
      generatedAt: result.recommendations.generatedAt,
      profile: result.profile.id,
      categories: picks,
      diff: {
        available: result.diff.available,
        additions: result.diff.additions.length,
        removals: result.diff.removals.length,
        rankingMoves: result.diff.rankingMoves.length,
        priceChanges: result.diff.priceChanges.length,
        scoreChanges: result.diff.scoreChanges.length,
        allowanceChanges: result.diff.allowanceChanges.length,
        thresholdChanges: result.diff.thresholdChanges.length,
        sourceChanges: result.diff.sourceChanges.length,
      },
    });
  } else {
    process.stdout.write(`Report: ${result.reportPath}\n`);
    process.stdout.write(`Plot:   ${result.bubblePlotPath}\n`);
    if (result.recommendationsPath) {
      process.stdout.write(`JSON:   ${result.recommendationsPath}\n`);
    }
    if (result.diffPath) process.stdout.write(`Diff:   ${result.diffPath}\n`);
    process.stdout.write(`Profile: ${result.profile.id} (${result.profile.provenance})\n`);
    for (const pick of picks) {
      process.stdout.write(
        pick.pick
          ? `  ${terminalSafe(pick.name)}: ${terminalSafe(pick.pick.modelName)} (score ${pick.pick.score?.toFixed(2) ?? "unscored"}, $${pick.pick.effectiveBlendedUsdPer1m.toFixed(4)}/1M)\n`
          : `  ${terminalSafe(pick.name)}: no qualifying model\n`,
      );
    }
    process.stdout.write(
      result.diff.available
        ? `Diff: ${result.diff.additions.length} additions, ${result.diff.removals.length} removals, ${result.diff.rankingMoves.length} ranking moves, ${result.diff.priceChanges.length} price changes.\n`
        : `Diff: ${result.diff.reason ?? "unavailable"}.\n`,
    );
  }
  return 0;
}

async function runCheck(args: CliArgs, loaded: LoadedConfig): Promise<number> {
  requireNoExtra(args, 1);
  const result = checkSetup(loaded, args.strict);
  if (args.json) {
    jsonPrint({ ...result, ok: result.ok });
  } else {
    process.stdout.write(renderCheckHuman(result));
  }
  return result.exitCode;
}

async function runUsage(args: CliArgs, loaded: LoadedConfig): Promise<number> {
  if (args.subcommand !== "import") {
    throw new UsageError(
      args.subcommand === null
        ? `Missing subcommand for "usage".`
        : `Unknown subcommand "${args.subcommand}" for "usage".`,
      undefined,
      `${subcommandHint("usage", args.subcommand)} Usage: ${usageFor("usage", "import")}.`,
    );
  }
  requireNoExtra(args, 2);
  if (!args.opencode) {
    throw new UsageError(
      "usage import requires --opencode.",
      undefined,
      `Usage: ${usageFor("usage", "import")}. Example: cleverfit usage import --opencode --json.`,
    );
  }
  const profileId = args.profile ?? "local-usage";
  const dbPath =
    args.db ??
    resolve(xdgDataHome(process.env), "opencode", process.env.OPENCODE_DB_FILE ?? "opencode.db");
  const result = importOpenCodeUsage({
    dbPath,
    dataDir: loaded.paths.dataDir,
    profileId,
  });
  if (args.json) {
    jsonPrint({ ok: true, ...result });
  } else {
    process.stdout.write(`Wrote local workload profile: ${result.profilePath}\n`);
    process.stdout.write(
      `Sessions: ${result.sessions}; window ${result.windowFrom} to ${result.windowTo}\n`,
    );
    process.stdout.write(
      `Monthly tokens: ${result.monthly.inputTokens} input, ${result.monthly.outputTokens} output, ${result.monthly.cacheReadTokens} cache read, ${result.monthly.cacheWriteTokens} cache write.\n`,
    );
    process.stdout.write(
      `Shares: input ${(result.shares.input * 100).toFixed(2)}%, output ${(result.shares.output * 100).toFixed(2)}%, cache read ${(result.shares.cacheRead * 100).toFixed(2)}%, cache write ${(result.shares.cacheWrite * 100).toFixed(2)}%. No prompts or messages were read.\n`,
    );
  }
  return 0;
}

async function runSources(args: CliArgs, loaded: LoadedConfig): Promise<number> {
  if (args.subcommand === "list") {
    requireNoExtra(args, 2);
    const statuses = new SnapshotStore(loaded.paths.dataDir).readStatuses();
    const rows = loaded.config.sources.map((source) => {
      const status = statuses[source.id];
      return {
        id: source.id,
        kind: source.kind,
        enabled: source.enabled,
        status: source.enabled ? (status?.status ?? "never fetched") : "disabled",
        lastSuccessAt: status?.lastSuccessAt ?? null,
        lastAttemptAt: status?.lastAttemptAt ?? null,
        snapshot: status?.snapshot ?? null,
        error: status?.error ?? null,
        modelCount: status?.modelCount ?? null,
        offerCount: status?.offerCount ?? null,
        scoreCount: status?.scoreCount ?? null,
      };
    });
    if (args.json) {
      jsonPrint({ ok: true, sources: rows });
    } else {
      process.stdout.write(
        "| Source | Kind | Enabled | Status | Last success | Models | Offers | Scores |\n",
      );
      process.stdout.write("|---|---|---|---|---|---:|---:|---:|\n");
      for (const row of rows) {
        process.stdout.write(
          `| ${row.id} | ${row.kind} | ${row.enabled ? "yes" : "no"} | ${row.status} | ${row.lastSuccessAt ?? "never"} | ${row.modelCount ?? "—"} | ${row.offerCount ?? "—"} | ${row.scoreCount ?? "—"} |\n`,
        );
      }
    }
    return 0;
  }
  if (args.subcommand === "test") {
    requireNoExtra(args, 3);
    validateSourceKinds(loaded.config);
    const requestedId = args.positionals[2] ?? null;
    const candidates = requestedId
      ? loaded.config.sources.filter((source) => source.id === requestedId)
      : loaded.config.sources.filter((source) => source.enabled);
    if (candidates.length === 0) {
      const configured = loaded.config.sources.map((source) => source.id);
      throw new UsageError(
        requestedId ? `Unknown source "${requestedId}".` : "No enabled sources to test.",
        undefined,
        requestedId
          ? `Configured sources: ${configured.join(", ") || "none"}. Run \`cleverfit sources list --json\` to see status, or omit the id to test all enabled sources.`
          : `Configured sources: ${configured.join(", ") || "none"}. Enable a source in the config file (see \`cleverfit sources list --json\`), then retry.`,
      );
    }
    const results: Array<Record<string, unknown>> = [];
    let failed = false;
    const clock = () => new Date();
    for (const source of candidates) {
      const adapter = getAdapter(source.kind);
      if (!adapter) {
        results.push({ id: source.id, ok: false, error: `Unknown kind "${source.kind}"` });
        failed = true;
        continue;
      }
      const apiKey = source.apiKeyEnv ? loaded.secrets[source.apiKeyEnv] : undefined;
      if (source.apiKeyEnv && !apiKey) {
        results.push({
          id: source.id,
          ok: false,
          error: `${source.apiKeyEnv} is not set`,
        });
        failed = true;
        continue;
      }
      const fetchCtx: FetchContext = {
        url: source.url ?? "",
        timeoutMs: loaded.config.network.timeoutMs,
        retries: loaded.config.network.retries,
        userAgent: loaded.config.network.userAgent.replace("{version}", VERSION),
        apiKey,
        clock,
        sleepImpl: defaultSleep,
      };
      try {
        const snapshot = await adapter.fetch(fetchCtx);
        const normalizeCtx: NormalizeContext = {
          sourceId: source.id,
          sourceKind: source.kind,
          fetchedAt: snapshot.fetchedAt,
          config: loaded.config,
          secrets: loaded.secrets,
        };
        const data = await adapter.normalize(snapshot, normalizeCtx);
        results.push({
          id: source.id,
          ok: true,
          fetchedAt: snapshot.fetchedAt,
          models: data.models.length,
          offers: data.offers.length,
          scores: data.scores.length,
          warnings: data.warnings.length,
        });
      } catch (error) {
        failed = true;
        results.push({
          id: source.id,
          ok: false,
          error: redact(errorMessage(error), Object.values(loaded.secrets)),
        });
      }
    }
    if (args.json) {
      jsonPrint({ ok: !failed, results });
    } else {
      for (const result of results) {
        process.stdout.write(JSON.stringify(result));
        process.stdout.write("\n");
      }
    }
    return failed ? 1 : 0;
  }
  throw new UsageError(
    args.subcommand === null
      ? `Missing subcommand for "sources".`
      : `Unknown subcommand "${args.subcommand}" for "sources".`,
    undefined,
    `${subcommandHint("sources", args.subcommand)} Usage: ${usageFor("sources")}.`,
  );
}

function unknownHelpTopic(topic: string): UsageError {
  const suggestion = suggestClosest(topic, COMMAND_NAMES);
  return new UsageError(
    `Unknown help topic "${topic}".`,
    undefined,
    `${suggestion ? `Did you mean "${suggestion}"? ` : ""}Valid commands: ${COMMAND_NAMES.join(", ")}. Run \`cleverfit --help\`.`,
  );
}

function unknownSubHelpTopic(command: string, subcommand: string): UsageError {
  const subs = SUBCOMMANDS[command] ?? [];
  return new UsageError(
    `Unknown help topic "${command} ${subcommand}".`,
    undefined,
    subs.length > 0
      ? subcommandHint(command, subcommand)
      : `"${command}" has no subcommands. Usage: ${usageFor(command)}.`,
  );
}

/** Resolve which help text a help/version-style invocation asked for. Help
 * paths are resolved before any config load, fetch, or write. */
function resolveHelpTopic(args: CliArgs): { command: string | null; subcommand: string | null } {
  if (args.command === "help") {
    const topic = args.positionals[1] ?? null;
    const sub = args.positionals[2] ?? null;
    if (topic === null) return { command: null, subcommand: null };
    if (!COMMAND_NAMES.includes(topic)) throw unknownHelpTopic(topic);
    if (sub !== null && !(SUBCOMMANDS[topic] ?? []).includes(sub)) {
      throw unknownSubHelpTopic(topic, sub);
    }
    if (args.positionals.length > 3) {
      throw new UsageError(
        `Unexpected argument "${args.positionals[3]}".`,
        undefined,
        `Usage: ${usageFor(topic, sub)}.`,
      );
    }
    return { command: topic, subcommand: sub };
  }
  const topic = args.command;
  if (topic === null) return { command: null, subcommand: null };
  if (!COMMAND_NAMES.includes(topic)) throw unknownHelpTopic(topic);
  const subs = SUBCOMMANDS[topic] ?? [];
  if (subs.length > 0) {
    const sub = args.subcommand;
    if (sub !== null && !subs.includes(sub)) throw unknownSubHelpTopic(topic, sub);
    return { command: topic, subcommand: sub };
  }
  if (args.subcommand !== null && topic !== "help") {
    throw unknownSubHelpTopic(topic, args.subcommand);
  }
  return { command: topic, subcommand: null };
}

function printHelp(args: CliArgs, command: string | null, subcommand: string | null): number {
  const text = helpFor(command, subcommand);
  if (args.json) {
    jsonPrint({
      ok: true,
      command,
      ...(subcommand ? { subcommand } : {}),
      help: text,
      ...(command === null ? { commands: COMMANDS } : {}),
    });
  } else {
    process.stdout.write(`${text}\n`);
  }
  return 0;
}

async function dispatch(args: CliArgs): Promise<number> {
  if (args.version) {
    if (args.json) {
      jsonPrint({ ok: true, version: VERSION });
    } else {
      process.stdout.write(`${VERSION}\n`);
    }
    return 0;
  }
  if (args.help || args.command === "help" || args.command === null) {
    if (args.command === null && !args.help) {
      if (args.json) {
        throw new UsageError(
          "No command given.",
          undefined,
          `Valid commands: ${COMMAND_NAMES.join(", ")}. Run \`cleverfit --help\` for examples.`,
        );
      }
      process.stdout.write(`${GLOBAL_HELP}\n`);
      return 2;
    }
    const topic = resolveHelpTopic(args);
    return printHelp(args, topic.command, topic.subcommand);
  }
  if (!COMMAND_NAMES.includes(args.command)) {
    const suggestion = args.command ? suggestClosest(args.command, COMMAND_NAMES) : null;
    throw new UsageError(
      `Unknown command "${args.command}".`,
      undefined,
      `${suggestion ? `Did you mean "${suggestion}"? ` : ""}Valid commands: ${COMMAND_NAMES.join(", ")}. Run \`cleverfit --help\` for examples.`,
    );
  }
  validateFlagScope(args);
  if (args.command === "init") {
    requireNoExtra(args, 1);
    return runInit(args);
  }
  const envConfigPath = process.env.CLEVERFIT_CONFIG?.trim() ? process.env.CLEVERFIT_CONFIG : null;
  const explicitConfigPath = args.configPath ?? envConfigPath;
  const loaded = loadConfig({
    configPath: args.configPath,
    dataDir: args.dataDir,
    requireFile: explicitConfigPath !== null,
  });
  const logger = loggerFor(args, loaded);
  for (const warning of loaded.warnings) logger.warn(warning);
  switch (args.command) {
    case "refresh":
      return runRefresh(args, loaded);
    case "report":
      return runReport(args, loaded);
    case "check":
      return runCheck(args, loaded);
    case "usage":
      return runUsage(args, loaded);
    case "sources":
      return runSources(args, loaded);
    default:
      throw new UsageError(`Unknown command "${args.command}"`);
  }
}

async function main(): Promise<number> {
  process.on("SIGINT", () => {
    process.exit(130);
  });
  let args: CliArgs | null = null;
  // --json may be present even when flag parsing itself fails (args stays
  // null then), so scan the raw argv. Stop at `--`: after it, tokens are
  // positionals, not flags.
  let argvWantsJson = false;
  for (const token of process.argv.slice(2)) {
    if (token === "--") break;
    if (token === "--json" || token.startsWith("--json=")) argvWantsJson = true;
  }
  try {
    args = parseArgs(process.argv.slice(2));
    return await dispatch(args);
  } catch (error) {
    const exitCode = error instanceof CleverfitError ? error.exitCode : 1;
    const code = error instanceof CleverfitError ? error.code : "internal_error";
    const hint = error instanceof CleverfitError ? error.hint : undefined;
    const message = redact(errorMessage(error), secretValues(process.env));
    if (args?.json ?? argvWantsJson) {
      jsonPrint({ ok: false, error: { code, message, ...(hint ? { hint } : {}) } });
    } else {
      process.stderr.write(`cleverfit: ${terminalSafe(message)}\n`);
      if (hint) {
        process.stderr.write(`Hint: ${terminalSafe(hint)}\n`);
      }
      if (args?.verbose && error instanceof Error && error.stack) {
        process.stderr.write(`${error.stack}\n`);
      }
    }
    return exitCode;
  }
}

const exitCode = await main();
process.exit(exitCode);
