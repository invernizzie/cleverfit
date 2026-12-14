import type { CategoryEvaluation } from "../categories/engine";
import type { CleverfitConfig } from "../config/types";
import type {
  Catalog,
  CategoryEntry,
  CategoryResult,
  CoverageReport,
  Recommendations,
  ReportDiff,
  SourceStatus,
  WorkloadProfile,
} from "../types";
import {
  formatNumber,
  formatPercent,
  formatUsd,
  markdownInline,
  withScoreVariant,
} from "../util/text";
import {
  BUBBLE_PLOT_FILENAME,
  type BubblePlotData,
  bubblePlotAltText,
  bubblePlotCaption,
} from "./bubble-plot";

export interface MarkdownInput {
  recommendations: Recommendations;
  config: CleverfitConfig;
  catalog: Catalog;
  profile: WorkloadProfile;
  evaluation: CategoryEvaluation;
  bubblePlot?: BubblePlotData;
}

function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  return markdownInline(String(value)).trim();
}

function sourceStatusCell(source: SourceStatus): string {
  const detail = source.error ? ` — ${source.error}` : "";
  return `${source.status}${detail}`;
}

function sourceTable(sources: SourceStatus[]): string[] {
  const lines: string[] = [
    "| Source | Status | Last success | Models | Offers | Scores | Snapshot |",
    "|---|---|---|---:|---:|---:|---|",
  ];
  for (const source of sources) {
    lines.push(
      `| ${cell(source.sourceId)} | ${cell(sourceStatusCell(source))} | ${cell(source.lastSuccessAt ?? "never")} | ${cell(source.modelCount ?? 0)} | ${cell(source.offerCount ?? 0)} | ${cell(source.scoreCount ?? 0)} | ${cell(source.snapshot ?? "—")} |`,
    );
  }
  return lines;
}

function fundingCoverage(config: CleverfitConfig): string {
  const parts = config.funding.sources.map((source) => {
    if (source.type === "free") {
      return `${source.id} covers [${source.providers.join(", ")}]`;
    }
    const plan = source.plan ? `, plan ${source.plan}` : "";
    const price = source.planPriceUsd !== null ? `, $${source.planPriceUsd.toFixed(2)}/month` : "";
    const fee = source.feePercent > 0 ? `, ${source.feePercent.toFixed(2)}% fee` : "";
    return `${source.id} = ${source.provider ?? "unconfigured"} (${source.type}${plan}${price}${fee})`;
  });
  return `Funding coverage: ${parts.join("; ")}. Free covers OpenCode Console (opencode) and OpenRouter, not OpenCode Go; Go included models are subscription:go.`;
}

function profileAssumptions(profile: WorkloadProfile): string[] {
  const lines: string[] = [];
  const shares = profile.shares;
  lines.push(
    `Workload mix: ${(shares.input * 100).toFixed(1)}% input, ${(shares.output * 100).toFixed(1)}% output, ${(shares.cacheRead * 100).toFixed(1)}% cache read, ${(shares.cacheWrite * 100).toFixed(1)}% cache write.`,
  );
  if (profile.contextP95 !== null && profile.contextP95 !== undefined) {
    lines.push(`Context p95 assumption: ${profile.contextP95.toLocaleString("en-US")} tokens.`);
  }
  if (profile.monthly) {
    const m = profile.monthly;
    lines.push(
      `Monthly example volume: ${m.inputTokens.toLocaleString("en-US")} input, ${m.outputTokens.toLocaleString("en-US")} output, ${m.cacheReadTokens.toLocaleString("en-US")} cache read, ${m.cacheWriteTokens.toLocaleString("en-US")} cache write tokens.`,
    );
  }
  if (profile.provenance === "example") {
    lines.push(
      "The monthly volume is a documented example, not a claim about any person's usage. Run `cleverfit usage import --opencode` and `cleverfit report --profile <id>` to use local aggregates.",
    );
  } else if (profile.provenance === "local-usage") {
    lines.push(
      "Monthly volume comes from a local aggregate usage import. Only token counts are stored; no prompts or messages.",
    );
  }
  for (const assumption of profile.assumptions ?? []) lines.push(assumption);
  return lines;
}

