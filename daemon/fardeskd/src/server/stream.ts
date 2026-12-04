// WebSocket /v1/stream: hello, then every bus event, plus pings. Slow clients are dropped; revoked devices are cut off.
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";
import type { SessionSummary, StreamEvent } from "../contract/schema.js";
import type { Bus } from "../core/bus.js";
import { FardeskError, HTTP_STATUS } from "../core/errors.js";
import { startHeartbeat } from "../core/heartbeat.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import type { Services } from "../service/types.js";
import { requireCaller } from "./auth.js";
import { errorBody } from "./errorBody.js";
import { peerAddressOf } from "./peerAddress.js";

export const STREAM_PATH = "/v1/stream";
export const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
const CLOSE_POLICY_VIOLATION = 1008;
const REVOKED_REASON = "token_revoked";
const NODE_CHECK_FAILED_REASON = "node_check_failed";
const HTTP_STATUS_TEXT: Record<number, string> = { 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 429: "Too Many Requests", 500: "Internal Server Error", 503: "Service Unavailable" };

/** Serves one accepted socket. */
export type StreamServe = (socket: WebSocket) => void;
/** Maps an upgrade path to this machine's own stream ("local"), to another handler, or null when the path is not its own. May throw FardeskError. */
export type StreamRouter = (pathname: string) => "local" | StreamServe | null;
export type StreamOptions = { pingMs: number; maxBufferedBytes: number; router?: StreamRouter | undefined; log?: Logger | undefined };
export type Stream = { close(): void };

const loggerOf = (options: StreamOptions): Logger => options.log ?? createLogger(stderrSink, () => new Date());

/** A request target that cannot be parsed is the client's fault: 400. */
function pathnameOf(target: string | undefined): string {
  try {
    return new URL(target ?? "", "http://fardesk").pathname;
  } catch {
    throw new FardeskError("invalid_request", "the request target is not valid");
  }
}

/** Answers the refusal on the raw socket and closes it. An error that is not a refusal is logged and answered 500, never rethrown (that would end the process). */
function rejectUpgrade(socket: Duplex, error: unknown, log: Logger): void {
  if (!(error instanceof FardeskError)) log.error("upgrade_failed", { error: error instanceof Error ? error.name : "unknown" });
  const refusal = error instanceof FardeskError ? error : new FardeskError("internal", "internal error");
  const status = HTTP_STATUS[refusal.code];
  const body = JSON.stringify(errorBody(refusal.code, refusal.message));
  const head = `HTTP/1.1 ${status} ${HTTP_STATUS_TEXT[status] ?? "Error"}`;
  socket.end(`${head}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`, () => { socket.destroy(); });
}

/**
 * Which `session` events a client gets: only those of sessions its list shows (`services.sessions()`: live ones, the
 * newest ended ones), as the store also holds hundreds of hidden ended sessions. A session the client was told about
 * that then leaves the list still gets its last event (it ended), once, so the client does not keep it "working".
 */
function sessionFilter(services: Services, told: Set<string>): (session: SessionSummary) => boolean {
  return (session) => {
    if (session.status !== "ended") {
      told.add(session.id);
      return true;
    }
    if (services.sessions().some((listed) => listed.id === session.id)) {
      told.add(session.id);
      return true;
    }
    return told.delete(session.id);
  };
}

function serve(socket: WebSocket, bus: Bus, services: Services, options: StreamOptions): void {
  const send = (event: StreamEvent): void => {
    if (socket.bufferedAmount > options.maxBufferedBytes) {
      socket.terminate();
      return;
    }
    socket.send(JSON.stringify(event));
  };
  const sessions = services.sessions();
  const shows = sessionFilter(services, new Set(sessions.map((session) => session.id)));
  send({ type: "hello", machine: services.machine(), sessions });
  const unsubscribe = bus.subscribe((event) => {
    if (event.type !== "session" || shows(event.session)) send(event);
  });
  // The app-level ping text event stays for clients that watch it; the protocol ping is what finds a half-open socket.
  startHeartbeat(socket, options.pingMs, () => { send({ type: "ping", ts: new Date().toISOString() }); });
  socket.once("close", unsubscribe);
}

