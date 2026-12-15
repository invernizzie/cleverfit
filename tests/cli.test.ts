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

  test("per-command help gives examples, output, and side effects", () => {
    const dir = tempDir("cli-help-commands");
    const topics: Array<{ args: string[]; mustContain: string[] }> = [
      {
        args: ["help", "init"],
        mustContain: ["Examples:", "cleverfit init --force", "never writes secrets"],
      },
      {
        args: ["help", "refresh"],
        mustContain: ["Examples:", "cleverfit refresh --offline", "network", "quota"],
      },
      {
        args: ["help", "report"],
        mustContain: ["Examples:", "cleverfit report --json", "no network", "recommendations.json"],
      },
      {
        args: ["help", "check"],
        mustContain: ["Examples:", "cleverfit check --strict", "read-only"],
      },
      {
        args: ["help", "sources", "list"],
        mustContain: ["Examples:", "cleverfit sources list --json", "read-only"],
      },
      {
        args: ["help", "sources", "test"],
        mustContain: ["Examples:", "cleverfit sources test", "network", "quota"],
      },
      {
        args: ["help", "usage", "import"],
        mustContain: ["Examples:", "cleverfit usage import --opencode", "read-only"],
      },
    ];
    for (const { args, mustContain } of topics) {
      const result = runCli(args, { HOME: dir });
      expect(result.exitCode).toBe(0);
      for (const expected of mustContain) {
        expect(result.stdout).toContain(expected);
      }
    }
    const listHelp = runCli(["sources", "list", "--help"], { HOME: dir });
    const testHelp = runCli(["sources", "test", "--help"], { HOME: dir });
    expect(listHelp.exitCode).toBe(0);
    expect(testHelp.exitCode).toBe(0);
    expect(listHelp.stdout).not.toBe(testHelp.stdout);
    expect(listHelp.stdout).toContain("cleverfit sources list");
    expect(testHelp.stdout).toContain("cleverfit sources test");
  });

  test("help for an unknown topic exits 2 with a suggestion, in text and JSON", () => {
    const dir = tempDir("cli-help-unknown");
    const typo = runCli(["help", "refrsh"], { HOME: dir });
    expect(typo.exitCode).toBe(2);
    expect(typo.stderr).toContain("refresh");
    const bogus = runCli(["help", "bogus", "--json"], { HOME: dir });
    expect(bogus.exitCode).toBe(2);
    const payload = JSON.parse(bogus.stdout) as {
      ok: boolean;
      error: { code: string; message: string; hint?: string };
    };
    expect(payload.ok).toBe(false);
    expect(payload.error.code).toBe("usage_error");
    expect(payload.error.message).toContain("bogus");
  });

  test("unknown command and flag errors suggest the intended spelling", () => {
    const dir = tempDir("cli-typos");
    const command = runCli(["chek", "--json"], { HOME: dir });
    expect(command.exitCode).toBe(2);
    const commandPayload = JSON.parse(command.stdout) as {
      ok: boolean;
      error: { code: string; hint?: string };
    };
    expect(commandPayload.ok).toBe(false);
    expect(commandPayload.error.hint ?? "").toContain("check");
    expect(commandPayload.error.hint ?? "").toContain("refresh");
    const flag = runCli(["refresh", "--offlin", "--offline", "--json"], { HOME: dir });
    expect(flag.exitCode).toBe(2);
    const flagPayload = JSON.parse(flag.stdout) as {
      ok: boolean;
      error: { hint?: string };
    };
    expect(flagPayload.error.hint ?? "").toContain("--offline");
  });

  test("--json is honored even when flag parsing itself fails", () => {
    const dir = tempDir("cli-json-parse-errors");
    for (const args of [
      ["--bogus", "--json"],
      ["--json", "--bogus"],
      ["--config", "--json"],
      ["--config=", "--json"],
    ]) {
      const result = runCli(args, { HOME: dir });
      expect(result.exitCode).toBe(2);
      const payload = JSON.parse(result.stdout) as { ok: boolean };
      expect(payload.ok).toBe(false);
    }
    const missing = runCli(["--config"], { HOME: dir });
    expect(missing.stderr).toContain("--config <path>");
    const booleanValue = runCli(["--json=false", "check"], { HOME: dir });
    expect(booleanValue.exitCode).toBe(2);
    expect(booleanValue.stdout).toContain('"ok": false');
  });

  test("version and help honor --json with a structured envelope", () => {
    const dir = tempDir("cli-json-meta");
    const version = runCli(["--version", "--json"], { HOME: dir });
    expect(version.exitCode).toBe(0);
    const versionPayload = JSON.parse(version.stdout) as { ok: boolean; version: string };
    expect(versionPayload.ok).toBe(true);
    expect(versionPayload.version).toMatch(/^\d+\.\d+\.\d+$/);
    const help = runCli(["--help", "--json"], { HOME: dir });
    expect(help.exitCode).toBe(0);
    const helpPayload = JSON.parse(help.stdout) as {
      ok: boolean;
      command: string | null;
      help: string;
      commands: Array<{ name: string }>;
    };
    expect(helpPayload.ok).toBe(true);
    expect(helpPayload.help).toContain("Usage:");
    expect(helpPayload.commands.map((entry) => entry.name)).toContain("refresh");
    const refreshHelp = runCli(["refresh", "--help", "--json"], { HOME: dir });
    expect(refreshHelp.exitCode).toBe(0);
    const refreshPayload = JSON.parse(refreshHelp.stdout) as {
      ok: boolean;
      command: string;
      help: string;
    };
    expect(refreshPayload.command).toBe("refresh");
    expect(refreshPayload.help).toContain("Examples:");
    const noCommand = runCli(["--json"], { HOME: dir });
    expect(noCommand.exitCode).toBe(2);
    expect(JSON.parse(noCommand.stdout).ok).toBe(false);
  });

  test("flags that belong to another command are rejected instead of ignored", () => {
    const dir = tempDir("cli-flag-scope");
    const check = runCli(["check", "--offline", "--json"], { HOME: dir });
    expect(check.exitCode).toBe(2);
    const checkPayload = JSON.parse(check.stdout) as { error: { hint?: string } };
    expect(checkPayload.error.hint ?? "").toContain("refresh");
    const refresh = runCli(["refresh", "--strict", "--offline", "--json"], { HOME: dir });
    expect(refresh.exitCode).toBe(2);
    const refreshPayload = JSON.parse(refresh.stdout) as { error: { hint?: string } };
    expect(refreshPayload.error.hint ?? "").toContain("check");
    const report = runCli(["report", "--source", "modelsdev", "--json"], { HOME: dir });
    expect(report.exitCode).toBe(2);
  });

  test("unexpected arguments and missing subcommands name the usage", () => {
    const dir = tempDir("cli-usage-errors");
    const extra = runCli(["check", "extra", "--json"], { HOME: dir });
    expect(extra.exitCode).toBe(2);
    const extraPayload = JSON.parse(extra.stdout) as { error: { hint?: string } };
    expect(extraPayload.error.hint ?? "").toContain("cleverfit check");
    const sources = runCli(["sources", "--json"], { HOME: dir });
    expect(sources.exitCode).toBe(2);
    const sourcesPayload = JSON.parse(sources.stdout) as { error: { hint?: string } };
    expect(sourcesPayload.error.hint ?? "").toContain("list");
    expect(sourcesPayload.error.hint ?? "").toContain("test");
    const usage = runCli(["usage", "--json"], { HOME: dir });
    expect(usage.exitCode).toBe(2);
    const usagePayload = JSON.parse(usage.stdout) as { error: { hint?: string } };
    expect(usagePayload.error.hint ?? "").toContain("usage import");
  });

  test("unknown source errors list the configured source ids", () => {
    const { env, config, dataDir } = environment();
    const refresh = runCli(
      [
        "refresh",
        "--offline",
        "--source",
        "nope",
        "--config",
        config,
        "--data-dir",
        dataDir,
        "--json",
      ],
      env,
    );
    expect(refresh.exitCode).toBe(2);
    const refreshPayload = JSON.parse(refresh.stdout) as {
      error: { message: string; hint?: string };
    };
    expect(`${refreshPayload.error.message} ${refreshPayload.error.hint ?? ""}`).toContain(
      "modelsdev",
    );
    const test = runCli(["sources", "test", "nope", "--config", config, "--json"], env);
    expect(test.exitCode).toBe(2);
    const testPayload = JSON.parse(test.stdout) as { error: { message: string; hint?: string } };
    expect(`${testPayload.error.message} ${testPayload.error.hint ?? ""}`).toContain("modelsdev");
  });

  test("help paths never load config, spend quota, or create state", () => {
    const dir = tempDir("cli-help-isolated");
    const env = {
      HOME: dir,
      XDG_CONFIG_HOME: resolve(dir, ".config"),
      XDG_DATA_HOME: resolve(dir, ".local", "share"),
    };
    const missingConfig = resolve(dir, "does-not-exist.yaml");
    for (const args of [
      ["--help"],
      ["refresh", "--help", "--config", missingConfig],
      ["sources", "test", "--help", "--config", missingConfig],
      ["help", "report", "--config", missingConfig],
      ["--version", "--config", missingConfig],
    ]) {
      const result = runCli(args, env);
      expect(result.exitCode).toBe(0);
    }
    expect(existsSync(missingConfig)).toBe(false);
    expect(existsSync(resolve(dir, ".local"))).toBe(false);
    expect(existsSync(resolve(dir, ".config"))).toBe(false);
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