function bubblePlotSection(data: BubblePlotData): string[] {
  return [
    "## Model landscape",
    "",
    "Overview only — the category tables below remain authoritative. Each bubble is one model-variant, positioned by the effective blended price of its model's selected best paid fundable offer (x, log scale; free offerings are excluded) and headline AA Intelligence Index (y); bubble area encodes speed and bubble colour identifies the lab. Labelled bubbles — the Pareto frontier and category leads (each category's highest-ranked plotted model-variant point) — carry shortened display names (with the reasoning variant in parentheses) coloured by lab; see the caption for the labelled total.",
    "",
    `![${bubblePlotAltText(data)}](${BUBBLE_PLOT_FILENAME})`,
    "",
    markdownInline(bubblePlotCaption(data)),
    "",
  ];
}

function entryRow(entry: CategoryEntry): string {
  const model = `**${cell(withScoreVariant(entry.modelName, entry.scoreVariant))}**<br><code>${cell(entry.modelId)}</code>`;
  const score = entry.score === null ? "—" : entry.score.toFixed(2);
  const speed = entry.speed === null ? "—" : entry.speed.toFixed(1);
  const allowance =
    entry.allowanceConsumption === null
      ? "—"
      : `${(entry.allowanceConsumption * 100).toFixed(1)}% (exclusive)`;
  return `| ${entry.rank} | ${model} | ${cell(entry.provider)} | <code>${cell(entry.offerNativeId)}</code> | ${score} | ${speed} | ${formatUsd(entry.price.effective.blended)} | ${cell(entry.fundingClass)}:${cell(entry.fundingSourceId)} | ${allowance} | ${cell(entry.constraints.join("; "))} |`;
}

function categorySection(
  category: CategoryResult,
  config: CleverfitConfig,
  evaluation: CategoryEvaluation,
): string[] {
  const lines: string[] = [];
  lines.push(`## ${markdownInline(category.name)} — ${markdownInline(category.intendedUse)}`);
  lines.push("");
  lines.push(
    category.rankByFunding === false
      ? `Funding classes: ${category.fundingOrder.map((value) => `\`${value}\``).join(", ")} (eligibility only) · Selection: \`${category.selection}\` (primary) · Qualifying: ${category.qualifyingCount}`
      : `Funding order: ${category.fundingOrder.map((value) => `\`${value}\``).join(" → ")} · Selection: \`${category.selection}\` · Qualifying: ${category.qualifyingCount}`,
  );
  lines.push("");
  const ceiling = category.thresholds.resolvedCeilingUsd;
  lines.push(
    `Thresholds: score floor ${category.thresholds.minScore === null ? "none" : category.thresholds.minScore.toFixed(2)} (${category.thresholds.minScoreRule}); speed floor ${category.thresholds.minSpeed ?? "none"}; context minimum ${category.thresholds.minContext ?? "none"}; rate limit ${category.thresholds.minRateLimitRpm === null ? "none" : `≥ ${category.thresholds.minRateLimitRpm} RPM`}; price ceiling ${ceiling === null ? "none" : `${formatUsd(ceiling)}/1M`}; max results ${category.thresholds.maxResults}.`,
  );
  lines.push("");
  if (category.ranked.length === 0) {
    lines.push(
      "**No qualifying model.** The closest candidates and failing dimensions are shown below.",
    );
    if (category.closest.length > 0) {
      lines.push("");
      lines.push("| Model | Failing dimension | Detail | Score | Effective $/1M | Speed |");
      lines.push("|---|---|---|---:|---:|---:|");
      for (const candidate of category.closest) {
        lines.push(
          `| ${cell(withScoreVariant(candidate.modelName, candidate.scoreVariant))}<br><code>${cell(candidate.modelId)}</code> | ${cell(candidate.failingDimension)} | ${cell(candidate.detail)} | ${candidate.score === null ? "—" : candidate.score.toFixed(2)} | ${formatUsd(candidate.priceUsd)} | ${candidate.speed === null ? "—" : candidate.speed.toFixed(1)} |`,
        );
      }
    }
    lines.push("");
    return lines;
  }

  lines.push(
    "| # | Model | Provider | Offer | Score | Speed | Effective $/1M | Funding | Allowance | Constraints |",
  );
  lines.push("|---:|---|---|---|---:|---:|---:|---|---:|---|");
  for (const entry of category.ranked) lines.push(entryRow(entry));
  lines.push("");
  const pick = category.ranked[0];
  if (pick) {
    lines.push(
      `**Recommended pick:** ${markdownInline(withScoreVariant(pick.modelName, pick.scoreVariant))} — ${formatUsd(pick.price.effective.blended)}/1M effective blended.`,
    );
    lines.push("");
    lines.push("Evidence:");
    for (const evidence of pick.evidence) lines.push(`- ${markdownInline(evidence)}`);
    lines.push("");
  }
  if (category.alternatives.length > 0) {
    lines.push("Near misses (one criterion short):");
    for (const alternative of category.alternatives) {
      const entry = alternative.entry;
      lines.push(
        `- **${entry.fundingClass}**: ${markdownInline(withScoreVariant(entry.modelName, entry.scoreVariant))} — score ${entry.score === null ? "unscored" : entry.score.toFixed(2)}, ${formatUsd(entry.price.effective.blended)}/1M effective blended${entry.allowanceConsumption === null ? "" : `, ${(entry.allowanceConsumption * 100).toFixed(1)}% exclusive-use allowance`}; failed ${markdownInline(alternative.failingDimension)}: ${markdownInline(alternative.detail)}.`,
      );
    }
    lines.push("");
  }
  if (category.ranked.length > 0 && category.ranked[0]?.price.plan.outlay !== null) {
    lines.push(
      `> Subscription accounting: plan outlay ${formatUsd(category.ranked[0]?.price.plan.outlay, 2)}/month is a fixed outlay; the allocated rate is for comparison, not an incremental bill. Allowance consumption is exclusive use and is not summed into a portfolio.`,
    );
    lines.push("");
  }
  for (const note of category.notes) {
    lines.push(`- ${markdownInline(note)}`);
  }
  if (category.notes.length > 0) lines.push("");
  if (category.excludedCount > 0) {
    lines.push(
      `${category.excludedCount} offer(s) were excluded from this category; see coverage for the recorded reasons (showing up to ${config.coverage.maxItemsPerSection}).`,
    );
    lines.push("");
  }
  if (category.thresholds.minScoreRule !== "none" && !evaluation.frontier) {
    lines.push("_No frontier was available, so frontier-derived thresholds were not applied._");
    lines.push("");
  }
  return lines;
}

