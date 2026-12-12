// A member's request for a pairing window on this hub (additive routes, 4.44): the phone then gets the hub's payload
// (`hub: true`) and every machine from one scan. The hub refuses `/v1/auth/pair` through itself on purpose (a code is
// redeemed on the machine that issued it); this is how a member asks for a code on the hub instead.
// Who may ask: a configured peer, seen by its source address, that also sends the master token this hub holds for it.
// The member's token is not the hub's, so these paths skip the bearer check of the app (server/context.ts) and judge it here.
import { timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { MEMBER_OPENER_PREFIX } from "../auth/pairOps.js";
import { MEMBER_PAIR_CODE_PATH, MEMBER_PAIR_WINDOW_PATH } from "../auth/hubPairing.js";
import { plainAddress } from "../auth/nodeIdentity.js";
import { windowIdOf } from "../auth/pairCodes.js";
import { sha256 } from "../auth/tokenCrypto.js";
import type { Config } from "../config/config.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import type { Services } from "../service/types.js";
import { windowParam } from "../server/authRoutes.js";
import { clientIp, localAddress } from "../server/context.js";
import type { App, AppEnv } from "../server/context.js";

const BEARER = /^Bearer (.+)$/;
const REFUSED = "this computer is not a member of this hub, or the token it sent is not the one this hub holds for it";

const sameSecret = (given: string, wanted: string): boolean => timingSafeEqual(sha256(given), sha256(wanted));

/** The member behind this request; throws 403 (one message for every reason, so nothing is learned from it). */
function admitMember(config: Config, c: Context<AppEnv>, log: Logger): string {
  const address = plainAddress(clientIp(c));
  const peer = config.peers.find((candidate) => new URL(candidate.url).hostname === address);
  const given = BEARER.exec(c.req.header("authorization") ?? "")?.[1];
  const wanted = peer === undefined ? undefined : config.coordinator.peerTokens[peer.name];
  if (peer === undefined || wanted === undefined || given === undefined || !sameSecret(given, wanted)) {
    log.warn("member_pair_refused", { address });
    throw new FardeskError("forbidden", REFUSED);
  }
  return peer.name;
}

/**
 * The ids of the windows this hub opened for members. An id goes when its window is closed, and when the pairing window
 * no longer knows it (it remembers only the open window and the one it replaced): nothing is left to read then.
 */
function memberWindows(auth: Services["auth"]): { has: (windowId: string) => boolean; add: (windowId: string) => Promise<void>; forget: (windowId: string) => void } {
  const windows = new Set<string>();
  const known = async (windowId: string): Promise<boolean> => (await auth.pairWindowStatus(MASTER_DEVICE_ID, windowId)).state !== "none";
  return {
    has: (windowId) => windows.has(windowId),
    async add(windowId): Promise<void> {
      // The new window replaced the open one, so the older ids asked here are not open: asking keeps nothing open.
      const older = [...windows];
      const stillKnown = await Promise.all(older.map(known));
      older.forEach((id, index): void => { if (stillKnown[index] !== true) windows.delete(id); });
      windows.add(windowId);
    },
    forget: (windowId): void => { windows.delete(windowId); },
  };
}

export function registerMemberPairRoutes(app: App, services: Services, config: Config, log: Logger): void {
  const { auth } = services;
  const windows = memberWindows(auth);
  const ownWindow = (c: Context<AppEnv>): string => {
    admitMember(config, c, log);
    const windowId = windowParam(c);
    if (!windows.has(windowId)) throw new FardeskError("not_found", "this hub did not open that pairing window for a member");
    return windowId;
  };
  app.post(MEMBER_PAIR_CODE_PATH, async (c) => {
    const member = admitMember(config, c, log);
    const opened = await auth.openPairWindow(`${MEMBER_OPENER_PREFIX}${member}`, { ip: clientIp(c), address: localAddress(c) }, "this-machine");
    await windows.add(windowIdOf(opened.code));
    log.info("member_pair_window_opened", { member });
    return c.json(opened);
  });
  app.get(MEMBER_PAIR_WINDOW_PATH, async (c) => c.json(await auth.pairWindowStatus(MASTER_DEVICE_ID, ownWindow(c))));
  app.post(`${MEMBER_PAIR_WINDOW_PATH}/close`, async (c) => {
    const windowId = ownWindow(c);
    await auth.closePairWindow(MASTER_DEVICE_ID, windowId);
    windows.forget(windowId);
    return c.json({ ok: true });
  });
}
