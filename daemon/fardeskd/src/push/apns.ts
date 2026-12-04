import { connect } from "node:http2";
import type { ClientHttp2Session, ClientHttp2Stream } from "node:http2";
import { z } from "zod";
import type { ApnsTokenSource } from "./apnsJwt.js";

export const APNS_HOSTS = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
} as const;

const HTTP_OK = 200;
const ALERT_PRIORITY = "10";
const BACKGROUND_PRIORITY = "5";
/** HTTP 410: Apple's and the push relay's answer for an address or registration that is gone for good. */
export const HTTP_GONE = 410;
const UNPARSEABLE_REASON = "UnparseableResponse";
const DEAD_TOKEN_REASONS: readonly string[] = ["BadDeviceToken", "Unregistered"];
const TIME_SENSITIVE_CATEGORIES: readonly string[] = ["PERMISSION", "QUESTION", "TERMINAL"];
const RESOLVED_CATEGORY: ApnsCategory = "RESOLVED";

export type ApnsEnvironment = keyof typeof APNS_HOSTS;
export type ApnsHosts = Record<ApnsEnvironment, string>;
/** RESOLVED: the quiet replacement of a request push that was answered, expired or dropped (passive, no sound, no actions; its data has `kind: "resolved"` and the `requestId`). */
export type ApnsCategory = "PERMISSION" | "QUESTION" | "TERMINAL" | "DONE" | "ENDED" | "RESOLVED";

export type ApnsNotification = {
  title: string;
  body: string;
  category: ApnsCategory;
  threadId: string;
  data: Record<string, string>;
  collapseId?: string;
};

export type ApnsClientOptions = {
  tokenSource: ApnsTokenSource;
  topic: string;
  hosts: ApnsHosts;
  ca?: string;
  /** Per request, default 5 s (`DEFAULT_REQUEST_TIMEOUT_MS`). */
  requestTimeoutMs?: number;
};

export type ApnsClient = {
  send(deviceToken: string, environment: ApnsEnvironment, notification: ApnsNotification): Promise<void>;
  /** Silent push (`content-available: 1`) carrying only the given string fields, e.g. the wipe command. */
  sendBackground(deviceToken: string, environment: ApnsEnvironment, data: Record<string, string>): Promise<void>;
  close(): void;
};

export class ApnsError extends Error {
  readonly status: number;
  readonly reason: string;

  constructor(status: number, reason: string) {
    super(`APNs rejected the push: ${status} ${reason}`);
    this.name = "ApnsError";
    this.status = status;
    this.reason = reason;
  }
}

export function isDeadTokenError(error: unknown): boolean {
  return error instanceof ApnsError && (error.status === HTTP_GONE || DEAD_TOKEN_REASONS.includes(error.reason));
}

const reasonSchema = z.object({ reason: z.string() });

function parseReason(body: string): string {
  try {
    const parsed = reasonSchema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data.reason : UNPARSEABLE_REASON;
  } catch {
    return UNPARSEABLE_REASON;
  }
}

const isResolved = (notification: ApnsNotification): boolean => notification.category === RESOLVED_CATEGORY;

function interruptionOf(notification: ApnsNotification): "passive" | "time-sensitive" | "active" {
  if (isResolved(notification)) return "passive";
  return TIME_SENSITIVE_CATEGORIES.includes(notification.category) ? "time-sensitive" : "active";
}

export function buildPayload(notification: ApnsNotification): string {
  return JSON.stringify({
    aps: {
      alert: { title: notification.title, body: notification.body },
      // A resolved notice only swaps the stale request on the device: no sound.
      ...(isResolved(notification) ? {} : { sound: "default" }),
      category: notification.category,
      "thread-id": notification.threadId,
      "interruption-level": interruptionOf(notification),
    },
    ...notification.data,
  });
}

type SessionPool = { sessionFor(host: string): ClientHttp2Session; drop(host: string): void; closeAll(): void };

