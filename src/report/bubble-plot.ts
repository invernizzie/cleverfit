/**
 * Bubble plot ("model landscape") for the Markdown report.
 *
 * Tool choice: hand-authored SVG generated as a plain string from TypeScript.
 * - No new dependency: the repo otherwise depends only on `yaml`. Established
 *   OSS charting libraries were rejected for this job: Chart.js-style canvas
 *   renderers need a DOM/canvas backend (heavy native deps under Bun) and
 *   rasterize, which makes byte-stable golden tests fragile; Vega/Vega-Lite
 *   pull a large dependency tree and render through their own runtime;
 *   d3-selection rendering still needs a DOM. All of them also make offline,
 *   deterministic, text-diffable output harder than authoring SVG directly.
 * - Offline and deterministic: the SVG references no network, CDN, web font,
 *   script, or external image. Coordinates are formatted to fixed precision
 *   and every ordering is sorted, so identical inputs give identical bytes.
 * - Testable/accessible: pure builder + renderer functions; the SVG carries
 *   `<title>`/`<desc>` text and a per-bubble `<title>`, and the report tables
 *   remain authoritative over the picture.
 *
 * Data semantics (one bubble per model, deduplicated across categories):
 * - Universe: every model in the catalog. Exactly one bubble per plotted model.
 * - Offer: the model's selected best *fundable* offer, chosen by the configured
 *   funding order first, then lowest effective blended price, then offer id.
 *   Reference-only offers never supply a bubble (they are not purchasable).
 * - X: that offer's effective blended price in USD per 1M tokens for the run
 *   workload profile (the same `effectivePrice` the tables use), positioned on
 *   an asinh scale with a $0.10 knee so $0 and sub-$0.10 subscription prices
 *   stay distinguishable from multi-dollar prices. (A linear X would crush
 *   the cheap end onto the axis; a log X is undefined at $0 for free models.
 *   The asinh scale is linear near $0 and logarithmic for large prices, and
 *   tick labels are true prices.) Models whose fundable offers have no
 *   available, finite, non-negative effective price are omitted and counted
 *   (`omittedNoFundableOffer`, `omittedNoAvailablePrice`).
 * - Y: headline Artificial Analysis Intelligence Index score
 *   (`artificial_analysis_intelligence_index`), regardless of any other
 *   configured specialist score name, on a linear scale. Models without a
 *   finite headline score are omitted and counted
 *   (`omittedNoHeadlineScore`).
 * - Size: bubble *area* is proportional to speed in output tokens/s
 *   (radius = 2 * sqrt(speed)), matching the speed the tables report
 *   (configured-score row, else headline row, else any row with a speed).
 *   Models with unknown/non-positive speed are still plotted, as hollow
 *   dashed bubbles of a fixed size that is explicitly not to scale, and are
 *   counted (`unknownSpeedCount`).
 * - Colour carries no categorical meaning (single blue fill; hollow vs filled
 *   is a shape distinction, also explained in the legend), so no meaning is
 *   carried by colour alone. Category picks and the frontier may be directly
 *   labelled; every bubble carries its model name and values in `<title>`.
 */

import type { CleverfitConfig } from "../config/types";
import { effectivePrice, fundingSourceMap, type PricingContext } from "../pricing/engine";
import type {
  Catalog,
  CatalogOffer,
  CatalogScore,
  EffectivePrice,
  FundingType,
  WorkloadProfile,
} from "../types";
import { compareStrings, formatUsd, round } from "../util/text";

export const BUBBLE_PLOT_FILENAME = "bubble-plot.svg";
export const HEADLINE_SCORE_NAME = "artificial_analysis_intelligence_index";
export const PRICE_ASINH_KNEE_USD = 0.1;
export const SPEED_RADIUS_COEFF = 2;
export const UNKNOWN_SPEED_RADIUS_PX = 8;
export const LEGEND_SPEEDS_TOK_PER_S = [25, 100, 400] as const;