function frontierSection(evaluation: CategoryEvaluation, config: CleverfitConfig): string[] {
  const lines: string[] = ["## Frontier and calibration", ""];
  const frontier = evaluation.frontier;
  if (!frontier) {
    lines.push("No frontier model could be determined from the current catalog.");
    const pinnedId = config.catalog.frontierModel ?? null;
    const note =
      evaluation.frontierNote ??
      (pinnedId
        ? `Pinned frontier model ${pinnedId} could not be determined in the ${config.catalog.frontierScope} scope; no frontier was determined.`
        : null);
    if (note) {
      lines.push("");
      lines.push(`- ${markdownInline(note)}`);
      lines.push("");
    }
  } else {
    lines.push(
      "| Frontier | Score | Speed | Scope | List blend | Effective blend | Basis | Offer | Offer variant | Funding | Fetched |",
    );
    lines.push("|---|---:|---:|---|---:|---:|---|---|---|---|---|");
    lines.push(
      `| ${cell(withScoreVariant(frontier.modelName, frontier.scoreVariant))}<br><code>${cell(frontier.modelId)}</code> | ${frontier.score.toFixed(2)} | ${frontier.speed === null ? "—" : frontier.speed.toFixed(1)} | ${frontier.scope} | ${formatUsd(frontier.listBlended)} | ${formatUsd(frontier.effectiveBlended)} | ${frontier.priceBasis} | ${cell(frontier.offerId ?? "—")} | ${cell(frontier.variant ?? "standard")} | ${cell(frontier.fundingSourceId ?? "—")} | ${cell(frontier.fetchedAt ?? "—")} |`,
    );
    lines.push("");
    for (const note of frontier.notes) lines.push(`- ${markdownInline(note)}`);
    lines.push("");
  }

  lines.push(
    "| Category | Score floor | Score rule | Speed floor | Context min | Price ceiling | Max results |",
  );
  lines.push("|---|---:|---|---:|---:|---:|---:|");
  for (const category of evaluation.categories) {
    const thresholds = category.thresholds;
    lines.push(
      `| ${cell(category.name)} | ${thresholds.minScore === null ? "none" : thresholds.minScore.toFixed(2)} | ${thresholds.minScoreRule} | ${thresholds.minSpeed ?? "none"} | ${thresholds.minContext ?? "none"} | ${thresholds.resolvedCeilingUsd === null ? "none" : formatUsd(thresholds.resolvedCeilingUsd)} | ${thresholds.maxResults} |`,
    );
  }
  lines.push("");
  lines.push("Calibration:");
  lines.push("");
  if (evaluation.calibration.rows.length === 0) {
    lines.push("No calibration examples are configured.");
  } else {
    lines.push("| Example | Expected | Current placement | Score | Effective $/1M |");
    lines.push("|---|---|---|---:|---:|");
    for (const row of evaluation.calibration.rows) {
      lines.push(
        `| ${cell(row.example)} | ${cell(row.expected)} | ${cell(row.placement)} | ${row.score === null ? "—" : row.score.toFixed(2)} | ${formatUsd(row.effectivePriceUsd)} |`,
      );
    }
  }
  lines.push("");
  for (const note of evaluation.calibration.notes) lines.push(`- ${markdownInline(note)}`);
  if (evaluation.calibration.notes.length > 0) lines.push("");
  if (frontier?.priceBasis === "list") {
    lines.push(
      "Relative ceilings use the frontier's published list-price blend, not its subscription-effective blend; a subsidy does not make the capability-cost target artificially low.",
    );
  } else {
    lines.push("Relative ceilings use the configured subscription-effective frontier price basis.");
  }
  lines.push("");
  return lines;
}

