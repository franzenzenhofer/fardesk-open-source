// A hub member as a plain HTTP server for the hub's own tests (fan-out, kept messages): it answers the probe like a
// machine, records every POST and answers it with `status`. It listens at once, or only when the test calls `listen()`
// (a member that is away first). The servers and peer monitors a test made are closed after each test.
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach } from "vitest";
import { WebSocketServer } from "ws";
import { macosMachine } from "../../src/contract/fixturesSessions.js";
import { createLogger } from "../../src/core/log.js";
import type { Logger } from "../../src/core/log.js";
import { createPeerMonitor } from "../../src/hub/monitor.js";
import type { PeerMonitor } from "../../src/hub/monitor.js";
import { freePort } from "./ports.js";

/** `status`: what the member answered to this POST. */
export type Received = { path: string; body: string; header: string | undefined; status: number };
/** `streams`: from now on it takes streams too; the server that holds them. */
export type FakeMember = { url: string; received: Received[]; listen(): Promise<void>; streams(): WebSocketServer };
/** One answer of a member that answers its first POSTs differently. */
export type Answer = { status: number; delayMs?: number };
export type MemberOptions = {
  status: number;
  /** Answers each POST this late (a slow member). */
  delayMs?: number;
  /** Listens only on `listen()`. */
  away?: boolean;
  /** The error message of a 4xx/5xx answer. */
  refusal?: string;
  /** The answers to the first POSTs, in turn; the ones after them get `status` and `delayMs`. */
  answers?: Answer[];
};

const open: { servers: Server[]; monitors: PeerMonitor[] } = { servers: [], monitors: [] };

afterEach(async () => {
  for (const monitor of open.monitors.splice(0)) monitor.close();
  for (const server of open.servers.splice(0)) await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
});

const answerOf = (status: number, refusal: string): string => (status < 300 ? "{\"ok\":true}" : JSON.stringify({ error: { code: "not_found", message: refusal } }));

export async function fakeMember({ status, delayMs = 0, away = false, refusal = "refused", answers = [] }: MemberOptions): Promise<FakeMember> {
  const port = await freePort();
  const received: Received[] = [];
  const turns = [...answers];
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.method !== "POST") {
      response.end(request.url === "/v1/machine" ? JSON.stringify(macosMachine) : "[]");
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const turn = turns.shift() ?? { status, delayMs };
      received.push({ path: request.url ?? "", body: Buffer.concat(chunks).toString("utf8"), header: request.headers["x-test"] as string | undefined, status: turn.status });
      setTimeout(() => { response.writeHead(turn.status).end(answerOf(turn.status, refusal)); }, turn.delayMs ?? 0);
    });
  });
  open.servers.push(server);
  const listen = async (): Promise<void> => new Promise<void>((resolve) => { server.listen(port, "127.0.0.1", resolve); });
  if (!away) await listen();
  return { url: `http://127.0.0.1:${port}`, received, listen, streams: () => new WebSocketServer({ server }) };
}

/** The hub's monitor of a fake member (probing every 100 ms), closed after the test. */
export function watchMember(name: string, url: string, log: Logger = createLogger(() => undefined, () => new Date()), onOnline?: () => void): PeerMonitor {
  const monitor = createPeerMonitor({ name, url, token: "t", probeMs: 100, log, ...(onOnline === undefined ? {} : { onOnline }) });
  open.monitors.push(monitor);
  return monitor;
}
