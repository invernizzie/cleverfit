import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDocument } from "yaml";
import { ConfigError } from "../core/errors";
import { defaultConfig } from "./defaults";
import { parseConfig } from "./parse";
import { defaultConfigFile, defaultDataDir, defaultEnvFile, expandPath } from "./paths";
import { loadEnvFile } from "./secrets";
import type { CleverfitConfig, ConfigLoadOptions, LoadedConfig, ResolvedPaths } from "./types";

function parseYamlFile(path: string, text: string): unknown {
  const doc = parseDocument(text, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length > 0) {
    const error = doc.errors[0];
    const pos = error?.linePos?.[0];
    const location = pos ? `${path}:${pos.line}:${pos.col}` : path;
    throw new ConfigError(`${location}: invalid YAML: ${error?.message ?? "parse error"}`);
  }
  try {
    return doc.toJS({ maxAliasCount: 100 });
  } catch (error) {
    throw new ConfigError(`${path}: could not read YAML: ${(error as Error).message}`);
  }
}

export function resolveDataDir(
  config: CleverfitConfig,
  env: Record<string, string | undefined>,
  cwd: string,
  explicit: string | null,
): string {
  const raw = explicit ?? env.CLEVERFIT_DATA_DIR ?? config.general.dataDir;
  if (raw && raw.trim() !== "") return expandPath(raw, cwd, env);
  return defaultDataDir(env);
}

/** Load configuration with precedence: flags, environment, XDG YAML file, defaults. */
export function loadConfig(options: ConfigLoadOptions = {}): LoadedConfig {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const warnings: string[] = [];
  const envConfigPath =
    env.CLEVERFIT_CONFIG && env.CLEVERFIT_CONFIG.trim() !== "" ? env.CLEVERFIT_CONFIG : null;
  const configFile = options.configPath ?? envConfigPath ?? defaultConfigFile(env);

  let config: CleverfitConfig;
  let configFileLoaded = false;
  let rawText: string | null = null;
  try {
    rawText = readFileSync(configFile, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" || options.requireFile) {
      throw new ConfigError(
        `cannot read configuration file ${configFile}: ${(error as Error).message}`,
        undefined,
        "Check the path exists and is readable, run `cleverfit init` to create a config there, or omit --config to use the default XDG path.",
      );
    }
  }

  if (rawText !== null) {
    configFileLoaded = true;
    config = parseConfig(parseYamlFile(configFile, rawText), configFile);
  } else {
    config = defaultConfig();
    warnings.push(
      `No configuration file found at ${configFile}; using built-in defaults. Run \`cleverfit init\` to create one.`,
    );
  }

  const envFile = defaultEnvFile(env);
  const envResult = loadEnvFile(envFile, env);
  warnings.push(...envResult.warnings);
  const mergedEnv: Record<string, string | undefined> = { ...envResult.values, ...env };

  const dataDir = resolveDataDir(config, mergedEnv, cwd, options.dataDir ?? null);
  config.general.dataDir = dataDir;
  const outputDir =
    config.output.dir.trim() !== ""
      ? expandPath(config.output.dir, cwd, mergedEnv)
      : resolve(dataDir, "reports");

  const secrets: Record<string, string> = {};
  for (const source of config.sources) {
    if (!source.enabled || !source.apiKeyEnv) continue;
    const value = mergedEnv[source.apiKeyEnv];
    if (value && value.trim() !== "") {
      secrets[source.apiKeyEnv] = value;
    } else {
      warnings.push(
        `${source.apiKeyEnv} is not set; source "${source.id}" will be skipped and its scores will be missing.`,
      );
    }
  }

  const paths: ResolvedPaths = {
    configFile: configFileLoaded ? configFile : null,
    configDir: resolve(configFile, ".."),
    envFile,
    dataDir,
    outputDir,
  };

  return {
    config,
    paths,
    warnings,
    secrets,
    configFileLoaded,
    envFileLoaded: envResult.loaded,
  };
}
