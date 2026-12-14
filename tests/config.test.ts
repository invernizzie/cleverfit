import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { defaultConfig } from "../src/config/defaults";
import { loadConfig } from "../src/config/load";
import { parseConfig } from "../src/config/parse";
import { CONFIG_TEMPLATE } from "../src/config/template";
import { ConfigError } from "../src/core/errors";
import { validateSourceKinds } from "../src/sources/registry";
import { tempDir, writeFileAt } from "./helpers";

const ROOT = resolve(import.meta.dir, "..");
const EXAMPLE = resolve(ROOT, "config.example.yaml");

describe("configuration contract", () => {
  test("the init template is byte-identical to config.example.yaml", () => {
    expect(CONFIG_TEMPLATE).toBe(readFileSync(EXAMPLE, "utf8"));
  });

  test("config.example.yaml parses with every default section", () => {
    const config = parseConfig(parseYaml(CONFIG_TEMPLATE), EXAMPLE);
    expect(config.general.currency).toBe("USD");
    expect(config.sources.length).toBe(5);
    expect(config.funding.sources.map((source) => source.id)).toEqual(["free", "go", "openrouter"]);
    expect(config.categories.map((category) => category.id)).toEqual([
      "free",
      "workhorse",
      "almost-frontier",
    ]);
    expect(config.workloads["agentic-coding"]?.cacheRead).toBe(0.87);
    expect(config.pricing.cacheReadFraction).toBe(0.1);
    expect(config.pricing.cacheWriteUnknown).toBe("input");
    expect(config.catalog.scoreName).toBe("artificial_analysis_intelligence_index");
    expect(config.catalog.frontierModel).toBe("google/gemini-4-neon");
    const almost = config.categories.find((category) => category.id === "almost-frontier");
    expect(almost?.scoreDelta).toBe(22);
    expect(almost?.scoreFraction).toBe(0.59);
    expect(almost?.rankByFunding).toBe(false);
    expect(config.categories.find((category) => category.id === "free")?.rankByFunding).toBe(true);
    expect(config.categories.find((category) => category.id === "workhorse")?.rankByFunding).toBe(
      true,
    );
    expect(almost?.minSpeed).toBe(30);
    expect(almost?.costCeiling).toEqual({
      kind: "fraction_of_frontier",
      usdPer1mBlended: null,
      ratio: 0.12,
    });
    expect(config.coverage.maxItemsPerSection).toBe(100);
  });

  test("the built-in default pins google/gemini-4-neon and a partial catalog section keeps it", () => {
    expect(defaultConfig().catalog.frontierModel).toBe("google/gemini-4-neon");
    expect(parseConfig({}, "<test>").catalog.frontierModel).toBe("google/gemini-4-neon");
    expect(
      parseConfig({ catalog: { frontier_scope: "all" } }, "<test>").catalog.frontierModel,
    ).toBe("google/gemini-4-neon");
    // Template defaults stay in parity with the built-in defaults.
    const fromTemplate = parseConfig(parseYaml(CONFIG_TEMPLATE), EXAMPLE);
    expect(fromTemplate.catalog).toEqual(defaultConfig().catalog);
    expect(fromTemplate.categories).toEqual(defaultConfig().categories);
  });

  test("frontier_model accepts another model id and null for automatic anchoring", () => {
    expect(
      parseConfig({ catalog: { frontier_model: "acme/pinned-model" } }, "<test>").catalog
        .frontierModel,
    ).toBe("acme/pinned-model");
    expect(parseConfig({ catalog: { frontier_model: null } }, "<test>").catalog.frontierModel).toBe(
      null,
    );
    expect(() => parseConfig({ catalog: { frontier_model: "" } }, "<test>")).toThrow(
      /frontier_model/,
    );
    expect(() => parseConfig({ catalog: { frontier_model: "  " } }, "<test>")).toThrow(
      /frontier_model/,
    );
  });

  test("renders as YAML (a generated config is not quoted JSON)", () => {
    expect(CONFIG_TEMPLATE.startsWith("# cleverfit example configuration.")).toBe(true);
    expect(CONFIG_TEMPLATE.includes("general:\n  currency: USD")).toBe(true);
  });

  test("partial configuration inherits defaults", () => {
    const config = parseConfig({ general: { data_dir: "/tmp/custom" } }, "<test>");
    expect(config.general.dataDir).toBe("/tmp/custom");
    expect(config.funding.sources.length).toBe(3);
    expect(config.categories.length).toBe(3);
  });

  test("unknown keys are configuration errors", () => {
    expect(() => parseConfig({ general: { nope: true } }, "<test>")).toThrow(ConfigError);
    expect(() => parseConfig({ categories: [{ id: "x", nope: true }] }, "<test>")).toThrow(
      /unknown key "nope"/,
    );
  });

  test("rank_by_funding defaults to true, parses explicit values, and rejects bad shapes", () => {
    const bare = { id: "x", name: "X", intended_use: "test" };
    expect(parseConfig({ categories: [bare] }, "<test>").categories[0]?.rankByFunding).toBe(true);
    expect(
      parseConfig({ categories: [{ ...bare, rank_by_funding: false }] }, "<test>").categories[0]
        ?.rankByFunding,
    ).toBe(false);
    expect(
      parseConfig({ categories: [{ ...bare, rank_by_funding: true }] }, "<test>").categories[0]
        ?.rankByFunding,
    ).toBe(true);
    expect(() =>
      parseConfig({ categories: [{ ...bare, rank_by_funding: "false" }] }, "<test>"),
    ).toThrow(/"rank_by_funding" must be true or false/);
    expect(() => parseConfig({ categories: [{ ...bare, rank_by_funding: 1 }] }, "<test>")).toThrow(
      /"rank_by_funding" must be true or false/,
    );
    expect(() =>
      parseConfig({ categories: [{ ...bare, rank_by_fundingg: false }] }, "<test>"),
    ).toThrow(/unknown key "rank_by_fundingg"/);
    // Built-in defaults: funding ranking on free/workhorse, opted out on
    // almost-frontier; template parity is covered by the contract test above.
    expect(defaultConfig().categories.map((category) => category.rankByFunding)).toEqual([
      true,
      true,
      false,
    ]);
  });

  test("x- extension keys are allowed", () => {
    const config = parseConfig({ "x-note": "local", general: { "x-owner": "me" } }, "<test>");
    expect(config.general.currency).toBe("USD");
  });

  test("workload shares must sum to one", () => {
    expect(() =>
      parseConfig(
        {
          workloads: {
            "agentic-coding": { input: 0.5, output: 0.5, cache_read: 0.5, cache_write: 0 },
          },
        },
        "<test>",
      ),
    ).toThrow(/sum to 1/);
  });

  test("per-1K manual prices are rejected and name the accepted unit", () => {
    expect(() =>
      parseConfig(
        {
          manual: {
            offers: [
              {
                model_id: "acme/model",
                provider: "acme",
                unit: "per_1k_tokens",
                input: 1,
                output: 2,
              },
            ],
          },
        },
        "<test>",
      ),
    ).toThrow(/per_1m_tokens/);
  });

  test("unsupported currencies are rejected rather than converted", () => {
    expect(() => parseConfig({ general: { currency: "EUR" } }, "<test>")).toThrow(/USD/);
  });

  test("funding order and category funding classes are validated", () => {
    expect(() => parseConfig({ funding: { order: ["free", "bogus"] } }, "<test>")).toThrow(
      /must be one of/,
    );
    expect(() =>
      parseConfig(
        {
          categories: [
            {
              id: "x",
              name: "X",
              intended_use: "test",
              funding: ["bogus"],
            },
          ],
        },
        "<test>",
      ),
    ).toThrow(/funding/);
  });

  test("duplicate category ids are rejected", () => {
    expect(() =>
      parseConfig(
        {
          categories: [
            { id: "dup", name: "One", intended_use: "a" },
            { id: "dup", name: "Two", intended_use: "b" },
          ],
        },
        "<test>",
      ),
    ).toThrow(/duplicate category id/);
  });

  test("a dedicated-provider funding source must name its authoritative adapter", () => {
    const config = parseConfig({}, "<test>");
    const go = config.funding.sources.find((source) => source.id === "go");
    expect(go).toBeDefined();
    if (go) go.authoritativeSource = null;
    expect(() => validateSourceKinds(config)).toThrow(/authoritative_source/);
  });

  test("manual scores and benchmark files accept the documented shapes", () => {
    const config = parseConfig(
      {
        manual: {
          models: [{ id: "acme/custom", name: "Custom" }],
          offers: [
            {
              model_id: "acme/custom",
              provider: "acme",
              funding_source: "go",
              input: 1,
              output: 2,
              cache_read: 0.1,
              allowance: { kind: "per_model_monthly_usd", amount: 100, plan: "go" },
            },
          ],
          scores: [
            {
              model_id: "acme/custom",
              score_name: "artificial_analysis_intelligence_index",
              dimension: "headline",
              score: 40,
              speed: 60,
            },
          ],
        },
        benchmarks: [
          {
            path: "./scores.json",
            source: "local",
            score_name: "coding",
            dimension: "coding",
            format: "json",
          },
        ],
      },
      "<test>",
    );
    expect(config.manual.offers[0]?.unit).toBe("per_1m_tokens");
    expect(config.manual.offers[0]?.allowance?.amount).toBe(100);
    expect(config.benchmarks[0]?.format).toBe("json");
  });
});

