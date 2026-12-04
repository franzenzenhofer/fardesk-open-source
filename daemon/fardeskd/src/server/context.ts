// Types and helpers shared by the app, the route modules and the stream.
import type { Context, Hono, Input } from "hono";
import type { IncomingMessage } from "node:http";
import { UNKNOWN_ADDRESS, peerAddressOf } from "./peerAddress.js";

/** What @hono/node-server hands every request as `c.env`. */
type NodeEnv = { incoming?: IncomingMessage; server?: { incoming?: IncomingMessage } };

export const PAIR_PATH = "/v1/auth/pair";
/** Pairing is the only route without a bearer, and only on the machine itself: the hub does not forward it (F06). */
export const isPublicAuthPath = (path: string): boolean => path === PAIR_PATH;
/** The hub sets this on a request it forwards for a paired device; a member trusts it only on a master-token request (the hub's), so the registrations stay bound to that device (SEC-03). */
export const ACTING_DEVICE_HEADER = "x-fardesk-acting-device";
export type AppEnv = { Variables: { deviceId: string; /** The paired device behind a hub-forwarded master request, else unset. */ actingDevice?: string; /** Set by a refused pairing: the caller's tailnet device name, for the audit line. */ peer: string } };
export type App = Hono<AppEnv>;

/** The peer address cached when the connection opened (#107); "unknown" is refused by the node check. */
export const clientIp = <P extends string, I extends Input>(c: Context<AppEnv, P, I>): string => {
  const env = c.env as NodeEnv | undefined;
  const incoming = (env?.server ?? env)?.incoming;
  return incoming === undefined ? UNKNOWN_ADDRESS : peerAddressOf(incoming.socket);
};

/** The address of this daemon that the request arrived on (the tailnet address it listens on); unknown outside a real connection. */
export const localAddress = <P extends string, I extends Input>(c: Context<AppEnv, P, I>): string => {
  const env = c.env as NodeEnv | undefined;
  const incoming = (env?.server ?? env)?.incoming;
  return incoming?.socket.localAddress ?? UNKNOWN_ADDRESS;
};
