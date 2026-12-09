import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { resolve, sep } from "node:path";
import { RuntimeError } from "../core/errors";
import type { RawSnapshot, SourceStatus } from "../types";
import { contentHash, isSafeId, nowIso } from "../util/text";

export interface SnapshotSaveResult {
  snapshot: RawSnapshot;
  status: SourceStatus;
  wrote: boolean;
  path: string;
}

interface StatusFile {
  schemaVersion: 1;
  sources: Record<string, SourceStatus>;
}

function timestampFilename(fetchedAt: string, hash: string): string {
  const stamp = fetchedAt.replace(/[:.]/g, "-");
  return `${stamp}-${hash.replace(/^sha256:/, "").slice(0, 12)}.json`;
}

function atomicWrite(path: string, text: string): void {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, path);
}

function assertSafeSourceId(sourceId: string): void {
  if (!isSafeId(sourceId)) {
    throw new RuntimeError(
      `Unsafe source id "${sourceId}"; source ids must match ^[A-Za-z0-9][A-Za-z0-9._-]*$`,
    );
  }
}

function within(parent: string, child: string): boolean {
  const root = resolve(parent);
  const target = resolve(child);
  return target === root || target.startsWith(`${root}${sep}`);
}

export class SnapshotStore {
  readonly dataDir: string;
  private readonly statusPath: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.statusPath = resolve(dataDir, "source-status.json");
  }

  readStatuses(): Record<string, SourceStatus> {
    try {
      const parsed = JSON.parse(readFileSync(this.statusPath, "utf8")) as StatusFile;
      if (parsed && parsed.schemaVersion === 1 && parsed.sources) return parsed.sources;
    } catch {
      // Missing or unreadable status file is treated as empty.
    }
    return {};
  }

  writeStatuses(statuses: Record<string, SourceStatus>): void {
    mkdirSync(this.dataDir, { recursive: true });
    const file: StatusFile = { schemaVersion: 1, sources: statuses };
    atomicWrite(this.statusPath, `${JSON.stringify(file, null, 2)}\n`);
  }

  snapshotPath(relative: string | null): string | null {
    if (!relative) return null;
    const path = resolve(this.dataDir, relative);
    if (!within(resolve(this.dataDir, "snapshots"), path)) return null;
    return existsSync(path) ? path : null;
  }

  save(
    sourceId: string,
    snapshot: Omit<RawSnapshot, "contentHash" | "schemaVersion"> & { rawText: string },
  ): SnapshotSaveResult {
    assertSafeSourceId(sourceId);
    mkdirSync(this.dataDir, { recursive: true });
    const statuses = this.readStatuses();
    const previous = statuses[sourceId];
    const hash = contentHash(snapshot.rawText);
    const fetchedAt = snapshot.fetchedAt;

    let wrote = false;
    let relativePath: string | null = null;
    if (previous && previous.contentHash === hash && previous.snapshot) {
      const existing = this.snapshotPath(previous.snapshot);
      if (existing) relativePath = previous.snapshot;
    }

    if (!relativePath) {
      const dir = resolve(this.dataDir, "snapshots", sourceId);
      mkdirSync(dir, { recursive: true });
      const filename = timestampFilename(fetchedAt, hash);
      const absolute = resolve(dir, filename);
      const full: RawSnapshot = {
        schemaVersion: 1,
        sourceId,
        url: snapshot.url,
        fetchedAt,
        contentHash: hash,
        contentType: snapshot.contentType,
        body: snapshot.body,
      };
      atomicWrite(absolute, `${JSON.stringify(full)}\n`);
      relativePath = `snapshots/${sourceId}/${filename}`;
      wrote = true;
    }

    const status: SourceStatus = {
      sourceId,
      status: "ok",
      lastSuccessAt: fetchedAt,
      lastAttemptAt: fetchedAt,
      snapshot: relativePath,
      contentHash: hash,
      error: null,
      modelCount: previous?.modelCount,
      offerCount: previous?.offerCount,
      scoreCount: previous?.scoreCount,
      notes: previous?.notes,
    };
    statuses[sourceId] = status;
    this.writeStatuses(statuses);
    const path = relativePath;
    return {
      snapshot: {
        schemaVersion: 1,
        sourceId,
        url: snapshot.url,
        fetchedAt,
        contentHash: hash,
        contentType: snapshot.contentType,
        body: snapshot.body,
      },
      status,
      wrote,
      path,
    };
  }

  /** Load the latest snapshot for a source, preferring the status pointer. */
  loadLatest(sourceId: string): RawSnapshot | null {
    assertSafeSourceId(sourceId);
    const statuses = this.readStatuses();
    const pointer = statuses[sourceId]?.snapshot;
    const fromPointer = this.readSnapshot(sourceId, pointer);
    if (fromPointer) return fromPointer;

    const dir = resolve(this.dataDir, "snapshots", sourceId);
    if (!existsSync(dir)) return null;
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .reverse();
    for (const file of files) {
      const snapshot = this.readSnapshot(sourceId, `snapshots/${sourceId}/${file}`);
      if (snapshot) return snapshot;
    }
    return null;
  }

  readSnapshot(sourceId: string, relative: string | null | undefined): RawSnapshot | null {
    assertSafeSourceId(sourceId);
    if (!relative) return null;
    const path = resolve(this.dataDir, relative);
    if (!within(resolve(this.dataDir, "snapshots"), path)) return null;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as RawSnapshot;
      if (parsed?.schemaVersion !== 1 || parsed.sourceId !== sourceId) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  recordFailure(sourceId: string, error: string, attemptedAt = nowIso()): SourceStatus {
    assertSafeSourceId(sourceId);
    const statuses = this.readStatuses();
    const previous = statuses[sourceId];
    const hasSnapshot = previous?.snapshot ? this.snapshotPath(previous.snapshot) !== null : false;
    const status: SourceStatus = {
      sourceId,
      status: hasSnapshot ? "stale" : "failed",
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      lastAttemptAt: attemptedAt,
      snapshot: previous?.snapshot ?? null,
      contentHash: previous?.contentHash ?? null,
      error,
      modelCount: previous?.modelCount,
      offerCount: previous?.offerCount,
      scoreCount: previous?.scoreCount,
      notes: previous?.notes,
    };
    statuses[sourceId] = status;
    this.writeStatuses(statuses);
    return status;
  }

  recordSkipped(sourceId: string, reason: string, attemptedAt = nowIso()): SourceStatus {
    assertSafeSourceId(sourceId);
    const statuses = this.readStatuses();
    const previous = statuses[sourceId];
    const status: SourceStatus = {
      sourceId,
      status: "skipped",
      lastSuccessAt: previous?.lastSuccessAt ?? null,
      lastAttemptAt: attemptedAt,
      snapshot: previous?.snapshot ?? null,
      contentHash: previous?.contentHash ?? null,
      error: reason,
      modelCount: previous?.modelCount,
      offerCount: previous?.offerCount,
      scoreCount: previous?.scoreCount,
      notes: previous?.notes,
    };
    statuses[sourceId] = status;
    this.writeStatuses(statuses);
    return status;
  }

  updateCounts(
    sourceId: string,
    counts: { modelCount: number; offerCount: number; scoreCount: number; notes?: string[] },
  ): void {
    assertSafeSourceId(sourceId);
    const statuses = this.readStatuses();
    const status = statuses[sourceId];
    if (!status) return;
    status.modelCount = counts.modelCount;
    status.offerCount = counts.offerCount;
    status.scoreCount = counts.scoreCount;
    if (counts.notes) status.notes = counts.notes;
    this.writeStatuses(statuses);
  }

  requireLatest(sourceId: string): RawSnapshot {
    const snapshot = this.loadLatest(sourceId);
    if (!snapshot) {
      throw new RuntimeError(
        `No usable snapshot for source "${sourceId}" under ${this.dataDir}; run \`cleverfit refresh\` first.`,
      );
    }
    return snapshot;
  }
}