async function upgradeTarget(request: IncomingMessage, services: Services, options: StreamOptions): Promise<{ deviceId: string; target: "local" | StreamServe }> {
  const deviceId = await requireCaller(services.auth, request.headers.authorization, peerAddressOf(request.socket));
  const pathname = pathnameOf(request.url);
  const target = pathname === STREAM_PATH ? "local" : options.router?.(pathname);
  if (target === null || target === undefined) throw new FardeskError("not_found", "no such stream path");
  return { deviceId, target };
}

/**
 * The token of an open stream stays valid only while Tailscale still shows the connection coming from the node the
 * token belongs to: asked again every `nodeCheckMs` (the whois cache lifetime), a mismatch or a silent Tailscale closes
 * the stream with 1008 and the code of the refusal.
 */
function watchNode(ws: WebSocket, request: IncomingMessage, services: Services): void {
  const ip = peerAddressOf(request.socket);
  const timer = setInterval(() => {
    requireCaller(services.auth, request.headers.authorization, ip, true).catch((error: unknown) => {
      ws.close(CLOSE_POLICY_VIOLATION, error instanceof FardeskError ? error.code : NODE_CHECK_FAILED_REASON);
    });
  }, services.auth.nodeCheckMs);
  ws.once("close", () => { clearInterval(timer); });
}

type StreamContext = { bus: Bus; services: Services; options: StreamOptions };

function serveAccepted({ bus, services, options }: StreamContext, ws: WebSocket, request: IncomingMessage, target: "local" | StreamServe): void {
  watchNode(ws, request, services);
  // The local stream starts its own heartbeat (it also sends the app-level ping); a relayed one only needs the protocol ping.
  if (target !== "local") startHeartbeat(ws, options.pingMs);
  if (target === "local") serve(ws, bus, services, options);
  else target(ws);
}

/** F04: a revoke that lands while an upgrade is still being checked finds no socket to close, so it is remembered by sequence number. */
function trackRevocations(): { note: (ids: string[]) => void; now: () => number; since: (id: string, startedAt: number) => boolean } {
  const revokedAt = new Map<string, number>();
  let sequence = 0;
  return {
    note(ids): void {
      sequence += 1;
      for (const id of ids) revokedAt.set(id, sequence);
    },
    now: () => sequence,
    since: (id, startedAt) => (revokedAt.get(id) ?? 0) > startedAt,
  };
}

type Open = { wss: WebSocketServer; owners: Map<WebSocket, string>; revocations: ReturnType<typeof trackRevocations> };

function upgradeHandler(context: StreamContext, open: Open): (request: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const { wss, owners, revocations } = open;
  return (request, socket, head) => {
    // After "upgrade" the HTTP server no longer watches this socket: a client that hangs up mid-upgrade (a phone
    // going to the background) would raise an unhandled ECONNRESET and end the whole daemon.
    socket.on("error", () => { socket.destroy(); });
    const startedAt = revocations.now();
    const fail = (error: unknown): void => { rejectUpgrade(socket, error, loggerOf(context.options)); };
    upgradeTarget(request, context.services, context.options).then(({ deviceId, target }) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        // An oversized or malformed frame makes ws emit "error" on this socket: without a listener that throws and ends
        // the whole daemon. It closes this one connection instead (local and relayed targets alike).
        ws.on("error", () => { ws.terminate(); });
        if (revocations.since(deviceId, startedAt)) {
          ws.close(CLOSE_POLICY_VIOLATION, REVOKED_REASON);
          return;
        }
        owners.set(ws, deviceId);
        ws.once("close", () => { owners.delete(ws); });
        serveAccepted(context, ws, request, target);
      });
    }, fail).catch(fail);
  };
}

export function attachStream(server: Server, bus: Bus, services: Services, options: StreamOptions): Stream {
  const open: Open = { wss: new WebSocketServer({ noServer: true, maxPayload: 1024 }), owners: new Map(), revocations: trackRevocations() };
  const stopListening = services.auth.onRevoked((deviceIds) => {
    open.revocations.note(deviceIds);
    for (const [socket, deviceId] of open.owners) if (deviceIds.includes(deviceId)) socket.close(CLOSE_POLICY_VIOLATION, REVOKED_REASON);
  });
  server.on("upgrade", upgradeHandler({ bus, services, options }, open));
  return {
    close(): void {
      stopListening();
      for (const client of open.wss.clients) client.terminate();
      open.wss.close();
    },
  };
}