export const BUBBLE_PLOT_WIDTH = 960;
export const BUBBLE_PLOT_HEIGHT = 680;

const PLOT_LEFT = 92;
const PLOT_RIGHT = BUBBLE_PLOT_WIDTH - 36;
const PLOT_TOP = 64;
const PLOT_BOTTOM = 540;
const LABEL_MAX_CHARS = 30;

export interface BubblePoint {
  modelId: string;
  modelName: string;
  score: number;
  priceUsdPer1m: number;
  /** Output tokens/s, or null when unknown (hollow bubble). */
  speed: number | null;
  radiusPx: number;
  fundingClass: FundingType;
  fundingSourceId: string;
  offerId: string;
  labeled: boolean;
  scoreFetchedAt: string | null;
  offerFetchedAt: string | null;
}

export interface BubblePlotData {
  /** Sorted by modelId ascending; one entry per plotted model. */
  points: BubblePoint[];
  totalModels: number;
  unknownSpeedCount: number;
  omittedNoHeadlineScore: number;
  omittedNoFundableOffer: number;
  omittedNoAvailablePrice: number;
  catalogGeneratedAt: string;
  headlineScoreFetchedFrom: string | null;
  headlineScoreFetchedTo: string | null;
  selectedOfferFetchedFrom: string | null;
  selectedOfferFetchedTo: string | null;
}

export interface BubblePlotInput {
  config: CleverfitConfig;
  catalog: Catalog;
  profile: WorkloadProfile;
  /** Model ids to label directly on the chart (e.g. frontier + category picks). */
  labeledModelIds?: Iterable<string>;
}

/** Bubble radius in px. Area (pi * r^2) is proportional to speed. */
export function radiusForSpeed(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return SPEED_RADIUS_COEFF * Math.sqrt(speed);
}

/** asinh price scale value; 0 maps to 0, larger prices compress logarithmically. */
export function priceScaleValue(priceUsdPer1m: number): number {
  if (!Number.isFinite(priceUsdPer1m)) return Number.NaN;
  return Math.asinh(Math.max(0, priceUsdPer1m) / PRICE_ASINH_KNEE_USD);
}

/** Inverse of {@link priceScaleValue}. */
export function asinhToPrice(scaleValue: number): number {
  return PRICE_ASINH_KNEE_USD * Math.sinh(scaleValue);
}

/** Classic 1/2/5 "nice" step for a range split into roughly `targetTicks` intervals. */
export function niceStep(range: number, targetTicks = 5): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / targetTicks;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / magnitude;
  const step = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return step * magnitude;
}