function diffSection(diff: ReportDiff): string[] {
  const lines: string[] = ["## Change diff", ""];
  if (!diff.available) {
    lines.push(`No diff: ${diff.reason ?? "no previous run"}.`);
    lines.push("");
    return lines;
  }
  lines.push(`Compared with recommendations generated ${diff.previousGeneratedAt ?? "unknown"}.`);
  lines.push("");
  const block = (
    title: string,
    entries: Array<{
      modelId: string;
      modelName: string;
      scoreVariant?: string | null;
      from?: string | number | null;
      to?: string | number | null;
      detail: string;
    }>,
    fromLabel = "Before",
    toLabel = "After",
  ) => {
    if (entries.length === 0) return;
    lines.push(`### ${title}`);
    lines.push("");
    lines.push(`| Model | ${fromLabel} | ${toLabel} | Detail |`);
    lines.push("|---|---|---|---|");
    for (const entry of entries) {
      lines.push(
        `| ${cell(withScoreVariant(entry.modelName, entry.scoreVariant ?? null))}<br><code>${cell(entry.modelId)}</code> | ${cell(entry.from ?? "—")} | ${cell(entry.to ?? "—")} | ${cell(entry.detail)} |`,
      );
    }
    lines.push("");
  };
  block("Ranking moves", diff.rankingMoves, "Previous placement", "Current placement");
  block("New recommendations", diff.additions, "Previous", "Current placement");
  block("Removed recommendations", diff.removals, "Previous placement", "Current");
  block("Price changes", diff.priceChanges, "Previous $/1M", "Current $/1M");
  block("Score changes", diff.scoreChanges, "Previous score", "Current score");
  block("Allowance changes", diff.allowanceChanges, "Previous", "Current");
  if (diff.thresholdChanges.length > 0) {
    lines.push("### Threshold changes");
    lines.push("");
    lines.push("| Category | Field | Previous | Current |");
    lines.push("|---|---|---:|---:|");
    for (const change of diff.thresholdChanges) {
      lines.push(
        `| ${cell(change.categoryId)} | ${cell(change.field)} | ${cell(change.from ?? "—")} | ${cell(change.to ?? "—")} |`,
      );
    }
    lines.push("");
  }
  if (diff.frontierChange) {
    lines.push(
      `**Frontier:** ${markdownInline(diff.frontierChange.detail)}: ${markdownInline(String(diff.frontierChange.from ?? "—"))} → ${markdownInline(String(diff.frontierChange.to ?? "—"))}.`,
    );
    lines.push("");
  }
  if (diff.sourceChanges.length > 0) {
    lines.push("### Source changes");
    lines.push("");
    lines.push("| Source | Previous | Current | Detail |");
    lines.push("|---|---|---|---|");
    for (const change of diff.sourceChanges) {
      lines.push(
        `| ${cell(change.sourceId)} | ${cell(change.from)} | ${cell(change.to)} | ${cell(change.detail)} |`,
      );
    }
    lines.push("");
  }
  const total =
    diff.rankingMoves.length +
    diff.additions.length +
    diff.removals.length +
    diff.priceChanges.length +
    diff.scoreChanges.length +
    diff.allowanceChanges.length +
    diff.thresholdChanges.length +
    (diff.frontierChange ? 1 : 0) +
    diff.sourceChanges.length;
  if (total === 0) {
    lines.push("No material changes since the previous run.");
    lines.push("");
  }
  return lines;
}

