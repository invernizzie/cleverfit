import { stripControlSequences } from "../util/text";

export type LogLevel = "error" | "warn" | "info" | "debug";

const LEVEL_ORDER: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

export interface LoggerOptions {
  level?: LogLevel;
  secrets?: string[];
  write?: (line: string) => void;
}

/** Redact secret values and common credential shapes from any log line. */
export function redact(text: string, secrets: Iterable<string> = []): string {
  let result = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      result = result.split(secret).join("[redacted]");
    }
  }
  result = result.replace(
    /((?:api[-_]?key|authorization|bearer|token|secret|password)\s*[:=]\s*)([^\s,;"']+)/gi,
    "$1[redacted]",
  );
  result = result.replace(/([?&](?:api[-_]?key|key|token)=)[^&\s]+/gi, "$1[redacted]");
  return stripControlSequences(result);
}

export class Logger {
  readonly level: LogLevel;
  private readonly secrets: string[];
  private readonly write: (line: string) => void;

  constructor(options: LoggerOptions = {}) {
    this.level = options.level ?? "info";
    this.secrets = [...(options.secrets ?? [])];
    this.write =
      options.write ??
      ((line) => {
        process.stderr.write(`${line}\n`);
      });
  }

  enabled(level: LogLevel): boolean {
    return LEVEL_ORDER[level] <= LEVEL_ORDER[this.level];
  }

  log(level: LogLevel, message: string): void {
    if (!this.enabled(level)) return;
    this.write(`[${level}] ${redact(message, this.secrets)}`);
  }

  error(message: string): void {
    this.log("error", message);
  }

  warn(message: string): void {
    this.log("warn", message);
  }

  info(message: string): void {
    this.log("info", message);
  }

  debug(message: string): void {
    this.log("debug", message);
  }
}

export function silentLogger(): Logger {
  return new Logger({ level: "error", write: () => {} });
}