/** Escape text for SVG element content and attributes; drop XML-invalid controls. */
export function xmlEscape(value: string): string {
  return (
    value
      // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping XML-invalid controls is the purpose
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

function scoreOrder(a: CatalogScore, b: CatalogScore): number {
  // Latest fetch first, then stable alphabetical tie-breaks: input order never matters.
  const byFetched = compareStrings(b.fetchedAt ?? "", a.fetchedAt ?? "");
  if (byFetched !== 0) return byFetched;
  return (
    compareStrings(a.scoreName, b.scoreName) ||
    compareStrings(a.dimension, b.dimension) ||
    compareStrings(a.variant ?? "", b.variant ?? "") ||
    compareStrings(a.source, b.source) ||
    b.score - a.score
  );
}

function pickHeadlineScore(scores: CatalogScore[]): CatalogScore | null {
  const candidates = scores
    .filter((score) => score.scoreName === HEADLINE_SCORE_NAME && Number.isFinite(score.score))
    .sort(scoreOrder);
  return candidates[0] ?? null;
}

function usableSpeed(score: CatalogScore | null | undefined): number | null {
  const speed = score?.speedTokensPerSecond;
  return speed !== null && speed !== undefined && Number.isFinite(speed) && speed > 0
    ? speed
    : null;
}

function pickSpeed(scores: CatalogScore[], configuredScoreName: string): number | null {
  // Mirror the category engine: configured score row, then headline, then any row.
  const sorted = [...scores].sort(scoreOrder);
  const byName = (name: string) =>
    usableSpeed(sorted.find((score) => score.scoreName === name && usableSpeed(score) !== null));
  return (
    byName(configuredScoreName) ??
    byName(HEADLINE_SCORE_NAME) ??
    usableSpeed(sorted.find((score) => usableSpeed(score) !== null))
  );
}

function fetchedRange(values: Array<string | null>): { from: string | null; to: string | null } {
  const present = values.filter(
    (value): value is string => typeof value === "string" && value !== "",
  );
  if (present.length === 0) return { from: null, to: null };
  const sorted = [...present].sort(compareStrings);
  return { from: sorted[0] ?? null, to: sorted[sorted.length - 1] ?? null };
}

export function buildBubblePlotData(input: BubblePlotInput): BubblePlotData {
  const { config, catalog, profile } = input;
  const labeled = new Set(input.labeledModelIds ?? []);
  const pricingCtx: PricingContext = {
    config,
    profile,
    fundingSources: fundingSourceMap(config),
  };
  const fundingOrder = new Map(
    config.funding.order.map((fundingClass, index) => [fundingClass, index]),
  );

  const scoresByModel = new Map<string, CatalogScore[]>();
  for (const score of catalog.scores) {
    const list = scoresByModel.get(score.modelId) ?? [];
    list.push(score);
    scoresByModel.set(score.modelId, list);
  }
  const fundableByModel = new Map<string, CatalogOffer[]>();
  for (const offer of catalog.offers) {
    if (!offer.fundable || !offer.fundingClass) continue;
    const list = fundableByModel.get(offer.modelId) ?? [];
    list.push(offer);
    fundableByModel.set(offer.modelId, list);
  }

  // Unique models, modelId ascending (then name), regardless of catalog order.
  const models = [...catalog.models].sort(
    (a, b) => compareStrings(a.id, b.id) || compareStrings(a.name, b.name),
  );
  const seen = new Set<string>();
  const uniqueModels = models.filter((model) => {
    if (seen.has(model.id)) return false;
    seen.add(model.id);
    return true;
  });

  const points: BubblePoint[] = [];
  let omittedNoHeadlineScore = 0;
  let omittedNoFundableOffer = 0;
  let omittedNoAvailablePrice = 0;

  for (const model of uniqueModels) {
    const scores = scoresByModel.get(model.id) ?? [];
    const headline = pickHeadlineScore(scores);
    if (!headline) {
      omittedNoHeadlineScore += 1;
      continue;
    }
    const offers = fundableByModel.get(model.id) ?? [];
    if (offers.length === 0) {
      omittedNoFundableOffer += 1;
      continue;
    }
    const priced: Array<{ offer: CatalogOffer; price: EffectivePrice }> = [];
    for (const offer of offers) {
      const price = effectivePrice(offer, pricingCtx, model.name);
      const blended = price.effective.blended;
      if (price.available && Number.isFinite(blended) && blended >= 0) {
        priced.push({ offer, price });
      }
    }
    if (priced.length === 0) {
      omittedNoAvailablePrice += 1;
      continue;
    }
    priced.sort((a, b) => {
      const orderA = fundingOrder.get(a.price.fundingClass) ?? fundingOrder.size;
      const orderB = fundingOrder.get(b.price.fundingClass) ?? fundingOrder.size;
      if (orderA !== orderB) return orderA - orderB;
      if (a.price.effective.blended !== b.price.effective.blended) {
        return a.price.effective.blended - b.price.effective.blended;
      }
      return compareStrings(a.offer.id, b.offer.id);
    });
    const best = priced[0];
    if (!best) {
      omittedNoAvailablePrice += 1;
      continue;
    }
    const speed = pickSpeed(scores, config.catalog.scoreName);
    points.push({
      modelId: model.id,
      modelName: model.name,
      score: headline.score,
      priceUsdPer1m: best.price.effective.blended,
      speed,
      radiusPx: speed !== null ? radiusForSpeed(speed) : UNKNOWN_SPEED_RADIUS_PX,
      fundingClass: best.price.fundingClass,
      fundingSourceId: best.price.fundingSourceId,
      offerId: best.offer.id,
      labeled: labeled.has(model.id),
      scoreFetchedAt: headline.fetchedAt ?? null,
      offerFetchedAt: best.offer.sourceFetchedAt ?? null,
    });
  }

  const headlineRange = fetchedRange(points.map((point) => point.scoreFetchedAt));
  const offerRange = fetchedRange(points.map((point) => point.offerFetchedAt));
  return {
    points,
    totalModels: uniqueModels.length,
    unknownSpeedCount: points.filter((point) => point.speed === null).length,
    omittedNoHeadlineScore,
    omittedNoFundableOffer,
    omittedNoAvailablePrice,
    catalogGeneratedAt: catalog.generatedAt,
    headlineScoreFetchedFrom: headlineRange.from,
    headlineScoreFetchedTo: headlineRange.to,
    selectedOfferFetchedFrom: offerRange.from,
    selectedOfferFetchedTo: offerRange.to,
  };
}

function omittedTotal(data: BubblePlotData): number {
  return data.omittedNoHeadlineScore + data.omittedNoFundableOffer + data.omittedNoAvailablePrice;
}

export function bubblePlotAltText(data: BubblePlotData): string {
  return `Bubble plot of effective blended price in USD per 1M tokens (horizontal axis, asinh scale) versus headline AA Intelligence Index (vertical axis). Each bubble is one model; bubble area is proportional to speed in output tokens per second. ${data.points.length} models plotted, ${omittedTotal(data)} omitted.`;
}

function formatFetchedRange(from: string | null, to: string | null): string {
  if (!from) return "unknown";
  const fromDay = from.slice(0, 10);
  const toDay = (to ?? from).slice(0, 10);
  return fromDay === toDay ? fromDay : `${fromDay} to ${toDay}`;
}

export function bubblePlotCaption(data: BubblePlotData): string {
  const plotted = data.points.length;
  const omittedParts = [
    `${data.omittedNoHeadlineScore} with no headline AA Intelligence Index score`,
    `${data.omittedNoFundableOffer} with a headline score but no fundable offer`,
    `${data.omittedNoAvailablePrice} with fundable offers but no available effective price`,
  ];
  return [
    `Bubble plot: one bubble per model (${plotted} plotted of ${data.totalModels} catalog models), ` +
      `positioned by the selected best fundable offer's effective blended price in USD per 1M tokens ` +
      `(x, asinh scale with a $0.10 knee; tick labels are true prices) and headline AA Intelligence Index (y). ` +
      `Bubble area is proportional to speed in output tokens/s (legend references: 25, 100, and 400 tok/s); ` +
      `${data.unknownSpeedCount} plotted model(s) have unknown speed and are drawn as hollow dashed bubbles ` +
      `of a fixed size that is not to scale. ` +
      `Omitted: ${omittedParts.join("; ")}. ` +
      `Data: catalog generated ${data.catalogGeneratedAt}; headline AA scores fetched ` +
      `${formatFetchedRange(data.headlineScoreFetchedFrom, data.headlineScoreFetchedTo)}; ` +
      `selected offers fetched ${formatFetchedRange(data.selectedOfferFetchedFrom, data.selectedOfferFetchedTo)}. ` +
      `The text tables remain authoritative.`,
  ].join("");
}

interface ScoreScale {
  lo: number;
  hi: number;
  ticks: number[];
}

function computeScoreScale(points: BubblePoint[]): ScoreScale {
  if (points.length === 0) {
    return { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] };
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    min = Math.min(min, point.score);
    max = Math.max(max, point.score);
  }
  let lo: number;
  let hi: number;
  if (max > min) {
    const span = max - min;
    lo = min - span * 0.05;
    hi = max + span * 0.05;
  } else {
    const pad = Math.max(5, Math.abs(min) * 0.1);
    lo = min - pad;
    hi = max + pad;
  }
  if (min >= 0 && lo < 0) lo = 0;
  const step = niceStep(hi - lo, 5);
  const tickLo = Math.floor(lo / step) * step;
  const tickHi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let value = tickLo; value <= tickHi + step * 1e-9; value += step) {
    ticks.push(round(value, 6));
  }
  return { lo: round(tickLo, 6), hi: round(tickHi, 6), ticks };
}

