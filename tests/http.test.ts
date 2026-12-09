import { describe, expect, test } from "bun:test";
import { RuntimeError } from "../src/core/errors";
import { httpGet, retryAfterMs } from "../src/http/fetch";

function ok(body = '{"ok":true}'): Response {
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

describe("HTTP helper", () => {
  test("retries transient failures with bounded backoff", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const response = await httpGet("https://example.test/data", {
      timeoutMs: 1000,
      retries: 2,
      userAgent: "cleverfit/test",
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) return new Response("fail", { status: 500 });
        if (calls === 2) throw new Error("network reset");
        return ok();
      }) as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(response.status).toBe(200);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  test("honors Retry-After on rate limits", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const response = await httpGet("https://example.test/data", {
      timeoutMs: 1000,
      retries: 1,
      userAgent: "cleverfit/test",
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("slow down", {
            status: 429,
            headers: { "retry-after": "2" },
          });
        }
        return ok();
      }) as unknown as typeof fetch,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(response.status).toBe(200);
    expect(sleeps).toEqual([2000]);
  });

  test("fails fast on a 503 whose Retry-After exceeds the hard-coded cap", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    await expect(
      httpGet("https://example.test/data", {
        timeoutMs: 1000,
        retries: 3,
        userAgent: "cleverfit/test",
        fetchImpl: (async () => {
          calls += 1;
          return new Response("unavailable", {
            status: 503,
            headers: { "retry-after": "3600" },
          });
        }) as unknown as typeof fetch,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
      }),
    ).rejects.toThrow(/Retry-After 3600s/);
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  test("fails fast on a 429 with an HTTP-date Retry-After", async () => {
    let calls = 0;
    const retryAt = new Date(Date.now() + 3_600_000).toUTCString();
    await expect(
      httpGet("https://example.test/data", {
        timeoutMs: 1000,
        retries: 3,
        userAgent: "cleverfit/test",
        fetchImpl: (async () => {
          calls += 1;
          return new Response("limited", {
            status: 429,
            headers: { "retry-after": retryAt },
          });
        }) as unknown as typeof fetch,
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(/Retry-After/);
    expect(calls).toBe(1);
  });

  test("fails fast on a rate limit whose Retry-After exceeds the backoff cap", async () => {
    let calls = 0;
    await expect(
      httpGet("https://example.test/data", {
        timeoutMs: 1000,
        retries: 3,
        userAgent: "cleverfit/test",
        fetchImpl: (async () => {
          calls += 1;
          return new Response("limited", {
            status: 429,
            headers: { "retry-after": "86400" },
          });
        }) as unknown as typeof fetch,
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(/Retry-After/);
    expect(calls).toBe(1);
  });

  test("does not retry a non-retryable client error", async () => {
    let calls = 0;
    await expect(
      httpGet("https://example.test/data", {
        timeoutMs: 1000,
        retries: 3,
        userAgent: "cleverfit/test",
        fetchImpl: (async () => {
          calls += 1;
          return new Response("missing", { status: 404 });
        }) as unknown as typeof fetch,
        sleepImpl: async () => {},
      }),
    ).rejects.toBeInstanceOf(RuntimeError);
    expect(calls).toBe(1);
  });

  test("Retry-After parsing supports seconds and dates", () => {
    expect(retryAfterMs(new Headers({ "retry-after": "3" }))).toBe(3000);
    const future = new Date(Date.now() + 5000).toUTCString();
    const parsed = retryAfterMs(new Headers({ "retry-after": future }));
    expect(parsed).not.toBeNull();
    expect(parsed ?? 0).toBeGreaterThan(0);
    expect(retryAfterMs(new Headers())).toBeNull();
  });
});
