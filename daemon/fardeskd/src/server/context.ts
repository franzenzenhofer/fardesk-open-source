// Types and helpers shared by the app, the route modules and the stream.
import type { Context, Hono, Input } from "hono";
import type { IncomingMessage } from "node:http";
import { MEMBER_PAIR_CODE_PATH, MEMBER_PAIR_WINDOW_PATH } from "../auth/hubPairing.js";
import { MEMBER_NETWORK_PATH } from "../hub/networkShape.js";
import { UNKNOWN_ADDRESS, peerAddressOf } from "./peerAddress.js";

/** What @hono/node-server hands every request as `c.env`. */
type NodeEnv = { incoming?: IncomingMessage; server?: { incoming?: IncomingMessage } };

export const PAIR_PATH = "/v1/auth/pair";
/** Opens a pairing window (authRoutes.ts); asked of Tailscale afresh (freshRoutes.ts). */
export const PAIR_CODE_PATH = "/v1/auth/pair-code";
/** Revokes devices (authRoutes.ts); asked of Tailscale afresh (freshRoutes.ts). */
export const REVOKE_PATH = "/v1/auth/revoke";
/** Pairing is the only route without a bearer, and only on the machine itself: the hub does not forward it (F06). */
export const isPublicAuthPath = (path: string): boolean => path === PAIR_PATH;
const MEMBER_PATHS: readonly string[] = [MEMBER_PAIR_CODE_PATH, MEMBER_PAIR_WINDOW_PATH, `${MEMBER_PAIR_WINDOW_PATH}/close`, MEMBER_NETWORK_PATH];
/** A member asks its hub (for a pairing window, for the list of computers) with the member's own master token, which the hub's bearer check does not know; these routes judge source address and token themselves (hub/memberAdmission.ts). */
export const isMemberPath = (path: string): boolean => MEMBER_PATHS.includes(path);
/** The hub sets this on a request it forwards for a paired device; a member trusts it only on a master-token request (the hub's), so the registrations stay bound to that device (SEC-03). */
export const ACTING_DEVICE_HEADER = "x-fardesk-acting-device";
export type AppEnv = { Variables: { deviceId: string; /** The paired device behind a hub-forwarded master request, else unset. */ actingDevice?: string; /** Set by a refused pairing: the caller's tailnet device name, for the audit line; unset on every other request. */ peer?: string } };
export type App = Hono<AppEnv>;

/** The Node request behind a Hono request; undefined outside a real connection. */
const incomingOf = <P extends string, I extends Input>(c: Context<AppEnv, P, I>): IncomingMessage | undefined => {
  const env = c.env as NodeEnv | undefined;
  return (env?.server ?? env)?.incoming;
};

/** The peer address cached when the connection opened (#107); "unknown" is refused by the node check. */
export const clientIp = <P extends string, I extends Input>(c: Context<AppEnv, P, I>): string => {
  const incoming = incomingOf(c);
  return incoming === undefined ? UNKNOWN_ADDRESS : peerAddressOf(incoming.socket);
};

/** The address of this daemon that the request arrived on (the tailnet address it listens on); unknown outside a real connection. */
export const localAddress = <P extends string, I extends Input>(c: Context<AppEnv, P, I>): string =>
  incomingOf(c)?.socket.localAddress ?? UNKNOWN_ADDRESS;