interface PriceScale {
  topPrice: number;
  ticks: number[];
  step: number;
}

function computePriceScale(points: BubblePoint[]): PriceScale {
  const maxPrice = points.reduce((acc, point) => Math.max(acc, point.priceUsdPer1m), 0);
  const displayMax = maxPrice > 0 ? maxPrice : 1;
  const step = niceStep(displayMax, 5) || 0.2;
  const count = Math.max(1, Math.ceil(round(displayMax / step, 9)));
  const ticks: number[] = [];
  for (let index = 0; index <= count; index += 1) {
    ticks.push(round(index * step, 10));
  }
  return { topPrice: ticks[ticks.length - 1] ?? 1, ticks, step };
}

function coord(value: number): string {
  return value.toFixed(2);
}

function formatScoreTick(value: number): string {
  const trimmed = value.toFixed(2).replace(/\.?0+$/, "");
  return trimmed === "-0" || trimmed === "" ? "0" : trimmed;
}

function formatPriceTick(value: number, step: number): string {
  if (value === 0) return "$0";
  const decimals = step >= 10 ? 0 : step >= 1 ? 1 : step >= 0.01 ? 2 : step >= 0.001 ? 3 : 4;
  return `$${value.toFixed(decimals)}`;
}

function truncateLabel(name: string): string {
  if (name.length <= LABEL_MAX_CHARS) return name;
  return `${name.slice(0, LABEL_MAX_CHARS - 1).trimEnd()}…`;
}

