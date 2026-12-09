import { RuntimeError } from "../core/errors";
import { redact } from "../core/logging";
import { sleep as defaultSleep, stripControlSequences } from "../util/text";

export interface HttpGetOptions {
  timeoutMs: number;
  retries: number;
  userAgent: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export interface HttpResponse {
  url: string;
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

function redactUrl(url: string): string {
  return redact(url);
}

export function retryAfterMs(headers: Headers): number | null {
  const value = headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 86_400_000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, Math.min(date - Date.now(), 86_400_000));
  return null;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export async function httpGet(url: string, options: HttpGetOptions): Promise<HttpResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": options.userAgent,
    ...options.headers,
  };
  const maxAttempts = options.retries + 1;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts - 1) {
        const delay = Math.min(500 * 2 ** attempt, 15_000);
        options.log?.(
          `request failed (${(error as Error).message}); retrying in ${delay}ms: ${redactUrl(url)}`,
        );
        await sleepImpl(delay);
        continue;
      }
      throw new RuntimeError(
        `request failed after ${maxAttempts} attempt(s): ${redactUrl(url)}: ${(error as Error).message}`,
      );
    }

    const text = await response.text();
    if (response.ok) {
      let json: unknown = null;
      try {
        json = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return {
        url: response.url || url,
        status: response.status,
        headers: response.headers,
        text,
        json,
      };
    }

    if (isRetryableStatus(response.status) && attempt < maxAttempts - 1) {
      const retryAfter = retryAfterMs(response.headers);
      if (retryAfter !== null && retryAfter > 120_000) {
        throw new RuntimeError(
          `HTTP ${response.status} from ${redactUrl(url)} carries Retry-After ${Math.ceil(retryAfter / 1000)}s, above the hard-coded 120s retry cap; not retrying`,
        );
      }
      const delay = retryAfter ?? Math.min(500 * 2 ** attempt, 15_000);
      options.log?.(
        `HTTP ${response.status} from ${redactUrl(url)}; retrying in ${delay}ms (rate-limit aware)`,
      );
      await sleepImpl(delay);
      continue;
    }

    const safeBody = text
      ? stripControlSequences(redact(text)).replace(/\s+/g, " ").trim().slice(0, 300)
      : "";
    throw new RuntimeError(
      `HTTP ${response.status} ${response.statusText} from ${redactUrl(url)}${safeBody ? `: ${safeBody}` : ""}`,
    );
  }

  throw new RuntimeError(`request failed: ${redactUrl(url)}: ${String(lastError)}`);
}

export function requireJson(response: HttpResponse, label: string): unknown {
  if (response.json === null) {
    throw new RuntimeError(`${label} returned a non-JSON or empty response`);
  }
  return response.json;
}
