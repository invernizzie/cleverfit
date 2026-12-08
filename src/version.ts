export const VERSION = "0.1.0";
export const PROGRAM_NAME = "cleverfit";

export function userAgent(): string {
  return `${PROGRAM_NAME}/${VERSION}`;
}

export const SCHEMA_VERSION = 1 as const;
