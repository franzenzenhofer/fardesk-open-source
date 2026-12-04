// Talks to the push relay (the Worker published with Fardesk): one POST per push, one to unregister. The body carries only what the relay
// forwards: the relay id, the send secret, the encrypted part and the kind. Nothing readable. Every connection goes only to
// an address of the relay's name that is public, checked when it connects (SEC-10, F10; `relayAddress.ts`).
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { z } from "zod";
import { inTestSandbox } from "../core/sandbox.js";
import { MS_PER_SECOND } from "../core/time.js";
import { truncate } from "../feed/text.js";
import { HTTP_GONE } from "./apns.js";
import type { ApnsCategory } from "./apns.js";
import type { EncryptedPush } from "./relayCrypto.js";
import { checkedAddresses, checkedLookup, systemResolve } from "./relayAddress.js";
import type { Resolve } from "./relayAddress.js";

export const RELAY_TIMEOUT_MS = 10_000;
export const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_FORBIDDEN = 403;
const UNPARSEABLE = "UnparseableResponse";

export type RelayTarget = { relayUrl: string; relayId: string; sendSecret: string };
export type RelayPushRequest = EncryptedPush & { kind: ApnsCategory; collapseId?: string | undefined };

export class RelayError extends Error {
  readonly status: number;
  readonly reason: string;
  /** The relay's `retry-after` in milliseconds, when it sent one. */
  readonly retryAfterMs: number | null;

  constructor(status: number, reason: string, retryAfterMs: number | null = null) {
    super(`the push relay refused the push: ${status} ${reason}`);
    this.name = "RelayError";
    this.status = status;
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The relay says this registration is over for good (the phone's address died, or it was unregistered or expired): drop it (410 only, M22). */
export const isRelayRegistrationGone = (error: unknown): boolean => error instanceof RelayError && error.status === HTTP_GONE;

/** The relay refuses the secret or the id: a wrong secret, but also a key rotation or a WAF blip, so this alone never ends a registration. */
export const isRelayForbidden = (error: unknown): boolean => error instanceof RelayError && error.status === HTTP_FORBIDDEN;

export const isRelayRateLimited = (error: unknown): error is RelayError => error instanceof RelayError && error.status === HTTP_TOO_MANY_REQUESTS;

/** The relay's answer: its status, its `retry-after`, and its text (at most `MAX_ANSWER_CHARS`). */
type Answer = { status: number; retryAfter: string | undefined; text: string };

/** A relay answers with a short JSON error at most; more than this is not read. */
const MAX_ANSWER_CHARS = 64 * 1024;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;

function retryAfterMs(answer: Answer): number | null {
  const seconds = Number(answer.retryAfter);
  return answer.retryAfter !== undefined && Number.isFinite(seconds) && seconds >= 0 ? seconds * MS_PER_SECOND : null;
}

export type RelayClient = {
  send(target: RelayTarget, push: RelayPushRequest): Promise<void>;
  unregister(target: RelayTarget): Promise<void>;
};

const answerSchema = z.object({ error: z.string(), reason: z.string().optional() });

const MAX_REASON_CHARS = 120;
const KEY_LIKE = /[A-Za-z0-9_-]{32,}/g;

/** What the relay said, safe to log: a relay that echoes the send secret (or any key-like string) back does not get it into a log (F16). */
export function redactReason(text: string, secrets: string[]): string {
  const withoutSecrets = secrets.reduce((rest, secret) => rest.replaceAll(secret, "[redacted]"), text);
  return truncate(withoutSecrets.replace(KEY_LIKE, "[redacted]"), MAX_REASON_CHARS, "");
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function reasonOf(answer: Answer, secrets: string[]): string {
  const parsed = answerSchema.safeParse(parsedJson(answer.text));
  if (!parsed.success) return UNPARSEABLE;
  return redactReason(parsed.data.reason === undefined ? parsed.data.error : `${parsed.data.error}: ${parsed.data.reason}`, secrets);
}

/** How the client reaches the relay: the deadline, the name server, and whether the test sandbox's loopback relay counts. */
type Reach = { timeoutMs: number; resolve: Resolve; sandbox: boolean };

/**
 * One POST through a connection whose address passed the check (SEC-10, F10): the `lookup` the socket uses asks the
 * name server once and hands over only addresses that are public, so no second lookup can differ. An IP literal is
 * checked the same way (a socket never looks one up). Plain http only inside the test sandbox. No redirect is followed:
 * Node's http never follows one, and a 3xx is a refusal like any other status.
 */
async function postJson(url: URL, body: string, reach: Reach): Promise<Answer> {
  if (url.protocol !== "https:" && !(reach.sandbox && url.protocol === "http:")) throw new Error("the relay URL must use https");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) await checkedAddresses(host, reach.resolve, reach.sandbox);
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const headers = { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) };
    const request = send(url, { method: "POST", headers, lookup: checkedLookup(reach.resolve, reach.sandbox), signal: AbortSignal.timeout(reach.timeoutMs) }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        if (text.length < MAX_ANSWER_CHARS) text += chunk;
      });
      response.on("end", () => {
        const retryAfter = response.headers["retry-after"];
        resolve({ status: response.statusCode ?? 0, retryAfter: typeof retryAfter === "string" ? retryAfter : undefined, text });
      });
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function post(url: string, body: { sendSecret: string; [key: string]: unknown }, reach: Reach): Promise<void> {
  const answer = await postJson(new URL(url), JSON.stringify(body), reach);
  if (answer.status < HTTP_OK_MIN || answer.status > HTTP_OK_MAX) throw new RelayError(answer.status, reasonOf(answer, [body.sendSecret]), retryAfterMs(answer));
}

/**
 * `resolve`: the name server (the system's by default; tests hand in their own). `sandbox`: the test sandbox, where a
 * loopback relay over plain http stands in for the real one; never set outside the test runner (`core/sandbox.ts`).
 */
export function createRelayClient(timeoutMs: number = RELAY_TIMEOUT_MS, resolve: Resolve = systemResolve, sandbox: boolean = inTestSandbox()): RelayClient {
  const reach: Reach = { timeoutMs, resolve, sandbox };
  const url = (target: RelayTarget, path: string): string => new URL(path, target.relayUrl).toString();
  return {
    send: async (target, push): Promise<void> =>
      post(url(target, "/v1/send"), { relayId: target.relayId, sendSecret: target.sendSecret, ...push }, reach),
    unregister: async (target): Promise<void> => post(url(target, "/v1/unregister"), { relayId: target.relayId, sendSecret: target.sendSecret }, reach),
  };
}