function coverageSection(coverage: CoverageReport, config: CleverfitConfig): string[] {
  const lines: string[] = ["## Coverage", ""];
  lines.push("| Area | Count |");
  lines.push("|---|---:|");
  lines.push(`| Unmatched models | ${coverage.counts.unmatchedModels ?? 0} |`);
  lines.push(`| Unscored fundable models | ${coverage.counts.unscoredModels ?? 0} |`);
  lines.push(`| Stale/skipped sources | ${coverage.counts.staleSources ?? 0} |`);
  lines.push(`| Failed sources | ${coverage.counts.failedSources ?? 0} |`);
  lines.push(`| Missing cache prices | ${coverage.counts.missingCachePrices ?? 0} |`);
  lines.push(`| Excluded offers | ${coverage.counts.excludedOffers ?? 0} |`);
  lines.push(`| Reference-only offers | ${coverage.counts.referenceOnlyOffers ?? 0} |`);
  lines.push(`| Unmatched benchmark rows | ${coverage.counts.unmatchedBenchmarks ?? 0} |`);
  lines.push("");
  if (coverage.notes.length > 0) {
    for (const note of coverage.notes) lines.push(`- ${markdownInline(note)}`);
    lines.push("");
  }
  const capNote = (shown: number, total: number) =>
    shown < total
      ? `Showing ${shown} of ${total} (configured cap ${config.coverage.maxItemsPerSection}).`
      : "";
  if (coverage.warnings.length > 0) {
    lines.push("### Catalog and source warnings");
    lines.push("");
    lines.push(capNote(coverage.warnings.length, coverage.counts.catalogWarnings ?? 0));
    lines.push("");
    lines.push("| Source | Kind | Detail |");
    lines.push("|---|---|---|");
    for (const warning of coverage.warnings) {
      lines.push(`| ${cell(warning.sourceId)} | ${cell(warning.kind)} | ${cell(warning.detail)} |`);
    }
    lines.push("");
  }
  if (coverage.unmatchedModels.length > 0) {
    lines.push("### Unmatched models");
    lines.push("");
    lines.push(capNote(coverage.unmatchedModels.length, coverage.counts.unmatchedModels ?? 0));
    lines.push("");
    lines.push("| Source | Native id | Name | Provider | Reason | Candidate |");
    lines.push("|---|---|---|---|---|---|");
    for (const model of coverage.unmatchedModels) {
      const candidate = model.candidates[0];
      lines.push(
        `| ${cell(model.sourceId)} | ${cell(model.sourceNativeId)} | ${cell(model.name)} | ${cell(model.provider ?? "—")} | ${cell(model.reason)} | ${candidate ? `${cell(candidate.canonicalId)} (${candidate.similarity.toFixed(2)})` : "—"} |`,
      );
    }
    lines.push("");
  }
  if (coverage.unscoredModels.length > 0) {
    lines.push("### Unscored fundable models");
    lines.push("");
    lines.push(capNote(coverage.unscoredModels.length, coverage.counts.unscoredModels ?? 0));
    lines.push("");
    lines.push("| Model | Model id | Has fundable offer |");
    lines.push("|---|---|---|");
    for (const model of coverage.unscoredModels) {
      lines.push(
        `| ${cell(model.modelName)} | ${cell(model.modelId)} | ${model.hasFundableOffer ? "yes" : "no"} |`,
      );
    }
    lines.push("");
  }
  if (coverage.missingCachePrices.length > 0) {
    lines.push("### Missing cache prices (estimated)");
    lines.push("");
    lines.push(
      capNote(coverage.missingCachePrices.length, coverage.counts.missingCachePrices ?? 0),
    );
    lines.push("");
    lines.push("| Model | Provider | Token class | Fallback |");
    lines.push("|---|---|---|---|");
    for (const missing of coverage.missingCachePrices) {
      lines.push(
        `| ${cell(missing.modelName)}<br><code>${cell(missing.modelId)}</code> | ${cell(missing.provider)} | ${cell(missing.tokenClass)} | ${cell(missing.fallback)} |`,
      );
    }
    lines.push("");
  }
  if (coverage.excludedOffers.length > 0) {
    lines.push("### Excluded offers");
    lines.push("");
    lines.push(capNote(coverage.excludedOffers.length, coverage.counts.excludedOffers ?? 0));
    lines.push("");
    lines.push("| Model | Offer | Funding class | Reason |");
    lines.push("|---|---|---|---|");
    for (const exclusion of coverage.excludedOffers) {
      lines.push(
        `| ${cell(exclusion.modelName)}<br><code>${cell(exclusion.modelId)}</code> | ${cell(exclusion.offerId)} | ${cell(exclusion.fundingClass ?? "invalid")} | ${cell(exclusion.reason)} |`,
      );
    }
    lines.push("");
  }
  if (coverage.referenceOnlyOffers.length > 0) {
    lines.push("### Reference-only offers");
    lines.push("");
    lines.push(
      capNote(coverage.referenceOnlyOffers.length, coverage.counts.referenceOnlyOffers ?? 0),
    );
    lines.push("");
    lines.push("| Provider | Offer | Reason |");
    lines.push("|---|---|---|");
    for (const offer of coverage.referenceOnlyOffers) {
      lines.push(`| ${cell(offer.provider)} | ${cell(offer.offerId)} | ${cell(offer.reason)} |`);
    }
    lines.push("");
  }
  if (coverage.unmatchedBenchmarks.length > 0) {
    lines.push("### Unmatched benchmark rows");
    lines.push("");
    lines.push(
      capNote(coverage.unmatchedBenchmarks.length, coverage.counts.unmatchedBenchmarks ?? 0),
    );
    lines.push("");
    lines.push("| Source | Name | Slug | Score name |");
    lines.push("|---|---|---|---|");
    for (const row of coverage.unmatchedBenchmarks) {
      lines.push(
        `| ${cell(row.source)} | ${cell(row.name)} | ${cell(row.slug ?? "—")} | ${cell(row.scoreName)} |`,
      );
    }
    lines.push("");
  }
  return lines;
}