function createSessionPool(ca: string | undefined): SessionPool {
  const sessions = new Map<string, ClientHttp2Session>();
  return {
    sessionFor(host): ClientHttp2Session {
      const existing = sessions.get(host);
      if (existing !== undefined) return existing;
      const session = connect(host, ca === undefined ? {} : { ca });
      const forget = (): void => {
        if (sessions.get(host) === session) sessions.delete(host);
      };
      session.on("close", forget);
      session.on("error", forget);
      sessions.set(host, session);
      return session;
    },
    // A session that failed a request is not trusted again: destroy it so the next request opens a new connection.
    drop(host): void {
      sessions.get(host)?.destroy();
      sessions.delete(host);
    },
    closeAll(): void {
      for (const session of sessions.values()) session.close();
      sessions.clear();
    },
  };
}

type Delivery = { pushType: "alert" | "background"; priority: string; collapseId?: string | undefined; payload: string };

function buildHeaders(options: ApnsClientOptions, deviceToken: string, delivery: Delivery): Record<string, string> {
  return {
    ":method": "POST",
    ":path": `/3/device/${deviceToken}`,
    authorization: `bearer ${options.tokenSource.token()}`,
    "apns-topic": options.topic,
    "apns-push-type": delivery.pushType,
    "apns-priority": delivery.priority,
    "content-type": "application/json",
    ...(delivery.collapseId === undefined ? {} : { "apns-collapse-id": delivery.collapseId }),
  };
}

export function buildBackgroundPayload(data: Record<string, string>): string {
  return JSON.stringify({ aps: { "content-available": 1 }, ...data });
}

/** A pooled HTTP/2 session can go stale after a quiet period and then never answer: no request waits longer than this. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 5000;

async function exchange(request: ClientHttp2Stream, payload: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  let status = 0;
  let body = "";
  request.setEncoding("utf8");
  request.on("response", (headers) => {
    status = Number(headers[":status"]);
  });
  request.on("data", (chunk: string) => {
    body += chunk;
  });
  const finished = new Promise<void>((resolve, reject) => {
    request.on("error", reject);
    request.on("end", () => { if (status !== 0) resolve(); });
    request.on("close", () => { reject(new Error("APNs closed the stream before it answered")); });
  });
  const timer = setTimeout(() => { request.destroy(new Error(`APNs did not answer within ${timeoutMs} ms`)); }, timeoutMs);
  request.end(payload);
  try {
    await finished;
  } finally {
    clearTimeout(timer);
  }
  return { status, body };
}

/** An APNs answer is final. Anything else (connection error, timeout) points at a stale session: drop it, try once more on a fresh one. */
async function withOneRetry(send: () => Promise<void>, dropSession: () => void): Promise<void> {
  try {
    await send();
  } catch (error) {
    if (error instanceof ApnsError) throw error;
    dropSession();
    await send();
  }
}

export function createApnsClient(options: ApnsClientOptions): ApnsClient {
  const pool = createSessionPool(options.ca);
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const attempt = async (deviceToken: string, host: string, delivery: Delivery): Promise<void> => {
    const request = pool.sessionFor(host).request(buildHeaders(options, deviceToken, delivery));
    const { status, body } = await exchange(request, delivery.payload, timeoutMs);
    if (status !== HTTP_OK) throw new ApnsError(status, parseReason(body));
  };
  const deliver = async (deviceToken: string, environment: ApnsEnvironment, delivery: Delivery): Promise<void> => {
    const host = options.hosts[environment];
    await withOneRetry(async () => attempt(deviceToken, host, delivery), () => { pool.drop(host); });
  };
  return {
    send: async (deviceToken, environment, notification): Promise<void> =>
      deliver(deviceToken, environment, {
        pushType: "alert",
        priority: isResolved(notification) ? BACKGROUND_PRIORITY : ALERT_PRIORITY,
        collapseId: notification.collapseId,
        payload: buildPayload(notification),
      }),
    sendBackground: async (deviceToken, environment, data): Promise<void> =>
      deliver(deviceToken, environment, { pushType: "background", priority: BACKGROUND_PRIORITY, payload: buildBackgroundPayload(data) }),
    close(): void {
      pool.closeAll();
    },
  };
}
