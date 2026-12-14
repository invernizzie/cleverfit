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
 * Data semantics (one bubble per (model, reasoning variant), deduplicated across categories):
 * - Universe: every model-variant score grouping in the catalog (the distinct
 *   raw variants among a model's score rows; a model with no scores is one
 *   unspecified-variant point). Exactly one bubble per plotted model-variant.
 * - Offer: the model's selected best *paid fundable* offer, chosen by the
 *   configured funding order first, then lowest effective blended price, then
 *   offer id. Free offerings are excluded from the plot entirely (a log price
 *   axis has no position for $0); reference-only offers never supply a bubble
 *   (they are not purchasable). A model whose fundable offers are all free is
 *   omitted and counted separately (`omittedFreeOnlyModels`), with
 *   `totalModels` unchanged.
 * - X: that offer's effective blended price in USD per 1M tokens for the run
 *   workload profile (the same `effectivePrice` the tables use), positioned on
 *   a true log10 scale over positive paid prices: equal price ratios land at
 *   equal axis distances, and tick labels are true prices anchored on the
 *   1/2/5 series per decade. Models whose paid fundable offers have no
 *   available, finite, positive effective price are omitted and counted
 *   (`omittedNoAvailablePrice`); zero/negative prices stay in that bucket.
 * - Y: that variant's headline Artificial Analysis Intelligence Index score
 *   (`artificial_analysis_intelligence_index`), regardless of any other
 *   configured specialist score name, on a linear scale. Model-variant points
 *   without a finite headline score are omitted and counted
 *   (`omittedNoHeadlineScore`).
 * - Size: bubble *area* is proportional to speed in output tokens/s
 *   (radius = 2 * sqrt(speed)), matching the speed the tables report for
 *   that variant (configured-score row, else headline row, else any row of
 *   the same variant with a speed). Model-variant points with
 *   unknown/non-positive speed are still plotted, as hollow dashed bubbles
 *   of a fixed size that is explicitly not to scale, and are counted
 *   (`unknownSpeedCount`).
 * - Colour: bubble fill colour deterministically identifies the lab (see the
 *   lab legend in the SVG; unknown-speed bubbles keep a white hollow fill and
 *   dashed stroke, coloured by lab stroke instead). Colour is never the only
 *   carrier of identity: every bubble's `<title>` names the full model. Lab
 *   identity is grouped case-insensitively (trimmed, lower-cased key via
 *   `labGroupKey`) so casings arriving via colon prefix, creator, or provider
 *   collapse into one legend entry and one colour; the display casing is
 *   `canonicalLabCasing` of the group's plotted points — the most frequent
 *   casing, ties broken lexicographically smallest.
 * - Labels: labelled bubbles are the Pareto frontier (no other plotted point
 *   is both no more expensive and no lower scoring, with at least one
 *   strict) and category leads — each category's highest-ranked plotted
 *   (model, variant) point (its top pick when plotted, otherwise the next
 *   ranked point that is plotted) — plus any caller-supplied frontier pick.
 *   Keeping the set to frontier + leads avoids label crowding; a lab with
 *   neither frontier bubble nor category lead gets no label (it remains in
 *   the legend and in bubble titles). Display labels strip a lab prefix
 *   before a colon when the remainder is non-empty (e.g. "Anthropic: Claude
 *   Fable 5.2" -> "Claude Fable 5.2", with the lab still readable from the
 *   bubble colour), append the short variant form in parentheses when the
 *   point carries a variant ("Claude Fable 5.2 (Max)"), then truncate as
 *   before. Label text is coloured by the bubble's lab colour
 *   darkened to at least 4.5:1 contrast against the white plot background
 *   (`darkenForContrast`; derived from the lab stroke colour for hollow
 *   unknown-speed bubbles), and placed adjacent to its bubble: above/below
 *   with bounded collision stepping, start/end-anchored near the plot edges
 *   rather than centre-clamped away from the bubble. Each label text
 *   carries `data-label-for` with its model id.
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
import {
  compareStrings,
  formatUsd,
  modelVariantKey,
  round,
  shortScoreVariant,
  withScoreVariant,
} from "../util/text";

export const BUBBLE_PLOT_FILENAME = "bubble-plot.svg";
export const HEADLINE_SCORE_NAME = "artificial_analysis_intelligence_index";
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
  /** Raw reasoning-effort (score) variant of this point, or null when unspecified. */
  scoreVariant?: string | null;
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
  /**
   * Lab/vendor label derived by the builder (see {@link deriveLab}); the
   * renderer derives one from the model name/id when absent (hand-built data).
   */
  lab?: string;
  /** Shortened on-chart label (see {@link shortenModelLabel}); builder-set. */
  displayLabel?: string;
  /** True when the point is on the Pareto frontier of the plotted points. */
  onParetoFrontier?: boolean;
}

