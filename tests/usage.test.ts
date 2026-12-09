import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RuntimeError } from "../src/core/errors";
import { refreshSources } from "../src/core/refresh";
import { generateReport } from "../src/core/report";
import { importOpenCodeUsage } from "../src/usage/opencode";
import { fixedClock, installAllFixtures, loadedFor, tempDir, testConfig } from "./helpers";

function makeDb(
  path: string,
  rows: Array<{
    model: string;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    time: number;
  }>,
): void {
  const db = new Database(path);
  db.run(`CREATE TABLE session (
    id TEXT PRIMARY KEY,
    model TEXT,
    tokens_input INTEGER,
    tokens_output INTEGER,
    tokens_cache_read INTEGER,
    tokens_cache_write INTEGER,
    time_created INTEGER
  )`);
  db.run("CREATE TABLE message (id TEXT PRIMARY KEY, data TEXT)");
  const insert = db.prepare(
    "INSERT INTO session (id, model, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, time_created) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  rows.forEach((row, index) => {
    insert.run(
      `s${index}`,
      row.model,
      row.input,
      row.output,
      row.cacheRead,
      row.cacheWrite,
      row.time,
    );
  });
  db.run(
    "INSERT INTO message (id, data) VALUES ('m1', 'prompt-sentinel: do not copy this message text')",
  );
  db.close();
}

describe("OpenCode usage import", () => {
  test("aggregates session tokens by model and month without reading message content", () => {
    const dataDir = tempDir("usage");
    const dbPath = resolve(dataDir, "opencode.db");
    const now = Date.now();
    makeDb(dbPath, [
      {
        model: JSON.stringify({ id: "model-a", providerID: "opencode" }),
        input: 1000,
        output: 100,
        cacheRead: 5000,
        cacheWrite: 50,
        time: now - 86_400_000,
      },
      {
        model: JSON.stringify({ id: "model-a", providerID: "opencode" }),
        input: 500,
        output: 50,
        cacheRead: 2500,
        cacheWrite: 25,
        time: now - 2 * 86_400_000,
      },
      {
        model: JSON.stringify({ id: "model-b", providerID: "openrouter" }),
        input: 300,
        output: 30,
        cacheRead: 0,
        cacheWrite: 0,
        time: now - 3 * 86_400_000,
      },
    ]);
    const before = readFileSync(dbPath);
    const result = importOpenCodeUsage({
      dbPath,
      dataDir,
      profileId: "local-usage",
      clock: () => new Date(now),
    });
    expect(result.sessions).toBe(3);
    expect(result.monthly.inputTokens).toBe(1800);
    expect(result.monthly.outputTokens).toBe(180);
    expect(result.monthly.cacheReadTokens).toBe(7500);
    expect(result.monthly.cacheWriteTokens).toBe(75);
    expect(
      result.shares.input +
        result.shares.output +
        result.shares.cacheRead +
        result.shares.cacheWrite,
    ).toBeCloseTo(1, 5);
    const file = readFileSync(result.profilePath, "utf8");
    expect(file).not.toContain("prompt-sentinel");
    const profile = JSON.parse(file) as {
      provenance: string;
      months: unknown[];
      models: unknown[];
    };
    expect(profile.provenance).toBe("local-usage");
    expect(profile.months.length).toBeGreaterThan(0);
    expect(profile.models.length).toBe(2);
    expect(readFileSync(dbPath).equals(before)).toBe(true);
  });

  test("a report using an imported profile contains only aggregate assumptions", async () => {
    const dataDir = tempDir("usage-report");
    installAllFixtures(dataDir);
    const config = testConfig();
    const loaded = loadedFor(config, dataDir);
    const clock = fixedClock();
    await refreshSources({ loaded, offline: true, clock });
    const dbPath = resolve(dataDir, "opencode.db");
    const now = Date.now();
    makeDb(dbPath, [
      {
        model: JSON.stringify({ id: "model-a", providerID: "opencode" }),
        input: 1000,
        output: 100,
        cacheRead: 5000,
        cacheWrite: 50,
        time: now - 86_400_000,
      },
    ]);
    importOpenCodeUsage({ dbPath, dataDir, profileId: "local-usage", clock: () => new Date(now) });
    const report = await generateReport({
      loaded,
      clock,
      profileId: "local-usage",
      noDiff: true,
    });
    const markdown = readFileSync(report.reportPath, "utf8");
    const json = readFileSync(report.recommendationsPath as string, "utf8");
    expect(report.profile.provenance).toBe("local-usage");
    expect(markdown).toContain("local-usage");
    expect(markdown).not.toContain("prompt-sentinel");
    expect(json).not.toContain("prompt-sentinel");
  });

  test("fails cleanly when the database is absent", () => {
    const dataDir = tempDir("usage-missing");
    expect(() =>
      importOpenCodeUsage({
        dbPath: resolve(dataDir, "missing.db"),
        dataDir,
        profileId: "local-usage",
      }),
    ).toThrow(RuntimeError);
  });

  test("fails cleanly when the window has no usage", () => {
    const dataDir = tempDir("usage-empty");
    const dbPath = resolve(dataDir, "opencode.db");
    makeDb(dbPath, []);
    expect(() =>
      importOpenCodeUsage({
        dbPath,
        dataDir,
        profileId: "local-usage",
        clock: () => new Date(),
      }),
    ).toThrow(/No OpenCode usage/);
  });
});
