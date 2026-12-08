// The auth facade: master token + device tokens, pairing by one-time code, revoke with wipe pushes.
import type { z } from "zod";
import type { AuditLog } from "../audit/store.js";
import type { RunCommand } from "../config/bind.js";
import type { Config } from "../config/config.js";
import { WIPE_COMMAND } from "../contract/schema.js";
import type { AuthDeviceList, DeviceRequest, LoginResult, logoutRequestSchema, Machine, PairRequest, RevokeRequest, revokeResultSchema } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import type { ApnsClient } from "../push/apns.js";
import type { DeviceStore } from "../push/deviceStore.js";
import type { RelayPush } from "../push/relayPush.js";
import { MASTER_DEVICE_ID } from "./deviceRegistry.js";
import type { DeviceEntry, DeviceRegistry } from "./deviceRegistry.js";
import { createMasterToken } from "./masterToken.js";
import type { MasterToken } from "./masterToken.js";
import { createPairOps } from "./pairOps.js";
import type { IssueLogin, PairOps } from "./pairOps.js";
import { createCallerNodes, DEVICE_MOVED_MESSAGE, sameNode } from "./nodeBinding.js";
import { createHubPin } from "./hubPin.js";
import type { CallerNodes } from "./nodeBinding.js";
import { createNodeIdentity, WHOIS_CACHE_MS } from "./nodeIdentity.js";
import { createTailnetGate } from "./tailnetCaller.js";

type LogoutRequest = z.infer<typeof logoutRequestSchema>;
type RevokeResult = z.infer<typeof revokeResultSchema>;

export type Caller = { state: "ok"; deviceId: string } | { state: "revoked" } | { state: "unknown" };

export type AuthDeps = {
  config: Config;
  configPath: string;
  registry: DeviceRegistry;
  pushDevices: DeviceStore;
  /** The relay registrations: a revoked or logged-out phone loses them. */
  relay: Pick<RelayPush, "forgetDevice">;
  apns: Pick<ApnsClient, "sendBackground"> | null;
  machine: () => Machine;
  /** Runs the Tailscale CLI to find out who a pairing caller is. */
  run: RunCommand;
  tailscaleCommands: string[];
  /** How long a whois answer is trusted (default 60 s); tests shorten it. */
  whoisCacheMs?: number | undefined;
  log: Logger;
  audit: AuditLog;
  now: () => number;
};

export type AuthService = {
  /**
   * Who the token belongs to, when it comes from the node it belongs to. Throws 401 `device_moved` / `master_token_wrong_node` /
   * `unauthorized` (source not in the tailnet), 503 `tailscale_unavailable`. `fresh` asks Tailscale again instead of the cache.
   */
  authenticate: (token: string, ip: string, fresh?: boolean) => Promise<Caller>;
  /** How often an open stream is checked again (the whois cache lifetime). */
  nodeCheckMs: number;
  /** Opens the pairing window (cancels the open one): a fresh single-use code, valid 2 minutes, for the pairing link. */
  openPairWindow: PairOps["openPairWindow"];
  pairWindowStatus: PairOps["pairWindowStatus"];
  closePairWindow: PairOps["closePairWindow"];
  /** Exchanges a pairing code for a device token (no bearer needed). */
  pair: (request: PairRequest, ip: string) => Promise<LoginResult>;
  rotateToken: (callerId: string) => void;
  logout: (deviceId: string, request: LogoutRequest) => void;
  devices: (currentId: string) => AuthDeviceList;
  /**
   * Revokes the named device (or all) and its pairing chain; the caller's own device goes only when it is named itself.
   * Writes a `devices_revoked` audit line with the ids. `chained` counts the devices that went through the chain.
   */
  revoke: (request: RevokeRequest, caller: RevokeCaller) => Promise<RevokeResult>;
  attachPush: (deviceId: string, request: DeviceRequest) => void;
  onRevoked: (listener: (deviceIds: string[]) => void) => () => void;
  /** Called with every device that was revoked or logged out here (id and APNs token): the hub tells its members, which forget what that device registered. */
  onRetired: (listener: (devices: RetiredDevice[]) => void) => () => void;
};

export type RetiredDevice = { id: string; apnsToken: string | null };

/** Who asks for a revoke (device id or `master`) and from which address, for the audit line. */
export type RevokeCaller = { deviceId: string; ip: string };

const REVOKE_ROUTE = "/v1/auth/revoke";
const REVOKE_OK = 200;

type Retirement = {
  closeSockets: (entries: { id: string }[]) => void;
  unregisterPush: (entries: DeviceEntry[]) => void;
  retireWithWipe: (entries: DeviceEntry[]) => Promise<void>;
  onRevoked: AuthService["onRevoked"];
  onRetired: AuthService["onRetired"];
};

async function wipePush({ apns, log, config }: AuthDeps, entry: DeviceEntry): Promise<void> {
  if (apns === null || entry.apnsToken === null || entry.apnsEnvironment === null) return;
  try {
    await apns.sendBackground(entry.apnsToken, entry.apnsEnvironment, { command: WIPE_COMMAND, machine: config.name });
  } catch (error) {
    log.warn("wipe_push_failed", { deviceId: entry.id, error: String(error) });
  }
}