function methodologySection(input: MarkdownInput): string[] {
  const { recommendations, profile, config } = input;
  const lines: string[] = ["## Methodology", ""];
  const optedOutNames = recommendations.categories
    .filter((category) => category.rankByFunding === false)
    .map((category) => markdownInline(category.name));
  const optedOutList = optedOutNames.join(", ");
  lines.push(
    "cleverfit is an advisory analysis tool. It does not route requests, choose a model per request, call a model provider, or change any agent configuration.",
  );
  lines.push("");
  lines.push("Pricing:");
  lines.push("");
  lines.push(
    `- All prices are USD per 1M tokens. The blended price is computed from the configured workload shares (${(profile.shares.input * 100).toFixed(1)}% input, ${(profile.shares.output * 100).toFixed(1)}% output, ${(profile.shares.cacheRead * 100).toFixed(1)}% cache read, ${(profile.shares.cacheWrite * 100).toFixed(1)}% cache write); no provider-published blend is assumed.`,
  );
  lines.push(
    `- Funding order: ${config.funding.order.join(" → ")}. Priority applies only after a candidate meets the category's capability and eligibility criteria.${
      optedOutNames.length > 0
        ? ` Categories that opt out of funding ranking (${optedOutList}) use funding class as eligibility only there — it is not a ranking key in those categories.`
        : ""
    }`,
  );
  lines.push(`- ${markdownInline(fundingCoverage(config))}`);
  lines.push(
    "- Pay-as-you-go: effective = list × (1 + fee / 100). Subscription: allocated rate = list × plan price / per-model monthly allowance; the plan outlay is shown separately and is not an incremental bill.",
  );
  lines.push(
    "- Allowance consumption is labeled exclusive use: the share of a shared monthly allowance this model would consume if it were the only paid model. Category picks are never summed into a portfolio.",
  );
  lines.push(
    `- Missing cache-read prices use the configured "${config.pricing.cacheReadUnknown}" policy${config.pricing.cacheReadUnknown === "fraction" ? ` (${(config.pricing.cacheReadFraction * 100).toFixed(2)}% of input)` : ""}; missing cache-write prices use "${config.pricing.cacheWriteUnknown}". Estimated prices are flagged with the direction of the estimate.`,
  );
  lines.push(
    "- Context tiers are selected from the profile's context p95. Time-of-day multipliers default to the base price unless the profile carries a peak share; the peak factor is shown when one exists.",
  );
  lines.push(
    optedOutNames.length > 0
      ? `- Relative ceilings use the frontier's published list-price blend by default. Ranking still prefers free and already-paid subscription offers by funding order, except in ${optedOutList}, which rank by their selection strategy first.`
      : "- Relative ceilings use the frontier's published list-price blend by default. Ranking still prefers free and already-paid subscription offers by funding order.",
  );
  lines.push("");
  lines.push("Ranking:");
  lines.push("");
  lines.push(
    `- Within a category, eligible candidates from every funding class are pooled and ranked together: funding order first (free, then subscription, then pay-as-you-go as configured), then effective blended price, then the category selection strategy, then model id, reasoning variant, and offer id. One ranked entry per (model, reasoning variant) at the shared offer price, using its representative offer by funding order and price; each reasoning variant is ranked as its own entry. Batch offers are never category representatives: the representative is the best non-batch offer, and a (model, reasoning variant) with only batch offers has no ranked or near-miss entry. Tie-breaks are deterministic.${
      optedOutNames.length > 0
        ? ` Categories that opt out of funding ranking (${optedOutList}) instead rank by the category selection strategy first — for best_score and best_score_under_ceiling, score descending, then effective blended price, then speed — then model id, reasoning variant, and offer id; funding class is not a ranking key there and their representative offer is the lowest effective price.`
        : ""
    }`,
  );
  lines.push(
    "- Models failing exactly one criterion are listed as near misses (one criterion short), ordered by relative shortfall on the failing dimension — score, price, speed, or context — closest first; misses with a missing value, an unavailable price, or a binary (feature/constraint) failure follow numeric misses, with score descending, then effective price, then speed as tie-breaks; a (model, reasoning variant) entry already ranked is not repeated there, with the failing dimension named.",
  );
  lines.push(
    "- The same snapshots and configuration produce the same recommendations and ordering; only timestamps and output paths change.",
  );
  lines.push("");
  lines.push("Data:");
  lines.push("");
  lines.push(
    `- Catalog generated ${recommendations.catalog.generatedAt} with schema version ${recommendations.catalog.schemaVersion}. Source dates are shown above; stale sources fall back to their last successful snapshot.`,
  );
  lines.push(
    "- The Artificial Analysis free tier exposes the headline Intelligence Index and specialist indices where available. Its coding and agentic indices are null on the free tier; missing scores are recorded as unknown, never zero. The headline index is the default capability score.",
  );
  lines.push(
    "- Report generation is offline over stored catalog data and makes no network requests.",
  );
  lines.push(
    "- The model-landscape bubble plot (bubble-plot.svg) is generated offline from the same catalog: effective blended USD per 1M tokens for the model's selected best paid fundable offer (shared across variants; x, log scale; free offerings are excluded), headline AA Intelligence Index (y), speed (bubble area), and lab (bubble colour, per the legend). Each bubble is one model-variant; points it cannot place — including model-variants with only free fundable offers — are counted in its caption; hollow dashed bubbles have unknown speed and are not to scale. Labelled bubbles (by shortened display name with the reasoning variant in parentheses, coloured by lab) are the Pareto frontier and category leads (each category's highest-ranked plotted model-variant point); the caption states how many bubbles are labelled in total.",
  );
  lines.push("");
  lines.push("Privacy:");
  lines.push("");
  lines.push(
    "- Reports and JSON contain public catalog data and aggregate usage assumptions only. They contain no prompts, responses, messages, tool output, API keys, personal identifiers, or raw local usage rows.",
  );
  lines.push(
    "- Secrets are read from environment variables named in configuration and an optional local XDG `.env`; they are never written to snapshots, reports, logs, or the repository.",
  );
  lines.push("");
  return lines;
}

