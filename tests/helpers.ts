import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { defaultConfig } from "../src/config/defaults";
import type { CleverfitConfig, LoadedConfig } from "../src/config/types";
import { refreshSources } from "../src/core/refresh";
import { generateReport } from "../src/core/report";
import { SnapshotStore } from "../src/snapshot/store";
import type { Catalog, RawSnapshot } from "../src/types";

export const FIXTURES = resolve(import.meta.dir, "fixtures");

export function fixturePath(...parts: string[]): string {
  return resolve(FIXTURES, ...parts);
}

export function readFixtureText(...parts: string[]): string {
  return readFileSync(fixturePath(...parts), "utf8");
}

export function readFixtureJson(...parts: string[]): unknown {
  return JSON.parse(readFixtureText(...parts));
}

export function tempDir(label = "test"): string {
  return mkdtempSync(resolve(tmpdir(), `cleverfit-${label}-`));
}

export function writeFileAt(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

export function fixedClock(iso = "2026-01-02T00:00:00Z"): () => Date {
  return () => new Date(iso);
}

export function testConfig(
  overrides: (config: CleverfitConfig) => void = () => {},
): CleverfitConfig {
  const config = defaultConfig();
  // Fixture catalogs have no google/gemini-4-neon; tests opt into a pin explicitly.
  config.catalog.frontierModel = null;
  config.coverage.maxItemsPerSection = 25;
  config.calibration.examples = {
    free: "best-free",
    workhorse: ["acme/go-model"],
    almost_frontier: ["acme/go-model"],
  };
  overrides(config);
  return config;
}

export function loadedFor(
  config: CleverfitConfig,
  dataDir: string,
  options: { secrets?: Record<string, string>; configFile?: string | null } = {},
): LoadedConfig {
  return {
    config,
    paths: {
      configFile: options.configFile ?? null,
      configDir: options.configFile ? dirname(options.configFile) : process.cwd(),
      envFile: resolve(dataDir, ".env"),
      dataDir,
      outputDir: resolve(dataDir, "reports"),
    },
    warnings: [],
    secrets: options.secrets ?? {},
    configFileLoaded: options.configFile !== undefined && options.configFile !== null,
    envFileLoaded: false,
  };
}

const FIXTURE_FETCHED_AT = "2026-01-02T00:00:00Z";

export function installSnapshot(
  dataDir: string,
  sourceId: string,
  body: unknown,
  fetchedAt = FIXTURE_FETCHED_AT,
): string {
  const relative = `snapshots/${sourceId}/${fetchedAt.replace(/[:.]/g, "-")}-test.json`;
  const snapshot: RawSnapshot = {
    schemaVersion: 1,
    sourceId,
    url: `fixture://${sourceId}`,
    fetchedAt,
    contentHash: `sha256:fixture-${sourceId}`,
    contentType: "application/json",
    body,
  };
  writeFileAt(resolve(dataDir, relative), `${JSON.stringify(snapshot)}\n`);
  return relative;
}

export function installAllFixtures(dataDir: string, fetchedAt = FIXTURE_FETCHED_AT): void {
  installSnapshot(dataDir, "modelsdev", readFixtureJson("modelsdev", "api.json"), fetchedAt);
  installSnapshot(dataDir, "openrouter", readFixtureJson("openrouter", "models.json"), fetchedAt);
  installSnapshot(dataDir, "opencode-go", readFixtureJson("opencode-go", "models.json"), fetchedAt);
  installSnapshot(
    dataDir,
    "artificial-analysis",
    {
      pages: [
        readFixtureJson("artificial-analysis", "page1.json"),
        readFixtureJson("artificial-analysis", "page2.json"),
      ],
      pageCount: 2,
    },
    fetchedAt,
  );
}

export interface FixtureRun {
  dataDir: string;
  loaded: LoadedConfig;
  catalog: Catalog;
}

export async function buildFixtureCatalog(
  config: CleverfitConfig = testConfig(),
  dataDir = tempDir("catalog"),
): Promise<FixtureRun> {
  installAllFixtures(dataDir);
  const loaded = loadedFor(config, dataDir);
  const clock = fixedClock();
  const result = await refreshSources({ loaded, offline: true, clock });
  return { dataDir, loaded, catalog: result.catalog };
}

export async function buildFixtureReport(
  config: CleverfitConfig = testConfig(),
  dataDir = tempDir("report"),
  generatedAt = "2026-01-02T00:00:00Z",
  secrets: Record<string, string> = {},
) {
  installAllFixtures(dataDir);
  const loaded = loadedFor(config, dataDir, { secrets });
  const clock = fixedClock(generatedAt);
  await refreshSources({ loaded, offline: true, clock });
  const result = await generateReport({ loaded, clock, noDiff: true });
  return { ...result, dataDir, loaded };
}

export function readCatalogFile(dataDir: string): Catalog {
  return JSON.parse(readFileSync(resolve(dataDir, "catalog.json"), "utf8")) as Catalog;
}

export function readRecommendations(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function snapshotFiles(dataDir: string, sourceId: string): string[] {
  const store = new SnapshotStore(dataDir);
  const status = store.readStatuses()[sourceId];
  if (!status?.snapshot) return [];
  return [status.snapshot];
}
