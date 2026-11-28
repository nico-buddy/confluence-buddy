export type ErrorCode =
  | "REJECTED"
  | "TIMEOUT"
  | "CONNECTION"
  | "HTTP"
  | "CONFIG"
  | "USAGE"
  | "UNKNOWN";

export class GuardRejectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuardRejectError";
  }
}

export class TimeoutError extends Error {
  constructor(public readonly timeoutMs: number, message?: string) {
    super(message ?? `Request timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

export function describeError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object") {
    const value = err as { code?: unknown; message?: unknown };
    if (typeof value.message === "string" && value.message) return value.message;
    if (typeof value.code === "string" && value.code) return value.code;
  }
  return String(err);
}
