// Pairing codes and master-token rotation: the auth operations around a device token.
import { updateConfigFile } from "../config/config.js";
import type { LoginResult, PairCodeResult, PairRequest } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { PAIR_PATH } from "../server/context.js";
import { MASTER_DEVICE_ID } from "./deviceRegistry.js";
import { MASTER_ROUTE, requireMasterCaller } from "./masterRoutes.js";
import { buildPairingPayload, pairingLink } from "../pairing/index.js";
import { newMasterToken } from "./masterToken.js";
import type { MasterToken } from "./masterToken.js";
import { PAIR_MAX_WRONG, createPairWindow } from "./pairCodes.js";
import type { PairWindow, PairWindowStatus } from "./pairCodes.js";
import { createHubPairing, createHubWindows, memberUsesHub } from "./hubPairing.js";
import type { HubWindows } from "./hubPairing.js";
import { createAttemptLimiter } from "./rateLimit.js";
import type { AuthDeps } from "./service.js";
import { ALLOW_LOGIN_FIX, PairingRefused, admitTailnetCaller, nobodyCanPairReason } from "./tailnetCaller.js";
import type { Admitted, TailnetGate } from "./tailnetCaller.js";
import { LOOPBACK_NODE, isLoopbackCaller, sameNode } from "./nodeBinding.js";
import type { NodeBinding } from "./nodeBinding.js";
import { MS_PER_SECOND } from "../core/time.js";
import { HTTP_OK, HTTP_TOO_MANY_REQUESTS } from "./httpStatus.js";

const OPEN_ROUTE = "/v1/auth/pair-code";
const MASTER_NAME = "master token";
/** A window a member asked the hub for: its `pairedBy` is `member:<name>`, a machine like the master token, not a device that can be revoked. */
export const MEMBER_OPENER_PREFIX = "member:";

/** Where an open-window request came from: the caller's address (audit) and the local address it reached (what the link names). */
export type PairOrigin = { ip: string; address: string };

/**
 * Where the window is opened. A member (hubAddress set, no hub of its own) opens it on its hub, so one scan gives the
 * phone every machine (`hub`, the default); `this-machine` keeps the window, and the phone, on this machine alone.
 */
export type PairScope = "hub" | "this-machine";

export type PairOps = {
  /** Master token or a paired device (feature "pair-other-device"). Writes a `pairing_opened` audit line naming the caller; `origin` is where the request came from and which local address it reached. */
  openPairWindow: (callerId: string, origin: PairOrigin, scope?: PairScope) => Promise<PairCodeResult>;
  /** Master token (any window) or the device that opened the window. Where the window of this code (its window id) stands; asking keeps an open window open. */
  pairWindowStatus: (callerId: string, windowId: string) => Promise<PairWindowStatus>;
  /** Master token (any window) or the device that opened the window. Closes the window of this code at once (what `fardeskd pair` does when it ends). */
  closePairWindow: (callerId: string, windowId: string) => Promise<void>;
  /**
   * Refuses (403, audited) a caller that Tailscale does not show as the same tailnet user as this computer, and a
   * caller on the Tailscale node of the device that opened the window; refuses (401) a window whose opening device is
   * no longer active; then redeems the code. The new device records who opened the window.
   */
  pair: (request: PairRequest, ip: string) => Promise<LoginResult>;
  /** Master token only. Writes a new master token to the config file and starts using it; device tokens stay valid. */
  rotateToken: (callerId: string) => void;
};

/** Issues the device token; `pairedBy` is who opened the window (`master` or a device id). */
export type IssueLogin = (deviceName: string, ip: string, node: NodeBinding, pairedBy: string) => LoginResult;

type PairParts = { deps: AuthDeps; tailnet: TailnetGate; master: MasterToken; issueLogin: IssueLogin };

type PairGuards = { window: PairWindow; gate: TailnetGate; limiter: ReturnType<typeof createAttemptLimiter> };

