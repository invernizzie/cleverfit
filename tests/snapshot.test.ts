import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { SnapshotStore } from "../src/snapshot/store";
import { tempDir } from "./helpers";

function save(store: SnapshotStore, fetchedAt: string, body: unknown, rawText: string) {
  return store.save("test-source", {
    sourceId: "test-source",
    url: "https://example.test/data",
    fetchedAt,
    contentType: "application/json",
    body,
    rawText,
  });
}

describe("snapshot store", () => {
  test("writes an immutable snapshot and source status", () => {
    const dataDir = tempDir("snapshot");
    const store = new SnapshotStore(dataDir);
    const first = save(store, "2026-01-01T00:00:00Z", { version: 1 }, '{"version":1}');
    expect(first.wrote).toBe(true);
    expect(first.path).toContain("snapshots/test-source/");
    const statuses = store.readStatuses();
    expect(statuses["test-source"]?.status).toBe("ok");
    expect(statuses["test-source"]?.lastSuccessAt).toBe("2026-01-01T00:00:00Z");
    const files = readdirSync(resolve(dataDir, "snapshots", "test-source"));
    expect(files.length).toBe(1);
  });

  test("byte-identical content records the fetch without a duplicate snapshot", () => {
    const dataDir = tempDir("snapshot-identical");
    const store = new SnapshotStore(dataDir);
    const first = save(store, "2026-01-01T00:00:00Z", { version: 1 }, '{"version":1}');
    const second = save(store, "2026-01-02T00:00:00Z", { version: 1 }, '{"version":1}');
    expect(second.wrote).toBe(false);
    expect(second.path).toBe(first.path);
    expect(second.status.lastSuccessAt).toBe("2026-01-02T00:00:00Z");
    const files = readdirSync(resolve(dataDir, "snapshots", "test-source"));
    expect(files.length).toBe(1);
  });

  test("changed content writes a new snapshot and keeps the old one", () => {
    const dataDir = tempDir("snapshot-changed");
    const store = new SnapshotStore(dataDir);
    save(store, "2026-01-01T00:00:00Z", { version: 1 }, '{"version":1}');
    const second = save(store, "2026-01-02T00:00:00Z", { version: 2 }, '{"version":2}');
    expect(second.wrote).toBe(true);
    const files = readdirSync(resolve(dataDir, "snapshots", "test-source"));
    expect(files.length).toBe(2);
  });

  test("a failure with a previous snapshot keeps the pointer and marks stale", () => {
    const dataDir = tempDir("snapshot-stale");
    const store = new SnapshotStore(dataDir);
    const first = save(store, "2026-01-01T00:00:00Z", { version: 1 }, '{"version":1}');
    const status = store.recordFailure("test-source", "timeout", "2026-01-03T00:00:00Z");
    expect(status.status).toBe("stale");
    expect(status.snapshot).toBe(first.status.snapshot);
    expect(status.lastSuccessAt).toBe("2026-01-01T00:00:00Z");
    expect(store.loadLatest("test-source")?.body).toEqual({ version: 1 });
  });

  test("a failure without a snapshot is failed and unusable", () => {
    const dataDir = tempDir("snapshot-failed");
    const store = new SnapshotStore(dataDir);
    const status = store.recordFailure("test-source", "timeout", "2026-01-03T00:00:00Z");
    expect(status.status).toBe("failed");
    expect(store.loadLatest("test-source")).toBeNull();
  });
});
