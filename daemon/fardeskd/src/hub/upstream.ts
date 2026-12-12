// One upstream WebSocket to a peer's /v1/stream, reconnecting with backoff (1 s doubling to 15 s).
import { WebSocket } from "ws";
import { MAX_ANSWER_BYTES } from "../core/boundedRead.js";
import { startHeartbeat } from "../core/heartbeat.js";
import { PEER_REQUEST_TIMEOUT_MS } from "../core/time.js";

export const RECONNECT_FIRST_MS = 1000;
export const RECONNECT_MAX_MS = 15_000;
/** The peer's own ping period: a peer that stays silent for two of them is gone, and the socket is dropped and reopened. */
export const UPSTREAM_PING_MS = 20_000;
/**
 * How long the peer may stay silent while the stream is being opened. The heartbeat starts only once it is open and the
 * reconnect only on close, so without it a member that takes the connection but never answers the upgrade leaves the hub
 * without a live stream for good (#302). The usual deadline of a request to another machine.
 */
export const UPSTREAM_HANDSHAKE_MS = PEER_REQUEST_TIMEOUT_MS;
const STREAM_PATH = "/v1/stream";

export type UpstreamOptions = {
  baseUrl: string;
  token: string;
  /** Heartbeat period; a test sets a short one. */
  pingMs?: number;
  /** Handshake deadline; a test sets a short one. */
  handshakeMs?: number;
  /** Raw text of every message the peer sends. */
  onMessage(raw: string): void;
  /** True once the socket is open, false when it closed. */
  onLive(live: boolean): void;
};

export type Upstream = { close(): void };

const streamUrl = (baseUrl: string): string => `${baseUrl.replace(/\/+$/, "").replace(/^http/, "ws")}${STREAM_PATH}`;

function wire(ws: WebSocket, options: UpstreamOptions, onOpen: () => void, onClose: () => void): void {
  ws.on("open", () => {
    onOpen();
    startHeartbeat(ws, options.pingMs ?? UPSTREAM_PING_MS);
    options.onLive(true);
  });
  ws.on("message", (data: Buffer) => { options.onMessage(data.toString("utf8")); });
  ws.on("unexpected-response", (_request, response) => {
    response.resume();
    ws.terminate();
  });
  ws.on("error", () => undefined);
  ws.once("close", () => {
    options.onLive(false);
    onClose();
  });
}

export function openUpstream(options: UpstreamOptions): Upstream {
  let socket: WebSocket | null = null;
  let timer: NodeJS.Timeout | null = null;
  let delay = RECONNECT_FIRST_MS;
  let closed = false;

  function connect(): void {
    // One stream message is at most as large as any other answer of a member (L-4); a larger one closes the socket.
    // A handshake past its deadline ends in "close", which reconnects with the backoff below.
    const handshakeTimeout = options.handshakeMs ?? UPSTREAM_HANDSHAKE_MS;
    socket = new WebSocket(streamUrl(options.baseUrl), { headers: { authorization: `Bearer ${options.token}` }, maxPayload: MAX_ANSWER_BYTES, handshakeTimeout });
    wire(socket, options, () => { delay = RECONNECT_FIRST_MS; }, () => {
      if (closed) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, RECONNECT_MAX_MS);
    });
  }

  connect();
  return {
    close(): void {
      closed = true;
      if (timer !== null) clearTimeout(timer);
      socket?.terminate();
    },
  };
}
