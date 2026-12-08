import type { CleverfitConfig } from "../config/types";
import { ConfigError } from "../core/errors";
import { artificialAnalysisAdapter } from "./artificial-analysis";
import { manualAdapter } from "./manual";
import { modelsDevAdapter } from "./modelsdev";
import { openCodeGoAdapter } from "./opencode-go";
import { openRouterAdapter } from "./openrouter";
import type { SourceAdapter } from "./types";

const ADAPTERS: SourceAdapter[] = [
  modelsDevAdapter,
  openRouterAdapter,
  openCodeGoAdapter,
  artificialAnalysisAdapter,
  manualAdapter,
];

const BY_KIND = new Map(ADAPTERS.map((adapter) => [adapter.kind, adapter]));
const DEDICATED_PROVIDERS = new Map(
  ADAPTERS.filter((adapter) => adapter.dedicated && adapter.provider).map((adapter) => [
    adapter.provider as string,
    adapter.kind,
  ]),
);

export function getAdapter(kind: string): SourceAdapter | undefined {
  return BY_KIND.get(kind);
}

export function knownSourceKinds(): string[] {
  return [...BY_KIND.keys()].sort();
}

export function dedicatedProviderForKind(kind: string): string | null {
  const adapter = BY_KIND.get(kind);
  return adapter?.dedicated ? (adapter.provider ?? null) : null;
}

export function validateSourceKinds(config: CleverfitConfig): void {
  for (const source of config.sources) {
    if (!BY_KIND.has(source.kind)) {
      throw new ConfigError(
        `Source "${source.id}" uses unknown kind "${source.kind}". Known kinds: ${knownSourceKinds().join(", ")}.`,
      );
    }
  }
  for (const source of config.funding.sources) {
    if (!source.provider) continue;
    const dedicatedKind = DEDICATED_PROVIDERS.get(source.provider);
    if (!dedicatedKind) continue;
    const matching = config.sources.find((candidate) => candidate.kind === dedicatedKind);
    if (!matching) continue;
    if (source.authoritativeSource === null) {
      throw new ConfigError(
        `Funding source "${source.id}" covers provider "${source.provider}", which has a dedicated adapter. Set authoritative_source to a configured source id of kind "${dedicatedKind}" (for example "${matching.id}").`,
      );
    }
    const authoritative = config.sources.find(
      (candidate) => candidate.id === source.authoritativeSource,
    );
    if (!authoritative || authoritative.kind !== dedicatedKind) {
      throw new ConfigError(
        `Funding source "${source.id}" names authoritative_source "${source.authoritativeSource}", but that source is not a "${dedicatedKind}" adapter.`,
      );
    }
  }
}

export function sourceKindProvider(kind: string): string | null {
  const adapter = BY_KIND.get(kind);
  return adapter?.provider ?? null;
}

export function isDedicatedKind(kind: string): boolean {
  return BY_KIND.get(kind)?.dedicated ?? false;
}
