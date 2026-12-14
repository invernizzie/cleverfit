import type {
  CategoryEntry,
  CategoryResult,
  CategoryThresholds,
  Frontier,
  Recommendations,
  ReportDiff,
  SourceStatus,
} from "../types";
import { modelVariantKey, withScoreVariant } from "../util/text";

export interface CurrentReportState {
  categories: CategoryResult[];
  frontier: Frontier | null;
  thresholds: Record<string, CategoryThresholds>;
  sources: SourceStatus[];
}

interface Placement {
  categoryId: string;
  entry: CategoryEntry;
}

function placements(categories: CategoryResult[]): Map<string, Placement[]> {
  // Keyed by (model, reasoning variant); entries from older
  // recommendations.json files have no scoreVariant and key as the
  // unspecified-variant entry.
  const map = new Map<string, Placement[]>();
  for (const category of categories) {
    for (const entry of category.ranked) {
      const key = modelVariantKey(entry.modelId, entry.scoreVariant ?? null);
      const list = map.get(key) ?? [];
      list.push({ categoryId: category.id, entry });
      map.set(key, list);
    }
  }
  return map;
}

function firstPlacement(list: Placement[] | undefined): Placement | null {
  return list && list.length > 0 ? (list[0] ?? null) : null;
}

function priceChange(
  before: number | null | undefined,
  after: number | null | undefined,
  thresholdPercent: number,
): boolean {
  const b = before ?? null;
  const a = after ?? null;
  if (b === null && a === null) return false;
  if (b === null || a === null) return true;
  if (b === 0) return a !== 0;
  return Math.abs((a - b) / b) * 100 >= thresholdPercent;
}

function sortedEntries(entries: ReportDiff["additions"]): ReportDiff["additions"] {
  return entries.sort(
    (a, b) =>
      a.modelId.localeCompare(b.modelId) ||
      (a.scoreVariant ?? "").localeCompare(b.scoreVariant ?? "") ||
      String(a.from ?? "").localeCompare(String(b.from ?? "")),
  );
}

