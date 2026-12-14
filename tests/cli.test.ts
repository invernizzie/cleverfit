import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONFIG_TEMPLATE } from "../src/config/template";
import { installAllFixtures, tempDir, writeFileAt } from "./helpers";

const ROOT = resolve(import.meta.dir, "..");
const CLI = resolve(ROOT, "src", "cli", "index.ts");

interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: Record<string, string>): CliResult {
  const result = Bun.spawnSync(["bun", CLI, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode ?? 1,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function environment(): {
  env: Record<string, string>;
  config: string;
  dataDir: string;
  home: string;
} {
  const root = tempDir("cli");
  const home = resolve(root, "home");
  const config = resolve(root, "config.yaml");
  const dataDir = resolve(root, "data");
  writeFileAt(config, CONFIG_TEMPLATE);
  installAllFixtures(dataDir);
  return {
    home,
    config,
    dataDir,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: resolve(home, ".config"),
      XDG_DATA_HOME: resolve(home, ".local", "share"),
    },
  };
}

describe("CLI integration", () => {
  test("init writes the complete config and refuses to overwrite without --force", () => {
    const dir = tempDir("cli-init");
    const config = resolve(dir, "config.yaml");
    const first = runCli(["init", "--config", config], { HOME: dir });
    expect(first.exitCode).toBe(0);
    expect(first.stdout.trim()).toBe(config);
    expect(readFileSync(config, "utf8")).toBe(CONFIG_TEMPLATE);
    const second = runCli(["init", "--config", config], { HOME: dir });
    expect(second.exitCode).toBe(2);
    const forced = runCli(["init", "--config", config, "--force"], { HOME: dir });
    expect(forced.exitCode).toBe(0);
  });

  test("refresh --offline builds a catalog with no network access", () => {
    const { env, config, dataDir } = environment();
    const result = runCli(
      ["refresh", "--offline", "--config", config, "--data-dir", dataDir, "--json"],
      env,
    );
    expect(result.exitCode).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      catalog: { counts: { fundableOffers: number } };
      sources: Array<{ sourceId: string; status: string }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.catalog.counts.fundableOffers).toBeGreaterThan(0);
    expect(payload.sources.find((source) => source.sourceId === "modelsdev")?.status).toBe("ok");
    expect(existsSync(resolve(dataDir, "catalog.json"))).toBe(true);
  });

  test("refresh --offline fails when no snapshot exists", () => {
    const dir = tempDir("cli-offline-empty");
    const config = resolve(dir, "config.yaml");
    writeFileAt(config, CONFIG_TEMPLATE);
    const result = runCli(
      ["refresh", "--offline", "--config", config, "--data-dir", resolve(dir, "data")],
      { HOME: dir },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("no usable snapshots");
  });

  test("report and check operate offline over the catalog", () => {
    const { env, config, dataDir } = environment();
    expect(
      runCli(["refresh", "--offline", "--config", config, "--data-dir", dataDir], env).exitCode,
    ).toBe(0);
    const report = runCli(["report", "--config", config, "--data-dir", dataDir, "--json"], env);
    expect(report.exitCode).toBe(0);
    const payload = JSON.parse(report.stdout) as {
      ok: boolean;
      reportPath: string;
      recommendationsPath: string;
      categories: Array<{ id: string; pick: { modelId: string } | null }>;
    };
    expect(payload.ok).toBe(true);
    expect(existsSync(payload.reportPath)).toBe(true);
    expect(existsSync(payload.recommendationsPath)).toBe(true);
    expect(payload.categories.find((category) => category.id === "workhorse")?.pick?.modelId).toBe(
      "acme/go-model",
    );
    const check = runCli(["check", "--config", config, "--data-dir", dataDir, "--json"], env);
    expect(check.exitCode).toBe(0);
    const checkPayload = JSON.parse(check.stdout) as {
      ok: boolean;
      strict: boolean;
      failures: string[];
    };
    expect(checkPayload.ok).toBe(true);
    expect(checkPayload.strict).toBe(false);
    expect(checkPayload.failures).toEqual([]);
  });

  test("check --strict fails on a stale source", () => {
    const { env, config, dataDir } = environment();
    installAllFixtures(dataDir, "2020-01-01T00:00:00Z");
    expect(
      runCli(["refresh", "--offline", "--config", config, "--data-dir", dataDir], env).exitCode,
    ).toBe(0);
    const strict = runCli(
      ["check", "--strict", "--config", config, "--data-dir", dataDir, "--json"],
      env,
    );
    expect(strict.exitCode).toBe(1);
    const payload = JSON.parse(strict.stdout) as { ok: boolean; failures: string[] };
    expect(payload.ok).toBe(false);
    expect(payload.failures.join(" ")).toContain("Strict");
  });

  test("invalid configuration and unknown commands exit 2", () => {
    const dir = tempDir("cli-invalid");
    const config = resolve(dir, "config.yaml");
    writeFileAt(config, "general:\n  currency: EUR\n");
    const invalid = runCli(["check", "--config", config], { HOME: dir });
    expect(invalid.exitCode).toBe(2);
    expect(invalid.stderr).toContain("USD");
    const unknown = runCli(["frobnicate"], { HOME: dir });
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stderr).toContain("Unknown command");
  });

  test("sources list works before any catalog exists", () => {
    const { env, config } = environment();
    const result = runCli(["sources", "list", "--config", config, "--json"], env);
    expect(result.exitCode).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      sources: Array<{ id: string; enabled: boolean; status: string }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.sources.length).toBe(5);
    expect(payload.sources.find((source) => source.id === "manual")?.enabled).toBe(true);
  });

  test("help and version are available without configuration", () => {
    const dir = tempDir("cli-help");
    const help = runCli(["--help"], { HOME: dir });
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("refresh");
    expect(help.stdout).toContain("Picking a model for a subagent or spawned session");
    expect(help.stdout).toContain("recommendations.json");
    expect(help.stdout).toContain("never zero");
    expect(help.stdout).toContain(
      "https://github.com/invernizzie/cleverfit/blob/main/.opencode/skills/cleverfit-model-selection/SKILL.md",
    );
    expect(help.stdout).toContain(".opencode/skills/cleverfit-model-selection/SKILL.md");
    const version = runCli(["--version"], { HOME: dir });
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
