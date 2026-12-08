import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CleverfitConfig } from "../config/types";
import { ConfigError, RuntimeError } from "../core/errors";
import type { MonthlyTokens, WorkloadProfile, WorkloadShares } from "../types";

export interface LocalProfileFile {
  schemaVersion?: number;
  id: string;
  shares: WorkloadShares;
  contextP95?: number | null;
  timeMix?: { peakShare: number } | null;
  monthly?: MonthlyTokens | null;
  provenance?: string;
  assumptions?: string[];
}

function validateShares(shares: WorkloadShares, label: string): void {
  const values = [shares.input, shares.output, shares.cacheRead, shares.cacheWrite];
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
    throw new ConfigError(`${label}: workload shares must be non-negative numbers`);
  }
  const sum = values.reduce((total, value) => total + value, 0);
  if (Math.abs(sum - 1) > 1e-6) {
    throw new ConfigError(`${label}: workload shares must sum to 1 (got ${sum})`);
  }
}

export function defaultProfileId(config: CleverfitConfig): string {
  if (config.workloads["agentic-coding"]) return "agentic-coding";
  const first = Object.keys(config.workloads).sort()[0];
  if (!first) throw new ConfigError("No workload profiles are configured");
  return first;
}

export function loadLocalProfile(dataDir: string, id: string): WorkloadProfile | null {
  const path = resolve(dataDir, "profiles", `${id}.json`);
  if (!existsSync(path)) return null;
  let parsed: LocalProfileFile;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8")) as LocalProfileFile;
  } catch (error) {
    throw new RuntimeError(`Could not read local profile ${path}: ${(error as Error).message}`);
  }
  if (!parsed?.shares) {
    throw new RuntimeError(`Local profile ${path} is missing shares`);
  }
  validateShares(parsed.shares, path);
  return {
    id: parsed.id ?? id,
    shares: parsed.shares,
    contextP95: parsed.contextP95 ?? null,
    timeMix: parsed.timeMix ?? null,
    monthly: parsed.monthly ?? null,
    provenance: "local-usage",
    assumptions: parsed.assumptions ?? [
      "Derived from a local OpenCode usage import; only aggregate token counts are stored.",
    ],
  };
}

export function resolveProfile(
  config: CleverfitConfig,
  dataDir: string,
  requestedId: string | null | undefined,
  envDefault?: string,
): WorkloadProfile {
  const id = requestedId ?? envDefault ?? defaultProfileId(config);
  const local = loadLocalProfile(dataDir, id);
  if (local) return local;
  const workload = config.workloads[id];
  if (!workload) {
    throw new ConfigError(
      `Unknown workload profile "${id}". Configured profiles: ${Object.keys(config.workloads).sort().join(", ") || "none"}.`,
    );
  }
  validateShares(
    {
      input: workload.input,
      output: workload.output,
      cacheRead: workload.cacheRead,
      cacheWrite: workload.cacheWrite,
    },
    `workloads.${id}`,
  );
  return {
    id,
    shares: {
      input: workload.input,
      output: workload.output,
      cacheRead: workload.cacheRead,
      cacheWrite: workload.cacheWrite,
    },
    contextP95: workload.contextP95,
    timeMix: workload.timeMix,
    monthly: workload.monthly,
    provenance: workload.provenance ?? "config",
    assumptions: workload.assumptions ?? [],
  };
}
