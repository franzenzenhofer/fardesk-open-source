// Calls the running daemon of this machine's config with the master token. Every failure says why: an unreachable
// daemon is the typed "offline" answer (callers may fall back to the files), everything else throws with its reason.
import type { z } from "zod";
import { resolveBindAddress } from "../config/bind.js";
import { loadConfig } from "../config/config.js";
import { errorResponseSchema } from "../contract/schema.js";
import { FardeskError, errorMessage } from "../core/errors.js";
import { MS_PER_SECOND } from "../core/time.js";
import { daemonUrl } from "../pairing/index.js";
import type { CommandContext } from "./types.js";

const REQUEST_TIMEOUT_MS = 15 * MS_PER_SECOND;
const RESTART_WAIT_MS = 4 * MS_PER_SECOND;
const RESTART_RETRY_MS = 250;
const NO_DAEMON = "no daemon answers";

/**
 * `answered`: the daemon's reply. `offline`: nothing to talk to, with the reason. `notRunning` is true only when the daemon's
 * address was known and refused the connection; when the address could not be found (Tailscale down) the daemon may well be running,
 * so a caller must not edit files behind its back (L16).
 */
export type DaemonAnswer<T> = { kind: "answered"; value: T } | { kind: "offline"; reason: string; notRunning: boolean };
type Unreachable = { reason: string; notRunning: boolean };

export type DaemonRequest = { method: "GET" | "POST"; path: string; body?: unknown };

const sleep = async (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const causeOf = (error: unknown): { code?: string; message?: string } =>
  ((error as { cause?: { code?: string; message?: string } }).cause ?? {});

/** Why a request got no answer: nothing listens there, or something does and was too slow. */
export function noAnswerKind(error: unknown): "refused" | "timeout" | "other" {
  const { name } = error as Error;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return causeOf(error).code === "ECONNREFUSED" ? "refused" : "other";
}

async function lookupUrl(context: CommandContext): Promise<{ url: string } | Unreachable> {
  const config = loadConfig(context.configPath);
  try {
    return { url: daemonUrl(config, await resolveBindAddress(config, context.run, context.tailscaleCommands)) };
  } catch (error) {
    if (error instanceof FardeskError && error.code === "invalid_request") throw error;
    return { reason: `${NO_DAEMON}: the tailnet address of this computer could not be found, is Tailscale running? (${errorMessage(error)})`, notRunning: false };
  }
}

/** One request to the daemon at `url` with the master token, given up after `timeoutMs`. `fardeskd status` sends it with its own short deadline. */
export async function requestDaemon(url: string, token: string, request: DaemonRequest, timeoutMs: number): Promise<Response> {
  return fetch(`${url}${request.path}`, {
    method: request.method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
  });
}

async function send(context: CommandContext, url: string, request: DaemonRequest): Promise<Response> {
  return requestDaemon(url, loadConfig(context.configPath).token, request, context.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
}

/** A refused connection right after a restart is retried for a few seconds, and says so. */
async function sendWaitingForRestart(context: CommandContext, url: string, request: DaemonRequest): Promise<Response | Unreachable> {
  const waitMs = context.deps.restartWaitMs ?? RESTART_WAIT_MS;
  const giveUpAt = Date.now() + waitMs;
  let announced = false;
  for (;;) {
    try {
      return await send(context, url, request);
    } catch (error) {
      const kind = noAnswerKind(error);
      if (kind === "timeout") {
        throw new FardeskError("machine_offline", `the daemon at ${url} did not answer within ${(context.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS) / MS_PER_SECOND} s: it is busy or restarting`);
      }
      if (kind === "other") throw new FardeskError("machine_offline", `could not reach the daemon at ${url}: ${causeOf(error).message ?? errorMessage(error)}`);
      if (Date.now() >= giveUpAt) return { reason: `${NO_DAEMON}: fardeskd is not running (connection refused at ${url}), start it with fardeskd`, notRunning: true };
      if (!announced) context.io.stderr(`connection refused at ${url}: the daemon may be restarting, waiting up to ${waitMs / MS_PER_SECOND} s`);
      announced = true;
      await sleep(RESTART_RETRY_MS);
    }
  }
}

async function parseAnswer<S extends z.ZodType>(response: Response, schema: S): Promise<z.infer<S>> {
  const json: unknown = await response.json().catch(() => null);
  if (response.ok) return schema.parse(json);
  const failure = errorResponseSchema.safeParse(json);
  const detail = failure.success ? ` (${failure.data.error.code}): ${failure.data.error.message}` : "";
  throw new FardeskError(failure.success ? failure.data.error.code : "internal", `daemon answered HTTP ${response.status}${detail}`);
}

export async function callDaemon<S extends z.ZodType>(context: CommandContext, request: DaemonRequest, schema: S): Promise<DaemonAnswer<z.infer<S>>> {
  const target = await lookupUrl(context);
  if ("reason" in target) return { kind: "offline", ...target };
  const response = await sendWaitingForRestart(context, target.url, request);
  if ("reason" in response) return { kind: "offline", ...response };
  return { kind: "answered", value: await parseAnswer(response, schema) };
}
