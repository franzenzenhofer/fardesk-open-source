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
import { createNodeKeys } from "./nodeKeys.js";
import type { NodeKeys } from "./nodeKeys.js";
import type { CallerNodes } from "./nodeBinding.js";
import { createNodeIdentity, WHOIS_CACHE_MS } from "./nodeIdentity.js";
import { createTailnetGate } from "./tailnetCaller.js";
import { HTTP_OK } from "./httpStatus.js";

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

export type AuthService = NodeKeys & {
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

type Retirement = {
  closeSockets: (entries: { id: string }[]) => void;
  /** Closes the sockets and removes the push registrations of devices that were just signed out (no wipe push). */
  retire: (entries: DeviceEntry[]) => void;
  retireWithWipe: (entries: DeviceEntry[]) => Promise<void>;
  onRevoked: AuthService["onRevoked"];
  onRetired: AuthService["onRetired"];
};

/**
 * The cleanup steps after a revoke or logout. The device is already revoked when they run, so one failing step must not
 * leave the others undone: every step runs, each failure is logged, and `finish` reports them as one error at the end.
 */
type CleanupSteps = { run: (step: string, deviceId: string | null, action: () => void) => void; finish: () => void };

function cleanupSteps(log: Logger): CleanupSteps {
  let failed = 0;
  return {
    run(step, deviceId, action): void {
      try {
        action();
      } catch (error) {
        failed += 1;
        log.error("retire_step_failed", { step, deviceId, error: String(error) });
      }
    },
    finish(): void {
      if (failed > 0) throw new FardeskError("internal", `the device was signed out, but ${failed} cleanup step(s) failed: see the daemon log`);
    },
  };
}

async function wipePush({ apns, log, config }: AuthDeps, entry: DeviceEntry): Promise<void> {
  if (apns === null || entry.apnsToken === null || entry.apnsEnvironment === null) return;
  try {
    await apns.sendBackground(entry.apnsToken, entry.apnsEnvironment, { command: WIPE_COMMAND, machine: config.name });
  } catch (error) {
    log.warn("wipe_push_failed", { deviceId: entry.id, error: String(error) });
  }
}

type Listeners<T> = { add: (listener: (value: T) => void) => () => void; emit: (value: T) => void };

function createListeners<T>(): Listeners<T> {
  const listeners = new Set<(value: T) => void>();
  return {
    add(listener): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    /** Every listener hears it, also after one threw; the failures come back as one error at the end. */
    emit(value): void {
      const errors: unknown[] = [];
      for (const listener of listeners) {
        try {
          listener(value);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, `${errors.length} listener(s) failed: ${errors.map(String).join("; ")}`);
    },
  };
}

type Unregister = (entries: DeviceEntry[], steps: CleanupSteps) => void;

function unregisterPushOf({ pushDevices, relay, log }: AuthDeps, retiredListeners: Listeners<RetiredDevice[]>): Unregister {
  return (entries, steps) => {
    for (const { id, apnsToken } of entries) {
      if (apnsToken !== null) steps.run("push_token", id, () => { pushDevices.remove(apnsToken); });
      steps.run("push_registrations", id, () => { pushDevices.removeFor([id]); });
      // The relay answers later; its failure is logged here, the revoke itself is done.
      void relay.forgetDevice(id).catch((error: unknown) => { log.error("retire_step_failed", { step: "relay", deviceId: id, error: String(error) }); });
    }
    steps.run("retired_listeners", null, () => { retiredListeners.emit(entries.map((entry): RetiredDevice => ({ id: entry.id, apnsToken: entry.apnsToken }))); });
  };
}

function createRetirement(deps: AuthDeps): Retirement {
  const revoked = createListeners<string[]>();
  const retiredListeners = createListeners<RetiredDevice[]>();
  const unregisterPush = unregisterPushOf(deps, retiredListeners);
  const closeSockets = (entries: { id: string }[]): void => {
    revoked.emit(entries.map((entry) => entry.id));
  };
  return {
    closeSockets,
    retire(entries): void {
      const steps = cleanupSteps(deps.log);
      steps.run("close_sockets", null, () => { closeSockets(entries); });
      unregisterPush(entries, steps);
      steps.finish();
    },
    onRetired: retiredListeners.add,
    async retireWithWipe(entries): Promise<void> {
      const steps = cleanupSteps(deps.log);
      steps.run("close_sockets", null, () => { closeSockets(entries); });
      await Promise.all(entries.map(async (entry) => wipePush(deps, entry)));
      unregisterPush(entries, steps);
      deps.log.info("devices_revoked", { count: entries.length });
      steps.finish();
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
      // Both checks are made again after the Tailscale lookup: a rotation or revoke that finished while it ran counts.
      if (master.matches(token)) {
        await nodes.requireMasterSource(ip, fresh);
        return master.matches(token) ? { state: "ok", deviceId: MASTER_DEVICE_ID } : { state: "unknown" };
      }
      const known = registry.find(token);
      if (known.state !== "ok") return known;
      const node = await nodes.nodeOf(ip, fresh);
      const result = registry.find(token);
      if (result.state !== "ok") return result;
      if (!sameNode(node, result.device)) throw new FardeskError("device_moved", DEVICE_MOVED_MESSAGE);
      registry.seen(result.device.id, ip);
      return { state: "ok", deviceId: result.device.id };
    },
    logout(deviceId): void {
      if (deviceId === MASTER_DEVICE_ID) throw new FardeskError("invalid_request", "the pairing token cannot log out");
      retirement.retire(registry.logout(deviceId));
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
      deps.audit.record({ event: "devices_revoked", deviceId: caller.deviceId, method: "POST", route: REVOKE_ROUTE, sessionId: null, result: HTTP_OK, ip: caller.ip, revokedIds: ids(revoked), chainedIds: ids(chained) });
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
  const nodes = createCallerNodes(identity, { address: deps.config.hubAddress, pin: createHubPin(deps.config.stateDir, now, deps.log), log: deps.log });
  const parts = { deps, retirement: createRetirement(deps), master, nodes };
  const pairing = createPairOps({ deps, tailnet, master, issueLogin: issueLoginFor(deps) });
  const rotateToken = (callerId: string): void => {
    pairing.rotateToken(callerId);
    parts.retirement.closeSockets([{ id: MASTER_DEVICE_ID }]);
  };
  const keys = createNodeKeys({ registry: deps.registry, nodes, ...parts.retirement, log: deps.log });
  return { ...createSessionOps(parts), ...createRevocationOps(parts), ...keys, ...pairing, rotateToken, nodeCheckMs: deps.whoisCacheMs ?? WHOIS_CACHE_MS };
}