function attributionSection(): string[] {
  return [
    "## Attribution and licenses",
    "",
    "- **Artificial Analysis** (https://artificialanalysis.ai) free Data API provides benchmark scores and performance data. Attribution to Artificial Analysis is required; this report uses that data. cleverfit is not affiliated with or endorsed by Artificial Analysis.",
    "- **models.dev** (https://models.dev) is MIT licensed and provides provider, model, and price metadata.",
    "- **OpenRouter** (https://openrouter.ai) public models API provides live prices and free-model availability; use is subject to OpenRouter's terms.",
    "- **OpenCode** (https://opencode.ai) public model catalog and Go plan data provide list prices and plan allowances; use is subject to OpenCode's terms.",
    "- Raw data remains subject to each source's terms. cleverfit stores point-in-time snapshots locally and does not redistribute proprietary data beyond what the source permits.",
    "",
  ];
}

export function renderMarkdown(input: MarkdownInput): string {
  const { recommendations, profile, evaluation, config } = input;
  const lines: string[] = [];
  lines.push("# cleverfit report");
  lines.push("");
  lines.push(
    `Generated ${recommendations.generatedAt} · cleverfit ${recommendations.cleverfitVersion} · catalog schema ${recommendations.catalog.schemaVersion} · profile \`${profile.id}\` (${profile.provenance})`,
  );
  lines.push("");
  lines.push(
    "> cleverfit is advisory. It does not route requests or change agent configuration. Prices are point-in-time estimates, not a bill.",
  );
  lines.push("");
  lines.push("## Source status");
  lines.push("");
  lines.push(...sourceTable(recommendations.catalog.sources));
  lines.push("");
  lines.push("## Run assumptions");
  lines.push("");
  for (const line of profileAssumptions(profile)) lines.push(`- ${markdownInline(line)}`);
  lines.push("");
  lines.push(
    `- Score name: \`${config.catalog.scoreName}\`; frontier scope: \`${config.catalog.frontierScope}\`; frontier price basis: \`${config.catalog.frontierPriceBasis}\`; frontier model: ${config.catalog.frontierModel ? `\`${config.catalog.frontierModel}\`` : "automatic (highest-scored in scope)"}.`,
  );
  lines.push(`- ${markdownInline(fundingCoverage(config))}`);
  lines.push(
    `- Output is deterministic for the same catalog and configuration apart from timestamps and paths.`,
  );
  lines.push("");
  if (input.bubblePlot) {
    lines.push(...bubblePlotSection(input.bubblePlot));
  }
  for (const category of recommendations.categories) {
    lines.push(...categorySection(category, config, evaluation));
  }
  lines.push(...frontierSection(evaluation, config));
  lines.push(...diffSection(recommendations.diff));
  lines.push(...coverageSection(recommendations.coverage, config));
  lines.push(...methodologySection(input));
  lines.push(...attributionSection());
  return `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

export function renderDiffMarkdown(diff: ReportDiff): string {
  const lines = ["# cleverfit change diff", "", ...diffSection(diff)];
  return `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

export function formatEntrySummary(entry: CategoryEntry): string {
  return `${markdownInline(withScoreVariant(entry.modelName, entry.scoreVariant))} — score ${entry.score === null ? "unscored" : entry.score.toFixed(2)}, ${formatUsd(entry.price.effective.blended)}/1M, ${formatNumber(entry.speed, 1)} tokens/s, ${formatPercent(entry.allowanceConsumption)} allowance`;
}
