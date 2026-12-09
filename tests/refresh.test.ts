import { describe, expect, test } from "bun:test";
import { RuntimeError } from "../src/core/errors";
import { refreshSources } from "../src/core/refresh";
import {
  fixedClock,
  installSnapshot,
  loadedFor,
  readFixtureJson,
  tempDir,
  testConfig,
} from "./helpers";

function modelsDevResponse(): Response {
  return new Response(JSON.stringify(readFixtureJson("modelsdev", "api.json")), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function onlyModelsDev(config = testConfig()) {
  config.sources = config.sources.filter(
    (source) => source.id === "modelsdev" || source.id === "manual",
  );
  return config;
}

describe("refresh pipeline", () => {
  test("writes a catalog and records identical content without duplicate snapshots", async () => {
    const dataDir = tempDir("refresh-identical");
    const config = onlyModelsDev();
    const loaded = loadedFor(config, dataDir);
    const clock = fixedClock();
    const first = await refreshSources({
      loaded,
      clock,
      fetchImpl: (async () => modelsDevResponse()) as unknown as typeof fetch,
    });
    expect(first.catalog.models.length).toBeGreaterThan(0);
    expect(first.wroteSnapshots.length).toBe(1);
    expect(first.statuses.find((status) => status.sourceId === "modelsdev")?.status).toBe("ok");
    const second = await refreshSources({
      loaded,
      clock: fixedClock("2026-01-03T00:00:00Z"),
      fetchImpl: (async () => modelsDevResponse()) as unknown as typeof fetch,
    });
    expect(second.wroteSnapshots.length).toBe(0);
    expect(second.statuses.find((status) => status.sourceId === "modelsdev")?.lastSuccessAt).toBe(
      "2026-01-03T00:00:00Z",
    );
  });

  test("a failed source keeps the last good snapshot and is marked stale", async () => {
    const dataDir = tempDir("refresh-stale");
    const config = onlyModelsDev();
    const loaded = loadedFor(config, dataDir);
    await refreshSources({
      loaded,
      clock: fixedClock(),
      fetchImpl: (async () => modelsDevResponse()) as unknown as typeof fetch,
    });
    const failed = await refreshSources({
      loaded,
      clock: fixedClock("2026-01-04T00:00:00Z"),
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    const status = failed.statuses.find((item) => item.sourceId === "modelsdev");
    expect(status?.status).toBe("stale");
    expect(status?.lastSuccessAt).toBe("2026-01-02T00:00:00Z");
    expect(status?.error).toContain("network down");
    expect(failed.catalog.models.length).toBeGreaterThan(0);
    expect(failed.warnings.join(" ")).toContain("failed");
  });

  test("fails when no enabled source is readable and no snapshot exists", async () => {
    const dataDir = tempDir("refresh-all-failed");
    const config = onlyModelsDev();
    config.sources = config.sources.filter((source) => source.kind !== "manual");
    const loaded = loadedFor(config, dataDir);
    await expect(
      refreshSources({
        loaded,
        clock: fixedClock(),
        fetchImpl: (async () => {
          throw new Error("network down");
        }) as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(RuntimeError);
  });

  test("a missing API key is skipped and the last snapshot is used as stale data", async () => {
    const dataDir = tempDir("refresh-missing-key");
    const config = testConfig();
    config.sources = config.sources.filter(
      (source) => source.id === "artificial-analysis" || source.id === "manual",
    );
    installSnapshot(dataDir, "artificial-analysis", {
      pages: [
        readFixtureJson("artificial-analysis", "page1.json"),
        readFixtureJson("artificial-analysis", "page2.json"),
      ],
      pageCount: 2,
    });
    const loaded = loadedFor(config, dataDir, { secrets: {} });
    const result = await refreshSources({ loaded, clock: fixedClock() });
    const status = result.statuses.find((item) => item.sourceId === "artificial-analysis");
    expect(status?.status).toBe("stale");
    expect(status?.error).toContain("AA_API_KEY");
    expect(
      result.catalog.sources.find((item) => item.sourceId === "artificial-analysis")?.status,
    ).toBe("stale");
  });

  test("offline refresh makes no network calls", async () => {
    const dataDir = tempDir("refresh-offline");
    const config = onlyModelsDev();
    const loaded = loadedFor(config, dataDir);
    await refreshSources({
      loaded,
      clock: fixedClock(),
      fetchImpl: (async () => modelsDevResponse()) as unknown as typeof fetch,
    });
    let called = false;
    const result = await refreshSources({
      loaded,
      offline: true,
      clock: fixedClock("2026-01-03T00:00:00Z"),
      fetchImpl: (async () => {
        called = true;
        return modelsDevResponse();
      }) as unknown as typeof fetch,
    });
    expect(called).toBe(false);
    expect(result.offline).toBe(true);
    expect(result.catalog.models.length).toBeGreaterThan(0);
  });
});