function createGuards({ config, now }: AuthDeps, gate: TailnetGate): PairGuards {
  return {
    window: createPairWindow(now),
    gate,
    limiter: createAttemptLimiter({ maxFailures: config.auth.maxFailures, windowMs: config.auth.windowSeconds * MS_PER_SECOND, now }),
  };
}

const WRONG_MESSAGE = "pairing code is wrong, already used or expired";
const CLOSED_MESSAGE = "no pairing window is open: run fardeskd pair on this computer and keep it running";
const LOCKED_MESSAGE = `pairing window closed after ${PAIR_MAX_WRONG} wrong codes`;
export const OPENER_GONE_MESSAGE = "the device that opened this pairing window was signed out or revoked: open a new window";
export const OWN_NODE_MESSAGE = "A device cannot pair its own Tailscale device again: pair from another device or at the computer";

/**
 * SEC-04: a window a paired device opened pairs only while that device is still active, and never a second token for
 * the opener's own Tailscale node. The loopback pseudo node of a test daemon is not a Tailscale node (a real daemon
 * never listens on loopback), so it is not judged by the second rule. A window of the master token passes.
 */
function judgeOpener({ registry, log }: AuthDeps, opener: string, admitted: Admitted): void {
  if (opener === MASTER_DEVICE_ID || opener.startsWith(MEMBER_OPENER_PREFIX)) return;
  const entry = registry.entries().find((candidate) => candidate.id === opener && candidate.revokedAt === null);
  if (entry === undefined) throw new FardeskError("unauthorized", OPENER_GONE_MESSAGE);
  if (entry.stableId === LOOPBACK_NODE.stableId || !sameNode(admitted.node, entry)) return;
  log.warn("pairing_refused_own_node", { openerId: opener });
  throw new PairingRefused(OWN_NODE_MESSAGE, admitted.device);
}

/** The opener of the open window, checked; a refusal counts as a failed attempt of the address. */
function admitOpener({ window, limiter }: PairGuards, deps: AuthDeps, admitted: Admitted, ip: string): string {
  try {
    const opener = window.openedBy();
    if (opener === null) throw new FardeskError("unauthorized", CLOSED_MESSAGE);
    judgeOpener(deps, opener, admitted);
    return opener;
  } catch (error) {
    limiter.recordFailure(ip);
    throw error;
  }
}

/**
 * Rate limit, then who is calling and who opened the window (before the code is touched, so a refused device cannot
 * burn it), then the code. Everything after the Tailscale answer runs in one turn, so the window judged is the window
 * redeemed. Returns the admitted caller (tailnet device and node) and the opener of the window it paired through.
 */
async function admitPairing(guards: PairGuards, deps: AuthDeps, request: PairRequest, ip: string): Promise<{ admitted: Admitted; opener: string }> {
  const { window, gate, limiter } = guards;
  const admitted = await admitTailnetCaller(limiter, gate, ip);
  const { device } = admitted;
  const opener = admitOpener(guards, deps, admitted, ip);
  const result = window.redeem(request.code);
  if (result === "ok") {
    limiter.recordSuccess(ip);
    return { admitted, opener };
  }
  limiter.recordFailure(ip);
  if (result === "locked") {
    deps.audit.record({ event: "pairing_locked", deviceId: null, method: "POST", route: PAIR_PATH, sessionId: null, result: HTTP_TOO_MANY_REQUESTS, ip, ...(device === null ? {} : { peer: device }) });
    throw new FardeskError("rate_limited", LOCKED_MESSAGE);
  }
  throw new FardeskError("unauthorized", result === "no_window" ? CLOSED_MESSAGE : WRONG_MESSAGE);
}

/** The master token reaches every window; a device only the window it opened itself. */
function requireWindowAccess(owner: string | null, callerId: string, what: string): void {
  if (callerId === MASTER_DEVICE_ID || owner === callerId) return;
  throw new FardeskError("unauthorized", `only the master token or the device that opened the pairing window can ${what}`);
}

