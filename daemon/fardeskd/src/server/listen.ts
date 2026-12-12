// Starts the plain HTTP listener on exactly the given address (the tailnet address) and attaches the WebSocket stream.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import type { App } from "./context.js";
import { rememberPeerAddresses } from "./peerAddress.js";
import type { Bus } from "../core/bus.js";
import { errorFields } from "../core/errorFields.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import type { Services } from "../service/types.js";
import { MAX_BUFFERED_BYTES, attachStream } from "./stream.js";
import type { StreamRouter } from "./stream.js";

export type ListenOptions = {
  address: string;
  port: number;
  pingMs: number;
  maxBufferedBytes?: number;
  /** Extra stream paths (the hub's /m/<machine>/v1/stream). */
  streamRouter?: StreamRouter;
  /** Where a server error after the start goes; absent: standard error. */
  log?: Logger;
};

/**
 * Node closes an idle connection after 5 s, and the hub probes every 5 s: every probe then opened a new connection.
 * 65 s keeps one connection per client alive between probes. The headers timeout must be above it (Node's own rule).
 */
export const KEEP_ALIVE_TIMEOUT_MS = 65_000;
export const HEADERS_TIMEOUT_MS = KEEP_ALIVE_TIMEOUT_MS + 1000;
/**
 * How long a whole request may take to arrive. Node's default of 5 minutes cut off a picture that a phone uploaded on a
 * weak mobile link: the hub logged "Error: aborted" and the phone started the upload again from the first byte (#231).
 * 15 minutes carries 20 MB at about 25 kB/s; the headers still have to arrive within the headers timeout.
 */
export const REQUEST_TIMEOUT_MS = 15 * 60_000;

export type RunningServer = { server: Server; address: string; port: number; close(): Promise<void> };

/**
 * An error before the server listens fails the start (a taken port). The start's handler goes once it listens: left in
 * place it would take every later server error to a promise that has settled, and nobody would learn of it.
 */
async function listen(app: App, options: ListenOptions): Promise<Server> {
  const { address, port } = options;
  const log = options.log ?? createLogger(stderrSink, () => new Date());
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => { reject(error); };
    // Plain HTTP on exactly one address, the tailnet address: Tailscale (WireGuard) encrypts and authenticates the link.
    const server = serve({ fetch: app.fetch, port, hostname: address }, () => {
      server.off("error", failed);
      server.on("error", (error: Error) => { log.error("server_error", { address, port, ...errorFields(error) }); });
      resolve(server);
    }) as Server;
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.requestTimeout = REQUEST_TIMEOUT_MS;
    rememberPeerAddresses(server);
    server.once("error", failed);
  });
}

export async function startServer(app: App, options: ListenOptions, bus: Bus, services: Services): Promise<RunningServer> {
  const server = await listen(app, options);
  const stream = attachStream(server, bus, services, {
    pingMs: options.pingMs,
    maxBufferedBytes: options.maxBufferedBytes ?? MAX_BUFFERED_BYTES,
    router: options.streamRouter,
  });
  const bound = server.address() as AddressInfo;
  return {
    server,
    address: bound.address,
    port: bound.port,
    close: async (): Promise<void> => {
      stream.close();
      const closed = new Promise<void>((resolve) => server.close(() => { resolve(); }));
      server.closeAllConnections();
      await closed;
    },
  };
}
