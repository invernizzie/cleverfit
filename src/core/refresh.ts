import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadBenchmarkFiles } from "../catalog/benchmarks";
import { buildCatalog, type CatalogSourceInput } from "../catalog/build";
import type { LoadedConfig } from "../config/types";
import { SnapshotStore } from "../snapshot/store";
import { getAdapter, validateSourceKinds } from "../sources/registry";
import type { FetchContext, NormalizeContext } from "../sources/types";
import type { Catalog, NormalizedSourceData, RawSnapshot, SourceStatus } from "../types";
import { sleep as defaultSleep, nowIso } from "../util/text";
import { ConfigError, errorMessage, RuntimeError } from "./errors";
import { type Logger, redact, silentLogger } from "./logging";

export interface RefreshOptions {
  loaded: LoadedConfig;
  offline?: boolean;
  sourceIds?: string[];
  logger?: Logger;
  clock?: () => Date;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface RefreshResult {
  catalog: Catalog;
  statuses: SourceStatus[];
  warnings: string[];
  offline: boolean;
  fetchedSourceIds: string[];
  wroteSnapshots: string[];
}

function syntheticManualSnapshot(now: string): RawSnapshot {
  return {
    schemaVersion: 1,
    sourceId: "manual",
    url: "config://manual",
    fetchedAt: now,
    contentHash: "sha256:manual",
    contentType: "application/json",
    body: { manual: true },
  };
}

function statusForSnapshot(
  sourceId: string,
  snapshot: RawSnapshot,
  stored: SourceStatus | undefined,
): SourceStatus {
  return {
    sourceId,
    status: stored?.status === "stale" ? "stale" : "ok",
    lastSuccessAt: stored?.lastSuccessAt ?? snapshot.fetchedAt,
    lastAttemptAt: stored?.lastAttemptAt ?? snapshot.fetchedAt,
    snapshot: stored?.snapshot ?? null,
    contentHash: snapshot.contentHash,
    error: null,
    modelCount: stored?.modelCount,
    offerCount: stored?.offerCount,
    scoreCount: stored?.scoreCount,
    notes: stored?.notes,
  };
}

export async function refreshSources(options: RefreshOptions): Promise<RefreshResult> {
  const { loaded } = options;
  const logger = options.logger ?? silentLogger();
  const clock = options.clock ?? (() => new Date());
  const offline = options.offline ?? false;
  const store = new SnapshotStore(loaded.paths.dataDir);
  const warnings = [...loaded.warnings];

  validateSourceKinds(loaded.config);

  const enabled = loaded.config.sources.filter((source) => source.enabled);
  if (enabled.length === 0) {
    warnings.push("No sources are enabled; the catalog will be empty.");
  }
  const requested = options.sourceIds ?? null;
  if (requested) {
    for (const id of requested) {
      if (!enabled.some((source) => source.id === id)) {
        throw new ConfigError(
          `Unknown or disabled source "${id}".`,
          undefined,
          `Enabled sources: ${enabled.map((source) => source.id).join(", ") || "none"}. Run \`cleverfit sources list --json\` to see configured sources and their status.`,
        );
      }
    }
  }
  const shouldFetch = (sourceId: string) => (requested ? requested.includes(sourceId) : true);
  const storedStatuses = store.readStatuses();
  const sourceInputs: CatalogSourceInput[] = [];
  const fetchedSourceIds: string[] = [];
  const wroteSnapshots: string[] = [];
  let usableSnapshots = 0;
  let readableSources = 0;

  for (const source of enabled) {
    const adapter = getAdapter(source.kind);
    if (!adapter)
      throw new ConfigError(`Unknown source kind "${source.kind}" for source "${source.id}"`);
    const isManual = source.kind === "manual";
    const normalizeCtx: NormalizeContext = {
      sourceId: source.id,
      sourceKind: source.kind,
      fetchedAt: nowIso(clock),
      config: loaded.config,
      secrets: loaded.secrets,
      logger,
    };

    let snapshot: RawSnapshot | null = null;
    let status: SourceStatus;

    if (isManual) {
      snapshot = syntheticManualSnapshot(nowIso(clock));
      status = {
        sourceId: source.id,
        status: "ok",
        lastSuccessAt: snapshot.fetchedAt,
        lastAttemptAt: snapshot.fetchedAt,
        snapshot: null,
        contentHash: null,
        error: null,
        notes: ["Manual configuration source; no network fetch."],
      };
    } else if (offline) {
      snapshot = store.loadLatest(source.id);
      if (!snapshot) {
        status = {
          sourceId: source.id,
          status: storedStatuses[source.id]?.status ?? "failed",
          lastSuccessAt: storedStatuses[source.id]?.lastSuccessAt ?? null,
          lastAttemptAt: storedStatuses[source.id]?.lastAttemptAt ?? null,
          snapshot: null,
          contentHash: null,
          error: "No usable snapshot for offline refresh",
          modelCount: storedStatuses[source.id]?.modelCount,
          offerCount: storedStatuses[source.id]?.offerCount,
          scoreCount: storedStatuses[source.id]?.scoreCount,
        };
        warnings.push(`No snapshot for source "${source.id}" in offline mode.`);
        sourceInputs.push({
          sourceId: source.id,
          sourceKind: source.kind,
          status,
          data: emptyData(),
        });
        continue;
      }
      usableSnapshots += 1;
      status = statusForSnapshot(source.id, snapshot, storedStatuses[source.id]);
    } else if (!shouldFetch(source.id)) {
      snapshot = store.loadLatest(source.id);
      if (!snapshot) {
        status = {
          sourceId: source.id,
          status: storedStatuses[source.id]?.status ?? "failed",
          lastSuccessAt: storedStatuses[source.id]?.lastSuccessAt ?? null,
          lastAttemptAt: storedStatuses[source.id]?.lastAttemptAt ?? null,
          snapshot: null,
          contentHash: null,
          error: "Not refreshed in this run and no previous snapshot exists",
        };
        warnings.push(`Source "${source.id}" was not refreshed and has no previous snapshot.`);
        sourceInputs.push({
          sourceId: source.id,
          sourceKind: source.kind,
          status,
          data: emptyData(),
        });
        continue;
      }
      status = statusForSnapshot(source.id, snapshot, storedStatuses[source.id]);
    } else {
      const apiKey = source.apiKeyEnv ? loaded.secrets[source.apiKeyEnv] : undefined;
      if (source.apiKeyEnv && !apiKey) {
        status = store.recordSkipped(source.id, `${source.apiKeyEnv} is not set`);
        warnings.push(
          `${source.apiKeyEnv} is not set; source "${source.id}" was skipped${storedStatuses[source.id]?.snapshot ? " and its last snapshot will be used as stale data" : ""}.`,
        );
        snapshot = store.loadLatest(source.id);
        if (snapshot) {
          status = { ...status, status: "stale", error: `${source.apiKeyEnv} is not set` };
          usableSnapshots += 1;
        } else {
          sourceInputs.push({
            sourceId: source.id,
            sourceKind: source.kind,
            status,
            data: emptyData(),
          });
          continue;
        }
      } else {
        const fetchCtx: FetchContext = {
          url: source.url ?? "",
          timeoutMs: loaded.config.network.timeoutMs,
          retries: loaded.config.network.retries,
          userAgent: loaded.config.network.userAgent.replace("{version}", "0.1.0"),
          fetchImpl: options.fetchImpl,
          sleepImpl: options.sleepImpl ?? defaultSleep,
          apiKey,
          logger,
          clock,
        };
        try {
          const fetched = await adapter.fetch(fetchCtx);
          const data = await adapter.normalize(fetched, {
            ...normalizeCtx,
            fetchedAt: fetched.fetchedAt,
          });
          const saved = store.save(source.id, {
            sourceId: source.id,
            url: fetched.url,
            fetchedAt: fetched.fetchedAt,
            contentType: fetched.contentType,
            body: fetched.body,
            rawText: fetched.rawText ?? JSON.stringify(fetched.body),
          });
          fetchedSourceIds.push(source.id);
          if (saved.wrote) wroteSnapshots.push(saved.path);
          store.updateCounts(source.id, {
            modelCount: data.models.length,
            offerCount: data.offers.length,
            scoreCount: data.scores.length,
          });
          status = {
            ...saved.status,
            modelCount: data.models.length,
            offerCount: data.offers.length,
            scoreCount: data.scores.length,
          };
          usableSnapshots += 1;
          readableSources += 1;
          if (!isManual && isDataEmpty(data)) {
            warnings.push(
              `Source "${source.id}" returned a successful but empty catalog; no models, offers, or scores were normalized.`,
            );
          }
          sourceInputs.push({ sourceId: source.id, sourceKind: source.kind, status, data });
          logger.info(
            `Refreshed ${source.id}: ${data.models.length} models, ${data.offers.length} offers, ${data.scores.length} scores${saved.wrote ? "" : " (content unchanged; no duplicate snapshot)"}.`,
          );
          continue;
        } catch (error) {
          const message = redact(errorMessage(error), Object.values(loaded.secrets));
          status = store.recordFailure(source.id, message, nowIso(clock));
          warnings.push(`Source "${source.id}" failed: ${message}`);
          logger.warn(`Source "${source.id}" failed: ${message}`);
          snapshot = store.loadLatest(source.id);
          if (snapshot) {
            status = {
              ...status,
              status: "stale",
              lastSuccessAt: status.lastSuccessAt ?? snapshot.fetchedAt,
            };
            usableSnapshots += 1;
          } else {
            sourceInputs.push({
              sourceId: source.id,
              sourceKind: source.kind,
              status,
              data: emptyData(),
            });
            continue;
          }
        }
      }
    }

    if (!snapshot) {
      sourceInputs.push({
        sourceId: source.id,
        sourceKind: source.kind,
        status,
        data: emptyData(),
      });
      continue;
    }
    try {
      const data = await adapter.normalize(snapshot, {
        ...normalizeCtx,
        fetchedAt: snapshot.fetchedAt,
      });
      status = {
        ...status,
        modelCount: data.models.length,
        offerCount: data.offers.length,
        scoreCount: data.scores.length,
      };
      store.updateCounts(source.id, {
        modelCount: data.models.length,
        offerCount: data.offers.length,
        scoreCount: data.scores.length,
      });
      readableSources += 1;
      if (!isManual && isDataEmpty(data)) {
        warnings.push(
          `Source "${source.id}" returned a successful but empty catalog; no models, offers, or scores were normalized.`,
        );
      }
      sourceInputs.push({ sourceId: source.id, sourceKind: source.kind, status, data });
      if (!isManual && offline) {
        logger.info(
          `Loaded ${source.id} snapshot from ${snapshot.fetchedAt} (${data.models.length} models, ${data.offers.length} offers, ${data.scores.length} scores).`,
        );
      }
    } catch (error) {
      const message = redact(errorMessage(error), Object.values(loaded.secrets));
      warnings.push(`Could not normalize stored snapshot for "${source.id}": ${message}`);
      status = { ...status, status: "failed", error: message };
      if (!isManual) store.recordFailure(source.id, message, nowIso(clock));
      sourceInputs.push({
        sourceId: source.id,
        sourceKind: source.kind,
        status,
        data: emptyData(),
      });
    }
  }

  if (offline && usableSnapshots === 0) {
    throw new RuntimeError(
      `refresh --offline found no usable snapshots under ${loaded.paths.dataDir}; run \`cleverfit refresh\` online first.`,
    );
  }
  const hasAnyData = sourceInputs.some((input) => !isDataEmpty(input.data));
  const manualSourceIds = enabled
    .filter((source) => source.kind === "manual")
    .map((source) => source.id);
  if (!hasAnyData && manualSourceIds.length > 0) {
    for (const sourceId of manualSourceIds) {
      warnings.push(
        `Source "${sourceId}" returned a successful but empty catalog; no models, offers, or scores were configured.`,
      );
    }
  }
  if (!offline && readableSources === 0) {
    throw new RuntimeError(
      enabled.length === 0
        ? "No sources are enabled and no catalog could be produced."
        : "No source was readable; no usable catalog could be produced.",
    );
  }

  const benchmarkDir = loaded.paths.configFile
    ? resolve(loaded.paths.configFile, "..")
    : process.cwd();
  const benchmarkResult = loadBenchmarkFiles(loaded.config, benchmarkDir, nowIso(clock));
  const built = buildCatalog({
    config: loaded.config,
    sources: sourceInputs,
    generatedAt: nowIso(clock),
    benchmarkScores: benchmarkResult.scores,
    benchmarkWarnings: benchmarkResult.warnings,
  });

  await writeCatalog(loaded.paths.dataDir, built.catalog);
  const statuses = sourceInputs.map((input) => input.status);
  return {
    catalog: built.catalog,
    statuses,
    warnings,
    offline,
    fetchedSourceIds,
    wroteSnapshots,
  };
}

function emptyData(): NormalizedSourceData {
  return { models: [], offers: [], scores: [], warnings: [] };
}

function isDataEmpty(data: NormalizedSourceData): boolean {
  return data.models.length === 0 && data.offers.length === 0 && data.scores.length === 0;
}

async function writeCatalog(dataDir: string, catalog: Catalog): Promise<void> {
  const path = resolve(dataDir, "catalog.json");
  mkdirSync(dirname(path), { recursive: true });
  await Bun.write(path, `${JSON.stringify(catalog)}\n`);
}
