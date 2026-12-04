// One log line when a request the hub forwards to another computer fails (#231): the error's name, message, code and
// cause, the status the hub answered, the size of the body and how long it took. Never the body itself. An upload the
// phone cut off before the hub had all of it never reaches the forward: the app's error handler logs that one.
import { errorFields } from "../core/errorFields.js";
import { FardeskError, HTTP_STATUS } from "../core/errors.js";
import type { Logger } from "../core/log.js";

const SERVER_ERROR = 500;

/** `startedAt`: when the request reached the hub, so the time includes reading the body from the phone. */
export type ForwardRequest = { peer: string; method: string; path: string; bytes: number | null; startedAt: number };
export type ForwardWatch = { answered(status: number): void; failed(error: unknown): void };

const statusOf = (error: unknown): number => (error instanceof FardeskError ? HTTP_STATUS[error.code] : SERVER_ERROR);

/** Call `answered` with the status that goes back, or `failed` with what was thrown. */
export function watchForward(log: Logger, request: ForwardRequest, now: () => number = Date.now): ForwardWatch {
  const base = (): Record<string, string | number | null> => ({
    peer: request.peer, method: request.method, path: request.path, bytes: request.bytes, ms: now() - request.startedAt,
  });
  return {
    answered(status): void {
      if (status < SERVER_ERROR) return;
      log.warn("hub_forward_failed", { ...base(), status, error: null, message: `${request.peer} answered with status ${status}`, code: null, cause: null });
    },
    failed(error): void {
      log.warn("hub_forward_failed", { ...base(), status: statusOf(error), ...errorFields(error) });
    },
  };
}