export interface BubblePlotData {
  /** Sorted by modelId then variant ascending; one entry per plotted model-variant point. */
  points: BubblePoint[];
  totalModels: number;
  /** Total model-variant points in the universe (plotted + omitted), the omission-counting unit. */
  totalModelVariants: number;
  unknownSpeedCount: number;
  omittedNoHeadlineScore: number;
  omittedNoFundableOffer: number;
  /** Models with a headline score whose fundable offers are all free. */
  omittedFreeOnlyModels: number;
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
  /**
   * (model, variant) point keys to label directly on the chart (e.g. the
   * frontier pick, via `modelVariantKey`). The builder additionally
   * labels Pareto-frontier bubbles and category leads.
   */
  labeledPointKeys?: Iterable<string>;
  /**
   * Model ids to label directly on the chart. Legacy form: labels every
   * plotted variant point of the model.
   */
  labeledModelIds?: Iterable<string>;
  /**
   * Ordered ranked (model, variant) point keys per category. The builder
   * labels each category's highest-ranked *plotted* point: its top pick
   * when plotted, otherwise the next ranked point that is plotted (e.g.
   * past a free-only top pick the paid-only plot excludes). A category
   * with no plotted pick labels none.
   */
  categoryRankedPointKeys?: Iterable<Iterable<string>>;
  /**
   * Ordered ranked model ids per category (legacy form, matched by model
   * id only: the first plotted point of the model is labelled).
   */
  categoryRankedModelIds?: Iterable<Iterable<string>>;
}

/** Bubble radius in px. Area (pi * r^2) is proportional to speed. */
export function radiusForSpeed(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return SPEED_RADIUS_COEFF * Math.sqrt(speed);
}

/**
 * Log10 price scale value. Only positive paid prices are plotted (free
 * offerings are excluded), so a true log scale applies: equal price ratios
 * are equal axis distances. $0 and negative/non-finite prices have no
 * position and yield NaN.
 */
export function priceScaleValue(priceUsdPer1m: number): number {
  if (!Number.isFinite(priceUsdPer1m) || priceUsdPer1m <= 0) return Number.NaN;
  return Math.log10(priceUsdPer1m);
}

/** Inverse of {@link priceScaleValue}. */
export function log10ToPrice(scaleValue: number): number {
  if (!Number.isFinite(scaleValue)) return Number.NaN;
  return 10 ** scaleValue;
}

/**
 * Pareto frontier of plotted points: a point is on the frontier when no other
 * point is both no more expensive and no lower scoring, with at least one of
 * the two strict. Identical price/score ties therefore both stay on it.
 * Input order is preserved in the result.
 */
export function computeParetoFrontier<T extends { priceUsdPer1m: number; score: number }>(
  points: readonly T[],
): T[] {
  return points.filter(
    (point) =>
      !points.some(
        (other) =>
          other !== point &&
          other.priceUsdPer1m <= point.priceUsdPer1m &&
          other.score >= point.score &&
          (other.priceUsdPer1m < point.priceUsdPer1m || other.score > point.score),
      ),
  );
}

function labOfPoint(point: BubblePoint): string {
  return point.lab?.trim() ? point.lab : deriveLab(point.modelName, point.modelId);
}

/** The Pareto-frontier points themselves (identity-based, so variants of one model stay distinct). */
function frontierPointSet(points: readonly BubblePoint[]): Set<BubblePoint> {
  return new Set(computeParetoFrontier(points));
}

/**
 * Visible labelled count: the frontier/categories-lead set. Builder flags
 * (`labeled`) already include category leads and caller picks; frontier
 * membership is recomputed so hand-built data counts the same way the
 * renderer labels it.
 */
function countLabelledPoints(points: readonly BubblePoint[]): number {
  const frontier = frontierPointSet(points);
  return points.filter((point) => point.labeled || point.onParetoFrontier || frontier.has(point))
    .length;
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!match) return null;
  const body = match[1] ?? "";
  const full = body.length === 3 ? [...body].map((ch) => ch + ch).join("") : body;
  const value = Number.parseInt(full, 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

function hexToHsl(hex: string): { hue: number; saturation: number; lightness: number } | null {
  const rgb = parseHexColor(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return { hue: 0, saturation: 0, lightness: lightness * 100 };
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60;
  else if (max === g) hue = ((b - r) / delta + 2) * 60;
  else hue = ((r - g) / delta + 4) * 60;
  return { hue, saturation: saturation * 100, lightness: lightness * 100 };
}

/** WCAG relative luminance of a `#rrggbb`/`#rgb` colour (NaN if unparseable). */
function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) return Number.NaN;
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
}

/** WCAG contrast ratio between two hex colours (1 = identical, 21 = black/white). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  if (!Number.isFinite(la) || !Number.isFinite(lb)) return Number.NaN;
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Darken a hex colour (HSL lightness stepping down 1 point at a time) until
 * its contrast against `background` reaches `minRatio` (default WCAG AA 4.5:1
 * for text). Colours already passing are returned unchanged (normalised to
 * lowercase `#rrggbb`); unparseable input and black-on-white endpoints fall
 * back safely. Used for lab-coloured label text on the white plot background.
 */