export function renderBubblePlotSvg(data: BubblePlotData): string {
  const scoreScale = computeScoreScale(data.points);
  const priceScale = computePriceScale(data.points);
  const plotWidth = PLOT_RIGHT - PLOT_LEFT;
  const plotHeight = PLOT_BOTTOM - PLOT_TOP;
  const topScale = priceScaleValue(priceScale.topPrice) || 1;
  const xFor = (price: number) => PLOT_LEFT + (priceScaleValue(price) / topScale) * plotWidth;
  const yFor = (score: number) =>
    PLOT_BOTTOM - ((score - scoreScale.lo) / (scoreScale.hi - scoreScale.lo)) * plotHeight;

  const alt = bubblePlotAltText(data);
  const desc =
    `Scatter bubble plot of ${data.points.length} models. Horizontal axis: effective blended price in USD per 1M tokens ` +
    `for each model's selected best fundable offer, on an asinh scale with a $0.10 knee (tick labels are true prices; $0 sits on the axis). ` +
    `Vertical axis: headline AA Intelligence Index score. ` +
    `Bubble area is proportional to speed in output tokens per second, with legend references at 25, 100, and 400 tok/s. ` +
    `${data.unknownSpeedCount} plotted model(s) have unknown speed and use hollow dashed bubbles of fixed size, not to scale. ` +
    `Omitted: ${data.omittedNoHeadlineScore} with no headline score, ${data.omittedNoFundableOffer} with no fundable offer, ` +
    `${data.omittedNoAvailablePrice} with no available effective price. Category picks and the frontier are labelled by name; ` +
    `every bubble names its model and values in its title. The report tables are authoritative.`;

  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BUBBLE_PLOT_WIDTH}" height="${BUBBLE_PLOT_HEIGHT}" viewBox="0 0 ${BUBBLE_PLOT_WIDTH} ${BUBBLE_PLOT_HEIGHT}" role="img" aria-label="${xmlEscape(alt)}">`,
  );
  lines.push(`<title>${xmlEscape(alt)}</title>`);
  lines.push(`<desc>${xmlEscape(desc)}</desc>`);
  lines.push(
    `<defs><clipPath id="bubble-plot-clip"><rect x="${PLOT_LEFT}" y="${PLOT_TOP}" width="${plotWidth}" height="${plotHeight}"/></clipPath></defs>`,
  );
  lines.push(
    `<rect x="0" y="0" width="${BUBBLE_PLOT_WIDTH}" height="${BUBBLE_PLOT_HEIGHT}" fill="#ffffff"/>`,
  );
  lines.push(
    `<text x="${PLOT_LEFT}" y="30" font-family="sans-serif" font-size="20" font-weight="bold" fill="#111111">Model landscape: effective price vs intelligence</text>`,
  );
  lines.push(
    `<text x="${PLOT_LEFT}" y="48" font-family="sans-serif" font-size="12" fill="#444444">One bubble per model (selected best fundable offer) · bubble area ∝ speed in output tok/s · hollow dashed = speed unknown</text>`,
  );

  for (const tick of priceScale.ticks) {
    const x = coord(xFor(tick));
    lines.push(
      `<line x1="${x}" y1="${PLOT_TOP}" x2="${x}" y2="${PLOT_BOTTOM}" stroke="#dde3e8" stroke-width="1"/>`,
    );
  }
  for (const tick of scoreScale.ticks) {
    const y = coord(yFor(tick));
    lines.push(
      `<line x1="${PLOT_LEFT}" y1="${y}" x2="${PLOT_RIGHT}" y2="${y}" stroke="#dde3e8" stroke-width="1"/>`,
    );
  }

  // Bubbles (clipped to the plot area), in deterministic modelId order.
  lines.push(`<g clip-path="url(#bubble-plot-clip)">`);
  const labelLines: string[] = [];
  for (const point of data.points) {
    const cx = xFor(point.priceUsdPer1m);
    const cy = yFor(point.score);
    const speedText =
      point.speed !== null
        ? `speed ${point.speed.toFixed(1)} output tok/s`
        : "speed unknown (hollow bubble, not to scale)";
    const title =
      `${point.modelName} — AA Intelligence Index ${point.score.toFixed(2)}, ` +
      `effective ${formatUsd(point.priceUsdPer1m)}/1M tokens, ${speedText}, ` +
      `${point.fundingClass} via ${point.fundingSourceId} (${point.offerId})`;
    const known = point.speed !== null;
    const fill = known ? "#0072b2" : "#ffffff";
    const fillOpacity = known ? "0.55" : "0.9";
    const stroke = known ? "#00537f" : "#333333";
    const dash = known ? "" : ` stroke-dasharray="4 3"`;
    const strokeWidth = known ? "1.2" : "1.6";
    lines.push(`<g data-model-id="${xmlEscape(point.modelId)}">`);
    lines.push(`<title>${xmlEscape(title)}</title>`);
    lines.push(
      `<circle cx="${coord(cx)}" cy="${coord(cy)}" r="${coord(point.radiusPx)}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}"${dash}/>`,
    );
    lines.push(`</g>`);
    if (point.labeled) {
      const label = truncateLabel(point.modelName);
      const estimate = label.length * 6.1;
      const minX = PLOT_LEFT + estimate / 2;
      const maxX = PLOT_RIGHT - estimate / 2;
      const labelX =
        minX <= maxX ? Math.min(Math.max(cx, minX), maxX) : (PLOT_LEFT + PLOT_RIGHT) / 2;
      const aboveY = cy - point.radiusPx - 7;
      const labelY = aboveY < PLOT_TOP + 12 ? cy + point.radiusPx + 16 : aboveY;
      labelLines.push(
        `<text x="${coord(labelX)}" y="${coord(labelY)}" font-family="sans-serif" font-size="11" fill="#111111" text-anchor="middle">${xmlEscape(label)}</text>`,
      );
    }
  }
  lines.push(`</g>`);
  lines.push(...labelLines);
  if (data.points.length === 0) {
    lines.push(
      `<text x="${coord((PLOT_LEFT + PLOT_RIGHT) / 2)}" y="${coord((PLOT_TOP + PLOT_BOTTOM) / 2)}" font-family="sans-serif" font-size="13" fill="#444444" text-anchor="middle">No models could be plotted (see caption for omission counts).</text>`,
    );
  }

  lines.push(
    `<rect x="${PLOT_LEFT}" y="${PLOT_TOP}" width="${plotWidth}" height="${plotHeight}" fill="none" stroke="#666666" stroke-width="1"/>`,
  );

  for (const tick of priceScale.ticks) {
    lines.push(
      `<text x="${coord(xFor(tick))}" y="${PLOT_BOTTOM + 18}" font-family="sans-serif" font-size="11" fill="#111111" text-anchor="middle">${xmlEscape(formatPriceTick(tick, priceScale.step))}</text>`,
    );
  }
  for (const tick of scoreScale.ticks) {
    lines.push(
      `<text x="${PLOT_LEFT - 8}" y="${coord(yFor(tick) + 4)}" font-family="sans-serif" font-size="11" fill="#111111" text-anchor="end">${xmlEscape(formatScoreTick(tick))}</text>`,
    );
  }
  lines.push(
    `<text x="${coord((PLOT_LEFT + PLOT_RIGHT) / 2)}" y="${PLOT_BOTTOM + 42}" font-family="sans-serif" font-size="13" fill="#111111" text-anchor="middle">Effective blended price (USD per 1M tokens, asinh scale)</text>`,
  );
  lines.push(
    `<text x="26" y="${coord((PLOT_TOP + PLOT_BOTTOM) / 2)}" font-family="sans-serif" font-size="13" fill="#111111" text-anchor="middle" transform="rotate(-90 26 ${coord((PLOT_TOP + PLOT_BOTTOM) / 2)})">Artificial Analysis Intelligence Index (headline score)</text>`,
  );

  // Bubble-size legend: at least three known reference speeds, plus the hollow style.
  const legendY = BUBBLE_PLOT_HEIGHT - 56;
  lines.push(
    `<text x="${PLOT_LEFT}" y="${legendY - 18}" font-family="sans-serif" font-size="11" font-weight="bold" fill="#111111">Bubble area = speed (output tokens/s):</text>`,
  );
  const legendSlots = [
    ...LEGEND_SPEEDS_TOK_PER_S.map((speed) => ({
      speed,
      radius: radiusForSpeed(speed),
      label: `${speed} tok/s`,
      known: true,
    })),
    {
      speed: null as number | null,
      radius: UNKNOWN_SPEED_RADIUS_PX,
      label: "speed unknown (hollow, not to scale)",
      known: false,
    },
  ];
  const slotWidths = [150, 150, 190, 340];
  let slotX = PLOT_LEFT;
  legendSlots.forEach((item, index) => {
    const cx = slotX + item.radius;
    if (item.known) {
      lines.push(
        `<circle cx="${coord(cx)}" cy="${legendY}" r="${coord(item.radius)}" fill="#0072b2" fill-opacity="0.55" stroke="#00537f" stroke-width="1.2"/>`,
      );
    } else {
      lines.push(
        `<circle cx="${coord(cx)}" cy="${legendY}" r="${coord(item.radius)}" fill="#ffffff" fill-opacity="0.9" stroke="#333333" stroke-width="1.6" stroke-dasharray="4 3"/>`,
      );
    }
    lines.push(
      `<text x="${coord(cx + item.radius + 8)}" y="${legendY + 4}" font-family="sans-serif" font-size="11" fill="#111111">${xmlEscape(item.label)}</text>`,
    );
    slotX += slotWidths[index] ?? 150;
  });

  lines.push(`</svg>`);
  return `${lines.join("\n")}\n`;
}
