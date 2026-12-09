import type { CleverfitConfig, PricingConfig } from "../config/types";
import type {
  CacheFallback,
  CatalogOffer,
  EffectivePrice,
  FundingSource,
  PriceTier,
  WorkloadProfile,
} from "../types";
import { round } from "../util/text";

export interface PriceInputs {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface PricingContext {
  config: CleverfitConfig;
  profile: WorkloadProfile;
  fundingSources: Map<string, FundingSource>;
}

export function fundingSourceMap(config: CleverfitConfig): Map<string, FundingSource> {
  const map = new Map<string, FundingSource>();
  for (const source of config.funding.sources) {
    map.set(source.id, {
      id: source.id,
      type: source.type,
      priority: source.priority,
      provider: source.provider ?? undefined,
      providers: source.providers,
      authoritativeSource: source.authoritativeSource ?? undefined,
      plan: source.plan ?? undefined,
      planPriceUsd: source.planPriceUsd ?? undefined,
      period: source.period ?? undefined,
      allowanceSource: source.allowanceSource ?? undefined,
      feePercent: source.feePercent,
    });
  }
  return map;
}

function selectTier(
  tiers: PriceTier[] | undefined,
  contextP95: number | null | undefined,
): { tier: PriceTier | null; assumedAboveLargest: boolean } {
  if (!tiers || tiers.length === 0 || contextP95 === null || contextP95 === undefined) {
    return { tier: null, assumedAboveLargest: false };
  }
  const sorted = [...tiers].sort((a, b) => a.aboveContextTokens - b.aboveContextTokens);
  let selected: PriceTier | null = null;
  for (const tier of sorted) {
    if (contextP95 >= tier.aboveContextTokens) selected = tier;
  }
  const largest = sorted[sorted.length - 1];
  return {
    tier: selected,
    assumedAboveLargest: largest ? contextP95 > largest.aboveContextTokens : false,
  };
}

function tierPrice(
  tier: PriceTier | null,
  base: number | null | undefined,
  key: keyof PriceTier,
): number | null {
  if (!tier) return base ?? null;
  const value = tier[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return base ?? null;
}

function cacheFallback(
  tokenClass: "cacheRead" | "cacheWrite",
  pricing: PricingConfig,
  inputPrice: number,
): { value: number; fallback: CacheFallback } | { exclude: true; policy: string } {
  if (tokenClass === "cacheRead") {
    const policy = pricing.cacheReadUnknown;
    if (policy === "exclude") return { exclude: true, policy };
    if (policy === "manual") {
      const value = pricing.cacheReadManual ?? 0;
      return {
        value,
        fallback: {
          tokenClass,
          policy: "manual",
          value,
          direction: "cache reads use the configured manual fallback",
        },
      };
    }
    if (policy === "input") {
      return {
        value: inputPrice,
        fallback: {
          tokenClass,
          policy: "input",
          value: inputPrice,
          direction:
            "cache reads costed at the input price; this likely overstates the cache price",
        },
      };
    }
    const value = inputPrice * pricing.cacheReadFraction;
    return {
      value,
      fallback: {
        tokenClass,
        policy: "fraction",
        value,
        direction: `cache reads costed at ${(pricing.cacheReadFraction * 100).toFixed(2)}% of input; actual may be higher or lower`,
      },
    };
  }
  const policy = pricing.cacheWriteUnknown;
  if (policy === "exclude") return { exclude: true, policy };
  if (policy === "manual") {
    const value = pricing.cacheWriteManual ?? 0;
    return {
      value,
      fallback: {
        tokenClass,
        policy: "manual",
        value,
        direction: "cache writes use the configured manual fallback",
      },
    };
  }
  if (policy === "fraction") {
    const value = inputPrice * pricing.cacheWriteFraction;
    return {
      value,
      fallback: {
        tokenClass,
        policy: "fraction",
        value,
        direction: `cache writes costed at ${(pricing.cacheWriteFraction * 100).toFixed(2)}% of input; actual may be higher or lower`,
      },
    };
  }
  return {
    value: inputPrice,
    fallback: {
      tokenClass,
      policy: "input",
      value: inputPrice,
      direction: "cache writes costed at the input price; actual may be higher",
    },
  };
}

function zeroEffective(): EffectivePrice["effective"] {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, blended: 0 };
}

export function effectivePrice(
  offer: CatalogOffer,
  ctx: PricingContext,
  modelName = "",
): EffectivePrice {
  const pricing = ctx.config.pricing;
  const shares = ctx.profile.shares;
  const funding = offer.fundingSourceId ? ctx.fundingSources.get(offer.fundingSourceId) : null;
  const fundingClass = funding?.type ?? offer.fundingClass ?? "payg";
  const notes: string[] = [];
  const cacheFallbacks: CacheFallback[] = [];
  const base = offer.price;

  const { tier, assumedAboveLargest } = selectTier(base.contextTiers, ctx.profile.contextP95);
  const tierInput = tierPrice(tier, base.input, "input") ?? base.input;
  const tierOutput = tierPrice(tier, base.output, "output") ?? base.output;
  const tierCacheRead = tierPrice(tier, base.cacheRead, "cacheRead");
  const tierCacheWrite = tierPrice(tier, base.cacheWrite, "cacheWrite");

  let unavailableReason: string | null = null;
  let cacheRead = tierCacheRead;
  if (cacheRead === null || cacheRead === undefined) {
    if (shares.cacheRead > 0) {
      const fallback = cacheFallback("cacheRead", pricing, tierInput);
      if ("exclude" in fallback) {
        unavailableReason = `cache-read price is missing and the configured policy is "${fallback.policy}"`;
        cacheRead = 0;
      } else {
        cacheRead = fallback.value;
        cacheFallbacks.push(fallback.fallback);
      }
    } else {
      cacheRead = 0;
    }
  }
  let cacheWrite = tierCacheWrite;
  if (cacheWrite === null || cacheWrite === undefined) {
    if (shares.cacheWrite > 0) {
      const fallback = cacheFallback("cacheWrite", pricing, tierInput);
      if ("exclude" in fallback) {
        unavailableReason = unavailableReason
          ? `${unavailableReason}; cache-write price is missing and the configured policy is "${fallback.policy}"`
          : `cache-write price is missing and the configured policy is "${fallback.policy}"`;
        cacheWrite = 0;
      } else {
        cacheWrite = fallback.value;
        cacheFallbacks.push(fallback.fallback);
      }
    } else {
      cacheWrite = 0;
    }
  }

  const multipliers = base.timeMultipliers ?? [];
  const peakFactor =
    multipliers.length > 0 ? Math.max(...multipliers.map((item) => item.factor)) : null;
  const peakShare = ctx.profile.timeMix?.peakShare ?? 0;
  const weightedFactor = peakFactor === null ? 1 : 1 + peakShare * (peakFactor - 1);
  if (peakFactor !== null) {
    notes.push(
      `Time-of-day multiplier up to ${peakFactor.toFixed(2)}x; workload assumes ${(peakShare * 100).toFixed(0)}% peak usage, weighted ${weightedFactor.toFixed(3)}x.`,
    );
  }

  const listInput = tierInput * weightedFactor;
  const listOutput = tierOutput * weightedFactor;
  const listCacheRead = cacheRead * weightedFactor;
  const listCacheWrite = cacheWrite * weightedFactor;
  const listBlended =
    shares.input * listInput +
    shares.output * listOutput +
    shares.cacheRead * listCacheRead +
    shares.cacheWrite * listCacheWrite;

  let effective: EffectivePrice["effective"];
  let allowanceConsumption: number | null = null;
  let monthlyListCost: number | null = null;
  let monthlyEffectiveCost: number | null = null;
  let planOutlay: number | null = null;
  let planAllowance: number | null = null;
  let planAllowancePlan: string | null = null;

  if (!funding) {
    unavailableReason = unavailableReason ?? `no funding source was resolved for offer ${offer.id}`;
    effective = zeroEffective();
  } else if (fundingClass === "free") {
    effective = {
      input: listInput,
      output: listOutput,
      cacheRead: listCacheRead,
      cacheWrite: listCacheWrite,
      blended: listBlended,
    };
    notes.push("Free offer: every explicit token class is zero; no fee and no allowance apply.");
  } else if (fundingClass === "payg") {
    const factor = 1 + funding.feePercent / 100;
    effective = {
      input: listInput * factor,
      output: listOutput * factor,
      cacheRead: listCacheRead * factor,
      cacheWrite: listCacheWrite * factor,
      blended: listBlended * factor,
    };
    if (funding.feePercent > 0) {
      notes.push(
        `Pay-as-you-go: list price × (1 + ${funding.feePercent.toFixed(2)}% fee) = ${factor.toFixed(4)}×.`,
      );
    }
  } else {
    planOutlay = funding.planPriceUsd ?? null;
    const allowance = offer.allowance;
    if (allowance && allowance.amount > 0 && planOutlay !== null) {
      if (funding.plan && allowance.plan && funding.plan !== allowance.plan) {
        unavailableReason = `offer allowance is for plan "${allowance.plan}" but funding source "${funding.id}" selects plan "${funding.plan}"`;
        effective = zeroEffective();
      } else {
        planAllowance = allowance.amount;
        planAllowancePlan = allowance.plan;
        const ratio = planOutlay / allowance.amount;
        effective = {
          input: listInput * ratio,
          output: listOutput * ratio,
          cacheRead: listCacheRead * ratio,
          cacheWrite: listCacheWrite * ratio,
          blended: listBlended * ratio,
        };
        monthlyEffectiveCost = planOutlay;
        notes.push(
          `Subscription: allocated rate list × plan $${planOutlay.toFixed(2)}/${allowance.plan} allowance $${allowance.amount.toFixed(2)}/month = ${ratio.toFixed(4)}×; this is not an incremental bill.`,
        );
        notes.push(
          "Allowance consumption is exclusive use: the share of the shared monthly allowance this model would consume if it were the only paid model.",
        );
      }
    } else {
      unavailableReason =
        allowance === null || !allowance
          ? "subscription has no published per-model monthly allowance; effective price is unavailable"
          : planOutlay === null
            ? "subscription has no plan price; effective price is unavailable"
            : "subscription allowance is zero; effective price is unavailable";
      effective = zeroEffective();
      if (planOutlay !== null) {
        monthlyEffectiveCost = planOutlay;
        notes.push(
          `Plan outlay is $${planOutlay.toFixed(2)}/month even though no per-token effective rate is available.`,
        );
      }
    }
  }

  if (ctx.profile.monthly) {
    const tokens = ctx.profile.monthly;
    monthlyListCost =
      (tokens.inputTokens / 1_000_000) * listInput +
      (tokens.outputTokens / 1_000_000) * listOutput +
      (tokens.cacheReadTokens / 1_000_000) * listCacheRead +
      (tokens.cacheWriteTokens / 1_000_000) * listCacheWrite;
    if (fundingClass === "free") {
      monthlyEffectiveCost = monthlyListCost;
    }
    if (fundingClass === "payg") {
      monthlyEffectiveCost = monthlyListCost * (1 + (funding?.feePercent ?? 0) / 100);
    }
    if (fundingClass === "subscription" && planAllowance && planAllowance > 0) {
      allowanceConsumption = monthlyListCost / planAllowance;
      if (allowanceConsumption > 1) {
        notes.push(
          `Exclusive-use consumption ${(allowanceConsumption * 100).toFixed(1)}% exceeds the monthly allowance.`,
        );
      }
    }
  }

  if (tier) {
    notes.push(
      `Context tier above ${tier.aboveContextTokens.toLocaleString("en-US")} tokens selected from workload context p95 ${ctx.profile.contextP95?.toLocaleString("en-US") ?? "n/a"}.`,
    );
  }
  if (assumedAboveLargest) {
    notes.push(
      "Workload context p95 is above the largest published tier; the largest tier is used and the assumption is flagged.",
    );
  }
  if (ctx.profile.contextP95 === null || ctx.profile.contextP95 === undefined) {
    if (base.contextTiers && base.contextTiers.length > 0) {
      notes.push("Workload has no context assumption; base tier prices are used.");
    }
  }
  if (cacheFallbacks.length > 0) {
    notes.push(
      "Cost is estimated because at least one cache price is missing; see the cache fallback entries for direction.",
    );
  }
  if (modelName) {
    notes.push(`Model: ${modelName}.`);
  }

  const blendedEffective =
    shares.input * effective.input +
    shares.output * effective.output +
    shares.cacheRead * effective.cacheRead +
    shares.cacheWrite * effective.cacheWrite;

  return {
    available: unavailableReason === null,
    unavailableReason: unavailableReason ?? undefined,
    fundingSourceId: offer.fundingSourceId ?? funding?.id ?? "unknown",
    fundingClass,
    list: {
      input: round(listInput, 8),
      output: round(listOutput, 8),
      cacheRead: round(listCacheRead, 8),
      cacheWrite: round(listCacheWrite, 8),
      blended: round(listBlended, 8),
    },
    effective: {
      input: round(effective.input, 8),
      output: round(effective.output, 8),
      cacheRead: round(effective.cacheRead, 8),
      cacheWrite: round(effective.cacheWrite, 8),
      blended: round(blendedEffective, 8),
    },
    shares,
    feePercent: funding?.feePercent ?? 0,
    plan: {
      price: funding?.planPriceUsd ?? null,
      period: funding?.period ?? null,
      allowance: planAllowance,
      allowancePlan: planAllowancePlan,
      outlay: planOutlay,
    },
    allowanceConsumption,
    exclusiveUse: true,
    sharedAllowance: fundingClass === "subscription",
    monthly: {
      listCost: monthlyListCost === null ? null : round(monthlyListCost, 6),
      effectiveCost: monthlyEffectiveCost === null ? null : round(monthlyEffectiveCost, 6),
      tokens: ctx.profile.monthly ?? null,
    },
    cacheFallbacks,
    estimate: cacheFallbacks.length > 0,
    contextTier: {
      configured: Boolean(
        base.contextTiers && base.contextTiers.length > 0 && ctx.profile.contextP95,
      ),
      aboveContextTokens: tier?.aboveContextTokens ?? null,
      assumedAboveLargest,
    },
    time: {
      weightedFactor: round(weightedFactor, 6),
      peakFactor,
      peakShare,
    },
    notes,
  };
}
