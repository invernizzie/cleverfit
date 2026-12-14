/** Small shared text, time, and formatting helpers. */

export function nowIso(clock: () => Date = () => new Date()): string {
  return clock()
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

export function sha256Hex(text: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(text);
  return hasher.digest("hex");
}

export function contentHash(text: string): string {
  return `sha256:${sha256Hex(text)}`;
}

export function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

/** Lowercase, replace punctuation with spaces, collapse whitespace. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const REASONING_QUALIFIERS =
  /\([^)]*\b(?:non[- ]?reasoning|reasoning|low|medium|high|max|xhigh|thinking)\b[^)]*\)/gi;

/** Strip benchmark-provided reasoning-effort qualifiers for exact display-name matching. */
export function normalizeScoreName(name: string): string {
  return normalizeName(name.replace(REASONING_QUALIFIERS, " "));
}

/**
 * Short form of a raw reasoning-effort variant string: the first
 * comma-separated segment, trimmed ("Max, Default Fallback" -> "Max",
 * "Xhigh" -> "Xhigh"). Null/absent/blank variants have no short form.
 */
export function shortScoreVariant(variant: string | null | undefined): string | null {
  if (!variant) return null;
  const first = variant.split(",")[0]?.trim() ?? "";
  return first.length > 0 ? first : null;
}

/** Model display name with the short variant form appended, e.g. "GPT-6.1 Terra (Max)". */
export function withScoreVariant(name: string, variant: string | null | undefined): string {
  const short = shortScoreVariant(variant);
  return short ? `${name} (${short})` : name;
}

/** Composite identity key for one (model, reasoning variant) entry; a null variant is its own entry. */
export function modelVariantKey(modelId: string, variant: string | null | undefined): string {
  return `${modelId}\u0000${variant ?? ""}`;
}

export function stripOpenRouterVariant(id: string): string {
  return id.replace(/:(?:free|batch|tee|extended|thinking|online)$/i, "");
}

export function formatUsd(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  const abs = Math.abs(value);
  if (abs !== 0 && abs < 0.0001) return `$${value.toExponential(2)}`;
  return `$${value.toFixed(digits)}`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a";
  return value.toFixed(digits);
}

export function median(values: number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const mid = Math.floor(finite.length / 2);
  if (finite.length % 2 === 1) return finite[mid] ?? null;
  const a = finite[mid - 1];
  const b = finite[mid];
  if (a === undefined || b === undefined) return null;
  return (a + b) / 2;
}

export function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return a - b;
}

export function isoDay(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  return iso.slice(0, 10);
}

export function daysBetween(olderIso: string, newer: Date): number {
  const older = new Date(olderIso).getTime();
  if (!Number.isFinite(older)) return Number.POSITIVE_INFINITY;
  return (newer.getTime() - older) / 86_400_000;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escape sequences is the purpose
const CONTROL_SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal control characters is the purpose
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Remove ANSI/OSC escape sequences and control characters from terminal-bound text. */
export function stripControlSequences(value: string): string {
  return value.replace(CONTROL_SEQUENCE, "").replace(CONTROL_CHARACTERS, "").replace(/\r/g, "");
}

/** Sanitize one terminal field: no newlines, tabs, control sequences, or extra whitespace. */
export function terminalField(value: string): string {
  return stripControlSequences(value)
    .replace(/\r?\n|\r/g, " ")
    .replace(/\t/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** @deprecated Use terminalField for data-derived terminal values. */
export function terminalSafe(value: string): string {
  return terminalField(value);
}

/** Escape data-derived text for Markdown cells, headings, and prose. */
export function markdownInline(value: string): string {
  return stripControlSequences(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\|/g, "\\|");
}

export const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isSafeId(value: string): boolean {
  return SAFE_ID_PATTERN.test(value);
}
