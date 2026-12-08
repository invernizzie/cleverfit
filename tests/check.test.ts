import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkSetup } from "../src/core/check";
import { buildFixtureCatalog, loadedFor, tempDir, testConfig } from "./helpers";

describe("check diagnostics", () => {
  test("reports a usable catalog and passes without strict failures", async () => {
    const { dataDir, loaded } = await buildFixtureCatalog();
    const result = checkSetup(loaded, false);
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.catalogPresent).toBe(true);
    expect(result.sources.length).toBeGreaterThan(0);
    expect(result.coverage.fundableOffers).toBeGreaterThan(0);
    expect(result.warnings.join(" ")).toContain("unscored");
    void dataDir;
  });

  test("strict mode fails on unresolved fundable models with candidates", async () => {
    const { dataDir, loaded, catalog } = await buildFixtureCatalog();
    catalog.unresolved.push({
      sourceId: "modelsdev",
      sourceNativeId: "mystery",
      provider: "opencode",
      name: "Go Model",
      reason: "no canonical identifier or configured alias",
      fundablePath: true,
      candidates: [
        {
          canonicalId: "acme/go-model",
          name: "Go Model",
          similarity: 1,
          reason: "similar name; add an alias",
        },
      ],
    });
    writeFileSync(resolve(dataDir, "catalog.json"), JSON.stringify(catalog));
    const lenient = checkSetup(loaded, false);
    expect(lenient.ok).toBe(true);
    const strict = checkSetup(loaded, true);
    expect(strict.ok).toBe(false);
    expect(strict.exitCode).toBe(1);
    expect(strict.failures.join(" ")).toContain("unresolved");
  });

  test("missing catalog is unusable", () => {
    const dataDir = tempDir("check-missing");
    const loaded = loadedFor(testConfig(), dataDir);
    const result = checkSetup(loaded, false);
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.failures.join(" ")).toContain("No catalog");
  });

  test("stale snapshots warn but only strict mode fails", async () => {
    const { dataDir, loaded, catalog } = await buildFixtureCatalog();
    catalog.sources = catalog.sources.map((source) => ({
      ...source,
      lastSuccessAt: "2020-01-01T00:00:00Z",
    }));
    writeFileSync(resolve(dataDir, "catalog.json"), JSON.stringify(catalog));
    const lenient = checkSetup(loaded, false);
    expect(lenient.ok).toBe(true);
    expect(lenient.warnings.join(" ")).toContain("freshness window");
    const strict = checkSetup(loaded, true);
    expect(strict.ok).toBe(false);
    expect(strict.failures.join(" ")).toContain("Strict");
  });
});
