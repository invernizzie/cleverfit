export type ExitCode = 0 | 1 | 2 | 130;

export class CleverfitError extends Error {
  readonly code: string;
  readonly exitCode: ExitCode;
  readonly details?: unknown;
  /** Actionable next step for the caller; shown after the message in human
   * mode and as `error.hint` in --json mode. */
  readonly hint?: string;

  constructor(
    message: string,
    options: { code: string; exitCode: ExitCode; details?: unknown; hint?: string },
  ) {
    super(message);
    this.name = new.target.name;
    this.code = options.code;
    this.exitCode = options.exitCode;
    this.details = options.details;
    this.hint = options.hint;
  }
}

/** Invalid configuration or command usage. */
export class ConfigError extends CleverfitError {
  constructor(message: string, details?: unknown, hint?: string) {
    super(message, { code: "config_error", exitCode: 2, details, hint });
  }
}

export class UsageError extends CleverfitError {
  constructor(message: string, details?: unknown, hint?: string) {
    super(message, { code: "usage_error", exitCode: 2, details, hint });
  }
}

/** A runtime failure: no usable snapshots, all sources failed, analysis impossible. */
export class RuntimeError extends CleverfitError {
  constructor(message: string, details?: unknown, hint?: string) {
    super(message, { code: "runtime_error", exitCode: 1, details, hint });
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