function openerName({ registry }: AuthDeps, callerId: string): string {
  if (callerId === MASTER_DEVICE_ID) return MASTER_NAME;
  return registry.list(null).find((device) => device.id === callerId)?.name ?? callerId;
}

/** #584: no code is shown that no device could use. A daemon reached on loopback (a test daemon) is paired from this computer itself. */
async function requireSomebodyToPair(gate: TailnetGate, computer: string, address: string): Promise<void> {
  if (isLoopbackCaller(address) || (await gate.admitsSomebody())) return;
  throw new FardeskError("forbidden", `${nobodyCanPairReason(computer)}. To change that, ${ALLOW_LOGIN_FIX}.`);
}

function windowOps({ window, gate }: PairGuards, deps: AuthDeps, onHub: HubWindows | null): Pick<PairOps, "openPairWindow" | "pairWindowStatus" | "closePairWindow"> {
  const auditOpened = (callerId: string, ip: string): void => {
    deps.audit.record({ event: "pairing_opened", deviceId: callerId, deviceName: openerName(deps, callerId), method: "POST", route: OPEN_ROUTE, sessionId: null, result: HTTP_OK, ip });
  };
  return {
    async openPairWindow(callerId, { ip, address }, scope = "hub"): Promise<PairCodeResult> {
      if (onHub !== null && scope === "hub" && callerId === MASTER_DEVICE_ID) {
        const opened = await onHub.open(callerId);
        auditOpened(callerId, ip);
        return opened;
      }
      await requireSomebodyToPair(gate, deps.config.name, address);
      const opened = window.open(callerId);
      auditOpened(callerId, ip);
      return { ...opened, link: pairingLink(buildPairingPayload(deps.config, address, opened.code)) };
    },
    async pairWindowStatus(callerId, windowId): Promise<PairWindowStatus> {
      const hubOwner = onHub?.ownerOf(windowId) ?? null;
      requireWindowAccess(hubOwner ?? window.ownerOf(windowId), callerId, "read the pairing window");
      return hubOwner === null || onHub === null ? window.status(windowId) : onHub.status(windowId);
    },
    async closePairWindow(callerId, windowId): Promise<void> {
      const hubOwner = onHub?.ownerOf(windowId) ?? null;
      requireWindowAccess(hubOwner ?? window.ownerOf(windowId), callerId, "close the pairing window");
      if (hubOwner === null || onHub === null) window.close(windowId);
      else await onHub.close(windowId);
    },
  };
}

export function createPairOps({ deps, tailnet, master, issueLogin }: PairParts): PairOps {
  const guards = createGuards(deps, tailnet);
  // The master token as it is now: `rotateToken` replaces it, and the hub is asked with the new one from then on.
  let masterToken = deps.config.token;
  const onHub = memberUsesHub(deps.config) ? createHubWindows(createHubPairing(deps.config, () => masterToken)) : null;
  return {
    ...windowOps(guards, deps, onHub),
    async pair(request, ip): Promise<LoginResult> {
      const { admitted, opener } = await admitPairing(guards, deps, request, ip);
      let login: LoginResult;
      try {
        login = issueLogin(request.deviceName, ip, admitted.node, opener);
      } catch (error) {
        // The phone got no token: the code is not spent and the window is not paired.
        guards.window.giveBack(request.code);
        throw error;
      }
      guards.window.paired({ deviceName: request.deviceName, deviceId: login.deviceId, tailnetDevice: admitted.device });
      return login;
    },
    rotateToken(callerId): void {
      requireMasterCaller(MASTER_ROUTE.rotateToken, callerId, "rotate the master token");
      const token = newMasterToken();
      updateConfigFile(deps.configPath, { token });
      master.replace(token);
      masterToken = token;
      deps.log.info("master_token_rotated");
    },
  };
}