export function darkenForContrast(
  hexColor: string,
  background = "#ffffff",
  minRatio = 4.5,
): string {
  const rgb = parseHexColor(hexColor);
  if (!rgb) return hexColor;
  const normalized = `#${[rgb.r, rgb.g, rgb.b]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
  if (contrastRatio(normalized, background) >= minRatio) return normalized;
  const hsl = hexToHsl(normalized);
  if (!hsl) return normalized;
  let lightness = hsl.lightness;
  while (lightness > 0) {
    lightness = Math.max(0, lightness - 1);
    const candidate = hslToHex(hsl.hue, hsl.saturation, lightness);
    if (contrastRatio(candidate, background) >= minRatio) return candidate;
  }
  return "#000000";
}

function splitLabPrefix(modelName: string): { lab: string; rest: string } | null {
  const colon = modelName.indexOf(":");
  if (colon <= 0) return null;
  const lab = modelName.slice(0, colon).trim();
  const rest = modelName.slice(colon + 1).trim();
  if (!lab || !rest) return null;
  return { lab, rest };
}

/**
 * Deterministic lab/vendor for a model, as typed in the catalog: the colon
 * prefix of the model name where present (e.g. "Anthropic"), else the model
 * creator (a leading "~" is stripped), else the prefix of the model id before
 * the first "/", else `fallback` (e.g. the selected offer's provider), else
 * "Unknown".
 */
export function deriveLab(
  modelName: string,
  modelId?: string,
  creator?: string | null,
  fallback?: string | null,
): string {
  const prefixed = splitLabPrefix(modelName);
  if (prefixed) return prefixed.lab;
  const creatorLab = creator?.trim().replace(/^~/, "").trim();
  if (creatorLab) return creatorLab;
  const slash = modelId?.indexOf("/") ?? -1;
  const idLab = slash > 0 ? (modelId?.slice(0, slash).trim().replace(/^~/, "").trim() ?? "") : "";
  if (idLab) return idLab;
  const fallbackLab = fallback?.trim();
  if (fallbackLab) return fallbackLab;
  return "Unknown";
}

/** Case-insensitive lab identity key: trimmed and lower-cased. */
export function labGroupKey(lab: string): string {
  return lab.trim().toLowerCase();
}

/**
 * Canonical display casing for one lab group: the most frequent trimmed
 * casing among `labs`, ties broken by the lexicographically smallest.
 * Empty input yields "Unknown".
 */
export function canonicalLabCasing(labs: Iterable<string>): string {
  const counts = new Map<string, number>();
  for (const raw of labs) {
    const lab = raw.trim();
    if (!lab) continue;
    counts.set(lab, (counts.get(lab) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = -1;
  for (const [lab, count] of counts) {
    if (
      best === null ||
      count > bestCount ||
      (count === bestCount && compareStrings(lab, best) < 0)
    ) {
      best = lab;
      bestCount = count;
    }
  }
  return best ?? "Unknown";
}

/** Map from lab group key to canonical display casing over `points`. */
function canonicalLabMap(
  points: readonly BubblePoint[],
  labOf: (point: BubblePoint) => string,
): Map<string, string> {
  const casingsByKey = new Map<string, string[]>();
  for (const point of points) {
    const lab = labOf(point).trim() || "Unknown";
    const key = labGroupKey(lab);
    const casings = casingsByKey.get(key) ?? [];
    casings.push(lab);
    casingsByKey.set(key, casings);
  }
  const canonical = new Map<string, string>();
  for (const [key, casings] of casingsByKey) {
    canonical.set(key, canonicalLabCasing(casings));
  }
  return canonical;
}

/**
 * Shortened on-chart display label: strip a lab prefix before a colon when
 * the remainder is non-empty ("Anthropic: Claude Fable 5.2" -> "Claude Fable
 * 5.2"; the lab remains readable from the bubble colour and legend), append
 * the short variant form in parentheses when a variant is present
 * ("Claude Fable 5.2 (Max)"), then truncate within the label budget.
 */
export function shortenModelLabel(modelName: string, variant?: string | null): string {
  const prefixed = splitLabPrefix(modelName);
  const base = prefixed ? prefixed.rest : modelName;
  const short = shortScoreVariant(variant);
  if (!short) return truncateLabel(base);
  const suffix = ` (${short})`;
  const budget = LABEL_MAX_CHARS - suffix.length;
  if (budget <= 0) return truncateLabel(base);
  if (base.length <= budget) return `${base}${suffix}`;
  return `${base.slice(0, budget - 1).trimEnd()}…${suffix}`;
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
  const labeledKeys = new Set(input.labeledPointKeys ?? []);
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
  let omittedFreeOnlyModels = 0;
  let omittedNoAvailablePrice = 0;

  let totalModelVariants = 0;
  for (const model of uniqueModels) {
    const scores = scoresByModel.get(model.id) ?? [];
    // One candidate point per distinct raw variant among the model's score
    // rows (null/absent variant is its own point); a scoreless model still
    // contributes one unspecified-variant point to the omission counts.
    const scoresByVariant = new Map<string, CatalogScore[]>();
    for (const score of scores) {
      const variantKey = score.variant ?? "";
      const list = scoresByVariant.get(variantKey) ?? [];
      list.push(score);
      scoresByVariant.set(variantKey, list);
    }
    const variantKeys =
      scoresByVariant.size > 0 ? [...scoresByVariant.keys()].sort(compareStrings) : [""];

    const offers = fundableByModel.get(model.id) ?? [];
    // Paid only: free offerings never supply a bubble on the log price axis.
    // The best paid fundable offer is shared by every variant of the model.
    const paidOffers = offers.filter((offer) => offer.fundingClass !== "free");
    const priced: Array<{ offer: CatalogOffer; price: EffectivePrice }> = [];
    for (const offer of paidOffers) {
      const price = effectivePrice(offer, pricingCtx, model.name);
      const blended = price.effective.blended;
      if (
        price.available &&
        price.fundingClass !== "free" &&
        Number.isFinite(blended) &&
        blended > 0
      ) {
        priced.push({ offer, price });
      }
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
    const best = priced[0] ?? null;

    for (const variantKey of variantKeys) {
      totalModelVariants += 1;
      const variantScores = scoresByVariant.get(variantKey) ?? [];
      const scoreVariant = variantKey.length > 0 ? variantKey : null;
      const headline = pickHeadlineScore(variantScores);
      if (!headline) {
        omittedNoHeadlineScore += 1;
        continue;
      }
      if (offers.length === 0) {
        omittedNoFundableOffer += 1;
        continue;
      }
      if (paidOffers.length === 0) {
        omittedFreeOnlyModels += 1;
        continue;
      }
      if (!best) {
        omittedNoAvailablePrice += 1;
        continue;
      }
      const speed = pickSpeed(variantScores, config.catalog.scoreName);
      points.push({
        modelId: model.id,
        modelName: model.name,
        scoreVariant,
        score: headline.score,
        priceUsdPer1m: best.price.effective.blended,
        speed,
        radiusPx: speed !== null ? radiusForSpeed(speed) : UNKNOWN_SPEED_RADIUS_PX,
        fundingClass: best.price.fundingClass,
        fundingSourceId: best.price.fundingSourceId,
        offerId: best.offer.id,
        labeled: labeled.has(model.id) || labeledKeys.has(modelVariantKey(model.id, scoreVariant)),
        scoreFetchedAt: headline.fetchedAt ?? null,
        offerFetchedAt: best.offer.sourceFetchedAt ?? null,
        lab: deriveLab(model.name, model.id, model.creator, best.offer.provider),
        displayLabel: shortenModelLabel(model.name, scoreVariant),
        onParetoFrontier: false,
      });
    }
  }

  // Collapse lab casings (e.g. "anthropic" vs "Anthropic" from different
  // sources) into one canonical lab per case-insensitive group, so the
  // legend and colours see a single lab.
  const canonicalByKey = canonicalLabMap(points, labOfPoint);
  for (const point of points) {
    const canonical = canonicalByKey.get(labGroupKey(labOfPoint(point)));
    if (canonical) point.lab = canonical;
  }

  // Category picks: each category labels its highest-ranked plotted
  // (model, variant) point (top pick when plotted, else the next ranked
  // plotted point; a category with no plotted pick labels none).
  const plottedKeys = new Set(
    points.map((point) => modelVariantKey(point.modelId, point.scoreVariant ?? null)),
  );
  const extraLabelledKeys = new Set<string>();
  for (const rankedKeys of input.categoryRankedPointKeys ?? []) {
    for (const key of rankedKeys) {
      if (plottedKeys.has(key)) {
        extraLabelledKeys.add(key);
        break;
      }
    }
  }
  for (const rankedIds of input.categoryRankedModelIds ?? []) {
    for (const modelId of rankedIds) {
      const first = points.find((point) => point.modelId === modelId);
      if (first) {
        extraLabelledKeys.add(modelVariantKey(first.modelId, first.scoreVariant ?? null));
        break;
      }
    }
  }
  // Labelled bubbles (over the plotted paid points): the Pareto frontier
  // and category leads, plus caller-supplied labeled picks (frontier pick).
  const frontier = frontierPointSet(points);
  for (const point of points) {
    point.onParetoFrontier = frontier.has(point);
    if (
      point.onParetoFrontier ||
      extraLabelledKeys.has(modelVariantKey(point.modelId, point.scoreVariant ?? null))
    ) {
      point.labeled = true;
    }
  }

  const headlineRange = fetchedRange(points.map((point) => point.scoreFetchedAt));
  const offerRange = fetchedRange(points.map((point) => point.offerFetchedAt));
  return {
    points,
    totalModels: uniqueModels.length,
    totalModelVariants,
    unknownSpeedCount: points.filter((point) => point.speed === null).length,
    omittedNoHeadlineScore,
    omittedNoFundableOffer,
    omittedFreeOnlyModels,
    omittedNoAvailablePrice,
    catalogGeneratedAt: catalog.generatedAt,
    headlineScoreFetchedFrom: headlineRange.from,
    headlineScoreFetchedTo: headlineRange.to,
    selectedOfferFetchedFrom: offerRange.from,
    selectedOfferFetchedTo: offerRange.to,
  };
}

function omittedTotal(data: BubblePlotData): number {
  return (
    data.omittedNoHeadlineScore +
    data.omittedNoFundableOffer +
    (data.omittedFreeOnlyModels ?? 0) +
    data.omittedNoAvailablePrice
  );
}

export function bubblePlotAltText(data: BubblePlotData): string {
  const labelledCount = countLabelledPoints(data.points);
  return `Bubble plot of effective blended price in USD per 1M tokens (horizontal axis, log scale) versus headline AA Intelligence Index (vertical axis). Each bubble is one model-variant coloured by lab; bubble area is proportional to speed in output tokens per second. ${labelledCount} of ${data.points.length} bubbles are labelled (Pareto frontier and category leads). ${data.points.length} model-variant points plotted, ${omittedTotal(data)} omitted.`;
}

function formatFetchedRange(from: string | null, to: string | null): string {
  if (!from) return "unknown";
  const fromDay = from.slice(0, 10);
  const toDay = (to ?? from).slice(0, 10);
  return fromDay === toDay ? fromDay : `${fromDay} to ${toDay}`;
}

export function bubblePlotCaption(data: BubblePlotData): string {
  const plotted = data.points.length;
  const totalVariants = data.totalModelVariants ?? data.totalModels;
  const frontierCount = computeParetoFrontier(data.points).length;
  const labelledCount = countLabelledPoints(data.points);
  const omittedParts = [
    `${data.omittedNoHeadlineScore} with no headline AA Intelligence Index score`,
    `${data.omittedNoFundableOffer} with a headline score but no fundable offer`,
    `${data.omittedFreeOnlyModels ?? 0} with a headline score but only free fundable offers (free offerings are excluded from this plot)`,
    `${data.omittedNoAvailablePrice} with paid fundable offers but no available positive effective price`,
  ];
  return [
    `Bubble plot: one bubble per model-variant (${plotted} plotted of ${totalVariants} model-variant points from ${data.totalModels} catalog models), ` +
      `positioned by the selected best paid fundable offer's effective blended price in USD per 1M tokens ` +
      `(x, log scale; tick labels are true prices; the best paid offer is shared by all variants of a model) and headline AA Intelligence Index (y). ` +
      `Bubble area is proportional to speed in output tokens/s (legend references: 25, 100, and 400 tok/s); ` +
      `${data.unknownSpeedCount} plotted model-variant point(s) have unknown speed and are drawn as hollow dashed bubbles ` +
      `of a fixed size that is not to scale. ` +
      `Bubble colour identifies the lab (see legend); ${labelledCount} bubble(s) are labelled in total by shortened display name: ` +
      `the ${frontierCount} Pareto-frontier model-variant point(s) and category leads (each category's highest-ranked plotted model-variant point). ` +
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

export interface PriceScale {
  /** Domain in log10(price) units, padded slightly beyond the extreme decades. */
  loLog: number;
  hiLog: number;
  /** True-price ticks: 1/2/5 x 10^k within the domain (never $0). */
  ticks: number[];
}

export function computePriceScale(
  points: readonly Pick<BubblePoint, "priceUsdPer1m">[],
): PriceScale {
  const logs = points
    .map((point) => point.priceUsdPer1m)
    .filter((price) => Number.isFinite(price) && price > 0)
    .map((price) => Math.log10(price));
  let loExp = -1;
  let hiExp = 1;
  if (logs.length > 0) {
    loExp = Math.floor(Math.min(...logs));
    hiExp = Math.ceil(Math.max(...logs));
    if (hiExp <= loExp) hiExp = loExp + 1;
  }
  const pad = (hiExp - loExp) * 0.05;
  const loLog = loExp - pad;
  const hiLog = hiExp + pad;
  const ticks: number[] = [];
  for (let exponent = loExp; exponent <= hiExp; exponent += 1) {
    for (const mantissa of [1, 2, 5]) {
      const logValue = exponent + Math.log10(mantissa);
      if (logValue >= loLog - 1e-9 && logValue <= hiLog + 1e-9) {
        ticks.push(round(mantissa * 10 ** exponent, 10));
      }
    }
  }
  return { loLog, hiLog, ticks };
}

function coord(value: number): string {
  return value.toFixed(2);
}

function formatScoreTick(value: number): string {
  const trimmed = value.toFixed(2).replace(/\.?0+$/, "");
  return trimmed === "-0" || trimmed === "" ? "0" : trimmed;
}

function formatPriceTick(value: number): string {
  // Ticks are 1/2/5 x 10^k, so two significant digits always suffice
  // ($0.1, $0.02, $0.005, $1, $10, $100); Number() drops trailing zeros.
  return `$${Number(value.toPrecision(2))}`;
}

function truncateLabel(name: string): string {
  if (name.length <= LABEL_MAX_CHARS) return name;
  return `${name.slice(0, LABEL_MAX_CHARS - 1).trimEnd()}…`;
}

interface LabColor {
  fill: string;
  stroke: string;
  /** Label text colour for known-speed bubbles: fill darkened to >= 4.5:1 on white. */
  labelFill: string;
  /** Label text colour for hollow bubbles: stroke darkened to >= 4.5:1 on white. */
  labelStroke: string;
}

const FALLBACK_LAB_COLOR: LabColor = {
  fill: "#999999",
  stroke: "#666666",
  labelFill: darkenForContrast("#999999"),
  labelStroke: darkenForContrast("#666666"),
};

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const h = (((hue % 360) + 360) % 360) / 360;
  const s = saturation / 100;
  const l = lightness / 100;
  const channel = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const toHex = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(channel(p, q, h + 1 / 3))}${toHex(channel(p, q, h))}${toHex(channel(p, q, h - 1 / 3))}`;
}

/**
 * Deterministic lab colours: labs are sorted, then hues are spread by the
 * golden angle so neighbouring labs in the legend land far apart on the
 * colour wheel. The same sorted lab set always yields the same mapping, for
 * both bubbles and legend swatches.
 */
function assignLabColors(labs: readonly string[]): Map<string, LabColor> {
  const colors = new Map<string, LabColor>();
  labs.forEach((lab, index) => {
    const hue = (index * 137.508) % 360;
    const fill = hslToHex(hue, 65, 62);
    const stroke = hslToHex(hue, 70, 34);
    colors.set(lab, {
      fill,
      stroke,
      labelFill: darkenForContrast(fill),
      labelStroke: darkenForContrast(stroke),
    });
  });
  return colors;
}

export function renderBubblePlotSvg(data: BubblePlotData): string {
  const scoreScale = computeScoreScale(data.points);
  const priceScale = computePriceScale(data.points);
  const plotWidth = PLOT_RIGHT - PLOT_LEFT;
  const plotHeight = PLOT_BOTTOM - PLOT_TOP;
  const xFor = (price: number) => {
    const scaleValue = priceScaleValue(price);
    if (!Number.isFinite(scaleValue)) return PLOT_LEFT;
    return (
      PLOT_LEFT +
      ((scaleValue - priceScale.loLog) / (priceScale.hiLog - priceScale.loLog)) * plotWidth
    );
  };
  const yFor = (score: number) =>
    PLOT_BOTTOM - ((score - scoreScale.lo) / (scoreScale.hi - scoreScale.lo)) * plotHeight;

  // Only positive paid prices can be drawn on the log axis. The builder
  // already guarantees this; the filter keeps hand-built data safe too.
  const drawnPoints = data.points.filter(
    (point) => Number.isFinite(point.priceUsdPer1m) && point.priceUsdPer1m > 0,
  );
  const rawLabOf = (point: BubblePoint): string =>
    point.lab?.trim() ? point.lab : deriveLab(point.modelName, point.modelId);
  // One canonical casing per case-insensitive lab group (hand-built data may
  // carry several casings of the same lab; the builder already collapses).
  const canonicalByKey = canonicalLabMap(drawnPoints, rawLabOf);
  const labOf = (point: BubblePoint): string =>
    canonicalByKey.get(labGroupKey(rawLabOf(point))) ?? rawLabOf(point);
  const labs = [...new Set(drawnPoints.map(labOf))].sort(compareStrings);
  const labColors = assignLabColors(labs);
  const frontier = frontierPointSet(drawnPoints);
  const labelledCount = drawnPoints.filter(
    (point) => point.labeled || point.onParetoFrontier || frontier.has(point),
  ).length;

  // Lab legend layout (chips flow left-to-right, wrapping by row) is computed
  // up front so the SVG height can grow deterministically with the lab count.
  const speedLegendY = PLOT_BOTTOM + 84;
  const labLegendTitleY = speedLegendY + 30;
  interface LabChip {
    lab: string;
    cx: number;
    cy: number;
  }
  const labChips: LabChip[] = [];
  {
    let cursorX = PLOT_LEFT;
    let rowY = labLegendTitleY + 16;
    for (const lab of labs) {
      const chipWidth = 12 + 6 + lab.length * 6.1 + 18;
      if (cursorX + chipWidth > PLOT_RIGHT && cursorX > PLOT_LEFT) {
        cursorX = PLOT_LEFT;
        rowY += 20;
      }
      labChips.push({ lab, cx: cursorX + 6, cy: rowY });
      cursorX += chipWidth;
    }
  }
  const labLegendBottom =
    labChips.length > 0
      ? (labChips[labChips.length - 1]?.cy ?? labLegendTitleY) + 10
      : labLegendTitleY;
  const svgHeight = Math.max(BUBBLE_PLOT_HEIGHT, labLegendBottom + 18);

  const alt = bubblePlotAltText(data);
  const desc =
    `Scatter bubble plot of ${drawnPoints.length} model-variant points. Horizontal axis: effective blended price in USD per 1M tokens ` +
    `for each model's selected best paid fundable offer (shared across its variants), on a log scale (tick labels are true prices; free offerings are excluded). ` +
    `Vertical axis: headline AA Intelligence Index score. ` +
    `Bubble area is proportional to speed in output tokens per second, with legend references at 25, 100, and 400 tok/s, ` +
    `and bubble colour identifies the lab (see legend). ` +
    `${data.unknownSpeedCount} plotted model-variant point(s) have unknown speed and use hollow dashed bubbles of fixed size, not to scale. ` +
    `Omitted: ${data.omittedNoHeadlineScore} with no headline score, ${data.omittedNoFundableOffer} with no fundable offer, ` +
    `${data.omittedFreeOnlyModels ?? 0} with only free fundable offers, ` +
    `${data.omittedNoAvailablePrice} with no available positive effective price. ` +
    `${labelledCount} bubbles are labelled in total with shortened display names: Pareto-frontier bubbles and category leads (each category's highest-ranked plotted model-variant point); ` +
    `every bubble names its full model and values in its title, with its lab in the legend. The report tables are authoritative.`;

  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BUBBLE_PLOT_WIDTH}" height="${svgHeight}" viewBox="0 0 ${BUBBLE_PLOT_WIDTH} ${svgHeight}" role="img" aria-label="${xmlEscape(alt)}">`,
  );
  lines.push(`<title>${xmlEscape(alt)}</title>`);
  lines.push(`<desc>${xmlEscape(desc)}</desc>`);
  lines.push(
    `<defs><clipPath id="bubble-plot-clip"><rect x="${PLOT_LEFT}" y="${PLOT_TOP}" width="${plotWidth}" height="${plotHeight}"/></clipPath></defs>`,
  );
  lines.push(
    `<rect x="0" y="0" width="${BUBBLE_PLOT_WIDTH}" height="${svgHeight}" fill="#ffffff"/>`,
  );
  lines.push(
    `<text x="${PLOT_LEFT}" y="30" font-family="sans-serif" font-size="20" font-weight="bold" fill="#111111">Model landscape: effective price vs intelligence</text>`,
  );
  lines.push(
    `<text x="${PLOT_LEFT}" y="48" font-family="sans-serif" font-size="12" fill="#444444">One bubble per model-variant (best paid offer shared per model) · log price axis · colour = lab · area ∝ speed · hollow dashed = speed unknown</text>`,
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
  const placedLabels: Array<{ left: number; right: number; y: number }> = [];
  for (const point of drawnPoints) {
    const cx = xFor(point.priceUsdPer1m);
    const cy = yFor(point.score);
    const lab = labOf(point);
    const labColor = labColors.get(lab) ?? FALLBACK_LAB_COLOR;
    const speedText =
      point.speed !== null
        ? `speed ${point.speed.toFixed(1)} output tok/s`
        : "speed unknown (hollow bubble, not to scale)";
    const title =
      `${withScoreVariant(point.modelName, point.scoreVariant ?? null)} — AA Intelligence Index ${point.score.toFixed(2)}, ` +
      `effective ${formatUsd(point.priceUsdPer1m)}/1M tokens, ${speedText}, ` +
      `${point.fundingClass} via ${point.fundingSourceId} (${point.offerId})`;
    const known = point.speed !== null;
    // Known speed: lab-coloured fill. Unknown speed: hollow white fill with a
    // dashed lab-coloured stroke, so shape/stroke still distinguish it.
    const fill = known ? labColor.fill : "#ffffff";
    const fillOpacity = known ? "0.55" : "0.9";
    const stroke = labColor.stroke;
    const dash = known ? "" : ` stroke-dasharray="4 3"`;
    const strokeWidth = known ? "1.2" : "1.6";
    const variantAttr = point.scoreVariant
      ? ` data-score-variant="${xmlEscape(point.scoreVariant)}"`
      : "";
    lines.push(
      `<g data-model-id="${xmlEscape(point.modelId)}"${variantAttr} data-lab="${xmlEscape(lab)}">`,
    );
    lines.push(`<title>${xmlEscape(title)}</title>`);
    lines.push(
      `<circle cx="${coord(cx)}" cy="${coord(cy)}" r="${coord(point.radiusPx)}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeWidth}"${dash}/>`,
    );
    lines.push(`</g>`);
    const showLabel = point.labeled || point.onParetoFrontier || frontier.has(point);
    if (showLabel) {
      const label = point.displayLabel?.trim()
        ? point.displayLabel
        : shortenModelLabel(point.modelName, point.scoreVariant ?? null);
      const halfWidth = (label.length * 6.1) / 2;
      const textWidth = halfWidth * 2;
      // Anchor adjacent to the bubble: centred when it fits, otherwise
      // start/end-anchored just beside the bubble near the plot edges, so
      // the anchor stays within radius+6 horizontally of the bubble centre
      // instead of being centre-clamped far away from it.
      let anchor: "start" | "middle" | "end" = "middle";
      let labelX = cx;
      let boxLeft = cx - halfWidth;
      let boxRight = cx + halfWidth;
      if (cx - halfWidth < PLOT_LEFT) {
        anchor = "start";
        labelX = Math.min(cx + point.radiusPx + 6, PLOT_RIGHT - textWidth);
        boxLeft = labelX;
        boxRight = labelX + textWidth;
      } else if (cx + halfWidth > PLOT_RIGHT) {
        anchor = "end";
        labelX = Math.max(cx - point.radiusPx - 6, PLOT_LEFT + textWidth);
        boxRight = labelX;
        boxLeft = labelX - textWidth;
      }
      const aboveY = cy - point.radiusPx - 7;
      const belowY = cy + point.radiusPx + 16;
      // Bounded collision stepping: candidates stay within radius+42 px
      // vertically of the bubble centre.
      const candidates =
        aboveY < PLOT_TOP + 12
          ? [belowY, belowY + 13, belowY + 26, belowY + 39]
          : [aboveY, belowY, aboveY - 13, belowY + 13, aboveY - 26, belowY + 26];
      // Greedily take the first candidate that does not collide with a label
      // already placed (frontier labels cluster along the top-left staircase).
      let labelY = candidates[0] ?? aboveY;
      for (const candidate of candidates) {
        const collides = placedLabels.some(
          (placed) =>
            Math.abs(placed.y - candidate) < 13 &&
            boxLeft < placed.right - 2 &&
            placed.left < boxRight - 2,
        );
        if (!collides) {
          labelY = candidate;
          break;
        }
      }
      placedLabels.push({ left: boxLeft, right: boxRight, y: labelY });
      const labelColor = known ? labColor.labelFill : labColor.labelStroke;
      labelLines.push(
        `<text data-label-for="${xmlEscape(point.modelId)}"${variantAttr} x="${coord(labelX)}" y="${coord(labelY)}" font-family="sans-serif" font-size="11" fill="${labelColor}" text-anchor="${anchor}">${xmlEscape(label)}</text>`,
      );
    }
  }
  lines.push(`</g>`);
  lines.push(...labelLines);
  if (drawnPoints.length === 0) {
    lines.push(
      `<text x="${coord((PLOT_LEFT + PLOT_RIGHT) / 2)}" y="${coord((PLOT_TOP + PLOT_BOTTOM) / 2)}" font-family="sans-serif" font-size="13" fill="#444444" text-anchor="middle">No models could be plotted (see caption for omission counts).</text>`,
    );
  }

  lines.push(
    `<rect x="${PLOT_LEFT}" y="${PLOT_TOP}" width="${plotWidth}" height="${plotHeight}" fill="none" stroke="#666666" stroke-width="1"/>`,
  );

  for (const tick of priceScale.ticks) {
    lines.push(
      `<text x="${coord(xFor(tick))}" y="${PLOT_BOTTOM + 18}" font-family="sans-serif" font-size="11" fill="#111111" text-anchor="middle">${xmlEscape(formatPriceTick(tick))}</text>`,
    );
  }
  for (const tick of scoreScale.ticks) {
    lines.push(
      `<text x="${PLOT_LEFT - 8}" y="${coord(yFor(tick) + 4)}" font-family="sans-serif" font-size="11" fill="#111111" text-anchor="end">${xmlEscape(formatScoreTick(tick))}</text>`,
    );
  }
  lines.push(
    `<text x="${coord((PLOT_LEFT + PLOT_RIGHT) / 2)}" y="${PLOT_BOTTOM + 42}" font-family="sans-serif" font-size="13" fill="#111111" text-anchor="middle">Effective blended price (USD per 1M tokens, log scale)</text>`,
  );
  lines.push(
    `<text x="26" y="${coord((PLOT_TOP + PLOT_BOTTOM) / 2)}" font-family="sans-serif" font-size="13" fill="#111111" text-anchor="middle" transform="rotate(-90 26 ${coord((PLOT_TOP + PLOT_BOTTOM) / 2)})">Artificial Analysis Intelligence Index (headline score)</text>`,
  );

  // Bubble-size legend: at least three known reference speeds, plus the hollow style.
  // Swatches are neutral grey: size only, colour here carries no lab meaning.
  const legendY = speedLegendY;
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
        `<circle cx="${coord(cx)}" cy="${legendY}" r="${coord(item.radius)}" fill="#999999" fill-opacity="0.55" stroke="#666666" stroke-width="1.2"/>`,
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

  // Lab legend: one swatch per lab (sorted), using the same deterministic
  // colours as the bubbles. Unknown-speed bubbles match by dashed stroke.
  if (labChips.length > 0) {
    lines.push(
      `<text x="${PLOT_LEFT}" y="${labLegendTitleY}" font-family="sans-serif" font-size="11" font-weight="bold" fill="#111111">Bubble colour = lab:</text>`,
    );
    for (const chip of labChips) {
      const color = labColors.get(chip.lab) ?? FALLBACK_LAB_COLOR;
      lines.push(
        `<g data-lab-legend="${xmlEscape(chip.lab)}"><circle cx="${coord(chip.cx)}" cy="${coord(chip.cy)}" r="5" fill="${color.fill}" fill-opacity="0.55" stroke="${color.stroke}" stroke-width="1.2"/><text x="${coord(chip.cx + 11)}" y="${coord(chip.cy + 4)}" font-family="sans-serif" font-size="11" fill="#111111">${xmlEscape(chip.lab)}</text></g>`,
      );
    }
  }

  lines.push(`</svg>`);
  return `${lines.join("\n")}\n`;
}
