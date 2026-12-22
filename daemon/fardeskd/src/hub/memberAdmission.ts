// Who may use the member routes of a hub: a configured peer, seen by its source address, that also sends the master token
// this hub holds for it. The member's token is not the hub's, so these paths skip the bearer check of the app
// (server/context.ts, isMemberPath) and are judged here.
import { timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { plainAddress } from "../auth/nodeIdentity.js";
import { sha256 } from "../auth/tokenCrypto.js";
import type { Config } from "../config/config.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { clientIp } from "../server/context.js";
import type { AppEnv } from "../server/context.js";

const BEARER = /^Bearer (.+)$/;
const REFUSED = "this computer is not a member of this hub, or the token it sent is not the one this hub holds for it";

const sameSecret = (given: string, wanted: string): boolean => timingSafeEqual(sha256(given), sha256(wanted));

/** The name of the member behind this request; throws 403 (one message for every reason, so nothing is learned from it). */
export function admitMember(config: Config, c: Context<AppEnv>, log: Logger): string {
  const address = plainAddress(clientIp(c));
  const peer = config.peers.find((candidate) => new URL(candidate.url).hostname === address);
  const given = BEARER.exec(c.req.header("authorization") ?? "")?.[1];
  const wanted = peer === undefined ? undefined : config.coordinator.peerTokens[peer.name];
  if (peer === undefined || wanted === undefined || given === undefined || !sameSecret(given, wanted)) {
    log.warn("member_refused", { address, path: c.req.path });
    throw new FardeskError("forbidden", REFUSED);
  }
  return peer.name;
}