export function diffReports(
  current: CurrentReportState,
  previous: Recommendations | null,
  priceChangeThresholdPercent: number,
): ReportDiff {
  if (!previous) {
    return {
      available: false,
      reason: "no previous recommendations.json was found; this is the first run",
      additions: [],
      removals: [],
      rankingMoves: [],
      priceChanges: [],
      scoreChanges: [],
      allowanceChanges: [],
      thresholdChanges: [],
      frontierChange: null,
      sourceChanges: [],
    };
  }

  const currentPlacements = placements(current.categories);
  const previousPlacements = placements(previous.categories);
  const additions: ReportDiff["additions"] = [];
  const removals: ReportDiff["removals"] = [];
  const rankingMoves: ReportDiff["rankingMoves"] = [];
  const priceChanges: ReportDiff["priceChanges"] = [];
  const scoreChanges: ReportDiff["scoreChanges"] = [];
  const allowanceChanges: ReportDiff["allowanceChanges"] = [];

  for (const [key, list] of currentPlacements.entries()) {
    const currentFirst = firstPlacement(list);
    const previousList = previousPlacements.get(key);
    const previousFirst = firstPlacement(previousList);
    if (!currentFirst) continue;
    const modelId = currentFirst.entry.modelId;
    const scoreVariant = currentFirst.entry.scoreVariant ?? null;
    if (!previousFirst) {
      additions.push({
        modelId,
        modelName: currentFirst.entry.modelName,
        scoreVariant,
        to: `${currentFirst.categoryId} #${currentFirst.entry.rank}`,
        detail: `New recommendation in ${currentFirst.categoryId}`,
      });
      continue;
    }
    const previousByCategory = new Map(
      (previousList ?? []).map((placement) => [placement.categoryId, placement]),
    );
    for (const placement of list) {
      const previousPlacement = previousByCategory.get(placement.categoryId);
      if (!previousPlacement) {
        additions.push({
          modelId,
          modelName: placement.entry.modelName,
          scoreVariant,
          to: `${placement.categoryId} #${placement.entry.rank}`,
          detail: `New placement in ${placement.categoryId}`,
        });
        continue;
      }
      if (previousPlacement.entry.rank !== placement.entry.rank) {
        rankingMoves.push({
          modelId,
          modelName: placement.entry.modelName,
          scoreVariant,
          from: `${placement.categoryId} #${previousPlacement.entry.rank}`,
          to: `${placement.categoryId} #${placement.entry.rank}`,
          detail: "Rank changed",
        });
      }
    }
    if (
      priceChange(
        previousFirst.entry.price.effective.blended,
        currentFirst.entry.price.effective.blended,
        priceChangeThresholdPercent,
      )
    ) {
      priceChanges.push({
        modelId,
        modelName: currentFirst.entry.modelName,
        scoreVariant,
        from: previousFirst.entry.price.effective.blended,
        to: currentFirst.entry.price.effective.blended,
        detail: `Effective blended price changed by at least ${priceChangeThresholdPercent}%`,
      });
    }
    const previousScore = previousFirst.entry.score;
    const currentScore = currentFirst.entry.score;
    if (previousScore !== currentScore) {
      scoreChanges.push({
        modelId,
        modelName: currentFirst.entry.modelName,
        scoreVariant,
        from: previousScore,
        to: currentScore,
        detail: "Benchmark score changed",
      });
    }
    const previousConsumption = previousFirst.entry.allowanceConsumption;
    const currentConsumption = currentFirst.entry.allowanceConsumption;
    const previousAllowance = previousFirst.entry.price.plan.allowance;
    const currentAllowance = currentFirst.entry.price.plan.allowance;
    if (
      previousConsumption !== currentConsumption ||
      previousAllowance !== currentAllowance ||
      previousFirst.entry.price.plan.outlay !== currentFirst.entry.price.plan.outlay
    ) {
      allowanceChanges.push({
        modelId,
        modelName: currentFirst.entry.modelName,
        scoreVariant,
        from: previousConsumption === null ? null : Number((previousConsumption * 100).toFixed(1)),
        to: currentConsumption === null ? null : Number((currentConsumption * 100).toFixed(1)),
        detail: `Exclusive-use allowance consumption (percent) and/or plan allowance changed; allowance ${previousAllowance ?? "n/a"} -> ${currentAllowance ?? "n/a"} USD/month`,
      });
    }
  }
  for (const [key, list] of previousPlacements.entries()) {
    if (currentPlacements.has(key)) continue;
    const previousFirst = firstPlacement(list);
    if (!previousFirst) continue;
    removals.push({
      modelId: previousFirst.entry.modelId,
      modelName: previousFirst.entry.modelName,
      scoreVariant: previousFirst.entry.scoreVariant ?? null,
      from: `${previousFirst.categoryId} #${previousFirst.entry.rank}`,
      detail: "No longer recommended",
    });
  }

  const thresholdChanges: ReportDiff["thresholdChanges"] = [];
  const thresholdFields: Array<keyof CategoryThresholds> = [
    "minScore",
    "minSpeed",
    "minContext",
    "minRateLimitRpm",
    "scoreDelta",
    "resolvedCeilingUsd",
    "maxResults",
  ];
  for (const [categoryId, thresholds] of Object.entries(current.thresholds)) {
    const before = previous.thresholds[categoryId];
    if (!before) {
      for (const field of thresholdFields) {
        const value = thresholds[field];
        if (typeof value === "number") {
          thresholdChanges.push({ categoryId, field, from: null, to: value });
        }
      }
      continue;
    }
    for (const field of thresholdFields) {
      const beforeValue = before[field] as number | null | undefined;
      const afterValue = thresholds[field] as number | null | undefined;
      const beforeNumber = typeof beforeValue === "number" ? beforeValue : null;
      const afterNumber = typeof afterValue === "number" ? afterValue : null;
      if (beforeNumber !== afterNumber) {
        thresholdChanges.push({ categoryId, field, from: beforeNumber, to: afterNumber });
      }
    }
  }

  let frontierChange: ReportDiff["frontierChange"] = null;
  if (previous.frontier?.modelId !== current.frontier?.modelId) {
    frontierChange = {
      modelId: current.frontier?.modelId ?? "none",
      modelName: current.frontier?.modelName ?? "none",
      scoreVariant: current.frontier?.scoreVariant ?? null,
      from: previous.frontier?.modelName ?? "none",
      to: current.frontier?.modelName ?? "none",
      detail: "Frontier model changed",
    };
  } else if (
    previous.frontier &&
    current.frontier &&
    (previous.frontier.scoreVariant ?? null) !== (current.frontier.scoreVariant ?? null)
  ) {
    frontierChange = {
      modelId: current.frontier.modelId,
      modelName: current.frontier.modelName,
      scoreVariant: current.frontier.scoreVariant ?? null,
      from: withScoreVariant(previous.frontier.modelName, previous.frontier.scoreVariant ?? null),
      to: withScoreVariant(current.frontier.modelName, current.frontier.scoreVariant ?? null),
      detail: "Frontier reasoning variant changed",
    };
  } else if (
    previous.frontier &&
    current.frontier &&
    previous.frontier.score !== current.frontier.score
  ) {
    frontierChange = {
      modelId: current.frontier.modelId,
      modelName: current.frontier.modelName,
      from: previous.frontier.score,
      to: current.frontier.score,
      detail: "Frontier score changed",
    };
  } else if (previous.frontier?.priceBasis !== current.frontier?.priceBasis) {
    frontierChange = {
      modelId: current.frontier?.modelId ?? "none",
      modelName: current.frontier?.modelName ?? "none",
      from: previous.frontier?.priceBasis ?? null,
      to: current.frontier?.priceBasis ?? null,
      detail: "Frontier price basis changed",
    };
  }

  const sourceChanges: ReportDiff["sourceChanges"] = [];
  const previousSources = new Map(
    previous.catalog.sources.map((source) => [source.sourceId, source]),
  );
  for (const source of current.sources) {
    const before = previousSources.get(source.sourceId);
    if (!before) {
      sourceChanges.push({
        sourceId: source.sourceId,
        from: "failed",
        to: source.status,
        detail: "Source is new to the catalog",
      });
    } else if (before.status !== source.status) {
      sourceChanges.push({
        sourceId: source.sourceId,
        from: before.status,
        to: source.status,
        detail: `Status ${before.status} -> ${source.status}`,
      });
    }
  }

  return {
    available: true,
    previousGeneratedAt: previous.generatedAt,
    additions: sortedEntries(additions),
    removals: sortedEntries(removals),
    rankingMoves: sortedEntries(rankingMoves),
    priceChanges: sortedEntries(priceChanges),
    scoreChanges: sortedEntries(scoreChanges),
    allowanceChanges: sortedEntries(allowanceChanges),
    thresholdChanges: thresholdChanges.sort(
      (a, b) => a.categoryId.localeCompare(b.categoryId) || a.field.localeCompare(b.field),
    ),
    frontierChange,
    sourceChanges: sourceChanges.sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
  };
}
