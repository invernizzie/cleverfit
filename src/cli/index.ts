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
import { helpFor } from "./help";

function jsonPrint(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function loggerFor(args: CliArgs, loaded?: LoadedConfig): Logger {
  const level = args.quiet ? "error" : args.verbose ? "debug" : "info";
  const secrets = [...secretValues(process.env), ...Object.values(loaded?.secrets ?? {})];
  return new Logger({ level, secrets });
}

function requireNoExtra(args: CliArgs, allowed: number): void {
  if (args.positionals.length > allowed) {
    throw new UsageError(`Unexpected argument "${args.positionals[allowed]}".`);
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
    throw new UsageError("Usage: cleverfit usage import --opencode [--db <path>] [--profile <id>]");
  }
  requireNoExtra(args, 2);
  if (!args.opencode) {
    throw new UsageError("usage import requires --opencode");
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
      throw new UsageError(
        requestedId ? `Unknown source "${requestedId}"` : "No enabled sources to test",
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
  throw new UsageError("Usage: cleverfit sources list | cleverfit sources test [<id>]");
}

async function dispatch(args: CliArgs): Promise<number> {
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (args.help || args.command === "help" || args.command === null) {
    const helpCommand = args.command === "help" ? (args.positionals[1] ?? null) : args.command;
    process.stdout.write(`${helpFor(helpCommand)}\n`);
    return args.command === null && !args.help ? 2 : 0;
  }
  if (args.command === "init") {
    requireNoExtra(args, 1);
    return runInit(args);
  }
  if (!["refresh", "report", "check", "usage", "sources"].includes(args.command)) {
    throw new UsageError(`Unknown command "${args.command}". Run \`cleverfit --help\`.`);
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
  try {
    args = parseArgs(process.argv.slice(2));
    return await dispatch(args);
  } catch (error) {
    const exitCode = error instanceof CleverfitError ? error.exitCode : 1;
    const code = error instanceof CleverfitError ? error.code : "internal_error";
    const message = redact(errorMessage(error), secretValues(process.env));
    if (args?.json) {
      jsonPrint({ ok: false, error: { code, message } });
    } else {
      process.stderr.write(`cleverfit: ${terminalSafe(message)}\n`);
      if (args?.verbose && error instanceof Error && error.stack) {
        process.stderr.write(`${error.stack}\n`);
      }
    }
    return exitCode;
  }
}

const exitCode = await main();
process.exit(exitCode);
