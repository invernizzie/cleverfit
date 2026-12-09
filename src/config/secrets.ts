import { readFileSync, statSync } from "node:fs";

export interface EnvFileResult {
  values: Record<string, string>;
  loaded: boolean;
  warnings: string[];
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    const commentAt = value.search(/\s#/);
    if (commentAt >= 0 && !value.startsWith('"') && !value.startsWith("'")) {
      value = value.slice(0, commentAt).trim();
    }
    values[key] = stripQuotes(value);
  }
  return values;
}

/** Load an optional XDG .env file. Process environment always wins. */
export function loadEnvFile(path: string, env: Record<string, string | undefined>): EnvFileResult {
  const warnings: string[] = [];
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { values: {}, loaded: false, warnings };
  }
  try {
    const mode = statSync(path).mode;
    if ((mode & 0o077) !== 0) {
      warnings.push(
        `${path} is readable by group or others; consider chmod 600 to protect local secrets`,
      );
    }
  } catch {
    // Permission inspection is best-effort only.
  }
  const fileValues = parseEnvFile(text);
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(fileValues)) {
    values[key] = env[key] && env[key] !== "" ? (env[key] as string) : value;
  }
  return { values, loaded: true, warnings };
}

export function secretValues(env: Record<string, string | undefined>): string[] {
  const values: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!value || value.length < 4) continue;
    if (/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key)) values.push(value);
  }
  return values;
}
