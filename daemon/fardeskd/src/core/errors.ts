import type { ErrorCode } from "../contract/schema.js";

export const HTTP_STATUS: Record<ErrorCode, number> = {
  unauthorized: 401,
  not_found: 404,
  invalid_request: 400,
  conflict: 409,
  unsupported: 501,
  internal: 500,
  token_revoked: 401,
  rate_limited: 429,
  forbidden: 403,
  machine_offline: 503,
  tailscale_unavailable: 503,
  device_moved: 401,
  master_token_wrong_node: 401,
};

/** The message of anything thrown: an Error's own message, else the value as text (a thrown string is not lost as "undefined"). */
export const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How a process that a failed request started ended: `exit` in words ("exit code 3"), `lines` the first lines it wrote to its error output. */
export type ProcessTrace = { exit: string; lines: string[] };

export class FardeskError extends Error {
  readonly code: ErrorCode;
  /** Only an error that a process caused: how it ended, for the failure record (feature "failure-records"). */
  readonly process: ProcessTrace | undefined;

  constructor(code: ErrorCode, message: string, process?: ProcessTrace) {
    super(message);
    this.name = "FardeskError";
    this.code = code;
    this.process = process;
  }
}

/**
 * `machine_offline` from a hub: the member did not answer, and when it last did (ISO time; null = not since the hub
 * started). The time goes into the answer as its own field (absent for null), so the app shows it in the phone's time zone.
 */
export class UnreachableError extends FardeskError {
  readonly lastAnswered: string | null;

  constructor(message: string, lastAnswered: string | null) {
    super("machine_offline", message);
    this.lastAnswered = lastAnswered;
  }
}