function createListeners<T>(): { add: (listener: (value: T) => void) => () => void; emit: (value: T) => void } {
  const listeners = new Set<(value: T) => void>();
  return {
    add(listener): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    emit(value): void {
      for (const listener of listeners) listener(value);
    },
  };
}

function createRetirement(deps: AuthDeps): Retirement {
  const { pushDevices, relay, log } = deps;
  const revoked = createListeners<string[]>();
  const retiredListeners = createListeners<RetiredDevice[]>();
  const closeSockets = (entries: { id: string }[]): void => {
    revoked.emit(entries.map((entry) => entry.id));
  };
  const unregisterPush = (entries: DeviceEntry[]): void => {
    for (const entry of entries) {
      if (entry.apnsToken !== null) pushDevices.remove(entry.apnsToken);
      pushDevices.removeFor([entry.id]);
      void relay.forgetDevice(entry.id);
    }
    retiredListeners.emit(entries.map((entry): RetiredDevice => ({ id: entry.id, apnsToken: entry.apnsToken })));
  };
  return {
    closeSockets,
    unregisterPush,
    onRetired: retiredListeners.add,
    async retireWithWipe(entries): Promise<void> {
      closeSockets(entries);
      await Promise.all(entries.map(async (entry) => wipePush(deps, entry)));
      unregisterPush(entries);
      log.info("devices_revoked", { count: entries.length });
    },
    onRevoked: revoked.add,
  };
}

type Parts = { deps: AuthDeps; retirement: Retirement; master: MasterToken; nodes: CallerNodes };

function issueLoginFor(deps: AuthDeps): IssueLogin {
  return (deviceName, ip, node, pairedBy) => {
    const { token, device } = deps.registry.issue(deviceName, ip, node, pairedBy);
    deps.log.info("device_logged_in", { deviceId: device.id, pairedBy });
    return { token, deviceId: device.id, machine: deps.machine(), peers: deps.config.peers };
  };
}

function createSessionOps({ deps, retirement, master, nodes }: Parts): Pick<AuthService, "authenticate" | "logout" | "devices" | "attachPush"> {
  const { registry } = deps;
  return {
    async authenticate(token, ip, fresh): Promise<Caller> {
      if (master.matches(token)) {
        await nodes.requireMasterSource(ip, fresh);
        return { state: "ok", deviceId: MASTER_DEVICE_ID };
      }
      const result = registry.find(token);
      if (result.state !== "ok") return result;
      if (!sameNode(await nodes.nodeOf(ip, fresh), result.device)) throw new FardeskError("device_moved", DEVICE_MOVED_MESSAGE);
      registry.seen(result.device.id, ip);
      return { state: "ok", deviceId: result.device.id };
    },
    logout(deviceId): void {
      if (deviceId === MASTER_DEVICE_ID) throw new FardeskError("invalid_request", "the pairing token cannot log out");
      const revoked = registry.logout(deviceId);
      retirement.closeSockets(revoked);
      retirement.unregisterPush(revoked);
    },
    devices: (currentId): AuthDeviceList => ({ devices: registry.list(currentId) }),
    attachPush: (deviceId, request): void => {
      registry.attachPush(deviceId, request.apnsToken, request.environment);
    },
  };
}

function createRevocationOps({ deps, retirement }: Parts): Pick<AuthService, "revoke" | "onRevoked" | "onRetired"> {
  const { registry } = deps;
  return {
    async revoke(request, caller): Promise<RevokeResult> {
      const { revoked, chained } = registry.revoke(request.device, caller.deviceId);
      const ids = (entries: DeviceEntry[]): string[] => entries.map((entry) => entry.id);
      deps.audit.record({ event: "devices_revoked", deviceId: caller.deviceId, method: "POST", route: REVOKE_ROUTE, sessionId: null, result: REVOKE_OK, ip: caller.ip, revokedIds: ids(revoked), chainedIds: ids(chained) });
      if (chained.length > 0) deps.log.info("pairing_chain_revoked", { count: chained.length, deviceIds: ids(chained).join(",") });
      await retirement.retireWithWipe(revoked);
      return { revoked: revoked.length, chained: chained.length };
    },
    onRevoked: retirement.onRevoked,
    onRetired: retirement.onRetired,
  };
}

export function createAuthService(deps: AuthDeps): AuthService {
  const master = createMasterToken(deps.config.token);
  const now = deps.now;
  const identity = createNodeIdentity({ run: deps.run, commands: deps.tailscaleCommands, now, cacheMs: deps.whoisCacheMs, log: (line) => { deps.log.info(line); } });
  const tailnet = createTailnetGate({ identity, policy: deps.config.pairing, log: deps.log });
  const nodes = createCallerNodes(identity, { address: deps.config.hubAddress, pin: createHubPin(deps.config.stateDir, now), log: deps.log });
  const parts = { deps, retirement: createRetirement(deps), master, nodes };
  const pairing = createPairOps({ deps, tailnet, master, issueLogin: issueLoginFor(deps) });
  const rotateToken = (callerId: string): void => {
    pairing.rotateToken(callerId);
    parts.retirement.closeSockets([{ id: MASTER_DEVICE_ID }]);
  };
  return { ...createSessionOps(parts), ...createRevocationOps(parts), ...pairing, rotateToken, nodeCheckMs: deps.whoisCacheMs ?? WHOIS_CACHE_MS };
}