describe("configuration loading and paths", () => {
  test("precedence is flags, environment, XDG file, defaults", () => {
    const xdg = tempDir("xdg");
    const configDir = resolve(xdg, "cleverfit");
    const configFile = resolve(configDir, "config.yaml");
    writeFileAt(configFile, "general:\n  data_dir: from-file\n");
    const env = {
      HOME: tempDir("home"),
      XDG_CONFIG_HOME: xdg,
      XDG_DATA_HOME: resolve(xdg, "data"),
    };
    const fromFile = loadConfig({ env, cwd: tempDir("cwd") });
    expect(fromFile.config.general.dataDir).toContain("from-file");
    const fromEnv = loadConfig({
      env: { ...env, CLEVERFIT_DATA_DIR: resolve(xdg, "env-data") },
      cwd: tempDir("cwd"),
    });
    expect(fromEnv.paths.dataDir).toBe(resolve(xdg, "env-data"));
    const fromFlag = loadConfig({
      env: { ...env, CLEVERFIT_DATA_DIR: resolve(xdg, "env-data") },
      dataDir: resolve(xdg, "flag-data"),
      cwd: tempDir("cwd"),
    });
    expect(fromFlag.paths.dataDir).toBe(resolve(xdg, "flag-data"));
  });

  test("malformed YAML names the file and line", () => {
    const dir = tempDir("bad-yaml");
    const path = resolve(dir, "config.yaml");
    writeFileAt(path, "general:\n  currency: [\n");
    expect(() => loadConfig({ configPath: path, env: { HOME: dir } })).toThrow(
      /invalid YAML|parse/i,
    );
    try {
      loadConfig({ configPath: path, env: { HOME: dir } });
    } catch (error) {
      expect((error as Error).message).toContain(path);
    }
  });

  test(".env supplies secrets and process environment wins", () => {
    const xdg = tempDir("env-secrets");
    const configDir = resolve(xdg, "cleverfit");
    writeFileAt(resolve(configDir, ".env"), "AA_API_KEY=file-secret\n");
    const env = {
      HOME: tempDir("home"),
      XDG_CONFIG_HOME: xdg,
      XDG_DATA_HOME: resolve(xdg, "data"),
    };
    const loaded = loadConfig({ env, cwd: tempDir("cwd") });
    expect(loaded.secrets.AA_API_KEY).toBe("file-secret");
    const withProcess = loadConfig({
      env: { ...env, AA_API_KEY: "process-secret" },
      cwd: tempDir("cwd"),
    });
    expect(withProcess.secrets.AA_API_KEY).toBe("process-secret");
  });

  test("missing API key produces a warning, not a crash", () => {
    const xdg = tempDir("missing-key");
    const env = {
      HOME: tempDir("home"),
      XDG_CONFIG_HOME: xdg,
      XDG_DATA_HOME: resolve(xdg, "data"),
    };
    const loaded = loadConfig({ env, cwd: tempDir("cwd") });
    expect(loaded.warnings.join("\n")).toContain("AA_API_KEY");
    expect(loaded.secrets.AA_API_KEY).toBeUndefined();
  });
});
