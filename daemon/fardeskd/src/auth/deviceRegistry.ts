// Device registry: one entry per issued token, only the SHA-256 of the token is stored. Revoked entries stay as tombstones.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apnsEnvironmentSchema } from "../contract/schema.js";
import type { AuthDevice } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { UNKNOWN_ADDRESS } from "../server/peerAddress.js";
import type { NodeBinding } from "./nodeBinding.js";
import { newTokenHex, sha256Hex } from "./tokenCrypto.js";
import { SHA256_HEX_PATTERN } from "../contract/hash.js";

export const REGISTRY_FILE = "auth-devices.json";
export const MASTER_DEVICE_ID = "master";
export const LAST_SEEN_WRITE_INTERVAL_MS = 60_000;
export const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const entrySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  tokenHash: z.string().regex(SHA256_HEX_PATTERN),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime().nullable(),
  lastIp: z.string().min(1).nullable(),
  /** The Tailscale node the device paired from (StableID plus sorted tags, never the user id): its token counts only from there. */
  stableId: z.string().min(1),
  tags: z.array(z.string().min(1)),
  revokedAt: z.iso.datetime().nullable(),
  apnsToken: z.string().min(1).nullable(),
  apnsEnvironment: apnsEnvironmentSchema.nullable(),
  /**
   * Who opened the pairing window this device paired through: `master` (the machine itself) or the id of a paired
   * device (SEC-04). Absent on a device paired before 4.27.0: unknown, it belongs to no pairing chain.
   */
  pairedBy: z.string().min(1).optional(),
});
const fileSchema = z.strictObject({ devices: z.array(entrySchema) });

export type DeviceEntry = z.infer<typeof entrySchema>;
export type ApnsEnvironmentName = z.infer<typeof apnsEnvironmentSchema>;
export type AuthenticateResult = { state: "ok"; device: DeviceEntry } | { state: "revoked" } | { state: "unknown" };
/** What a revoke took: every revoked device, and among them those that went only through the pairing chain. */
export type RevokeOutcome = { revoked: DeviceEntry[]; chained: DeviceEntry[] };

export type DeviceRegistryOptions = {
  path: string;
  now: () => Date;
  lastSeenWriteIntervalMs?: number;
};

export type DeviceRegistry = {
  /** `pairedBy`: who opened the pairing window (`master` or a device id). */
  issue: (name: string, ip: string, node: NodeBinding, pairedBy: string) => { token: string; device: DeviceEntry };
  /** The device a token belongs to, without recording a visit (the node check comes between this and `seen`). */
  find: (token: string) => AuthenticateResult;
  /** Records a visit: last seen now, from this address; an unknown address never replaces a known one. */
  seen: (deviceId: string, ip: string) => void;
  list: (currentId: string | null) => AuthDevice[];
  entries: () => DeviceEntry[];
  /**
   * Revokes the active entries matching an id or an exact case-insensitive name, and with them every active device of
   * their pairing chain (the devices whose window they opened, and theirs), in one write; null revokes all. A revoked
   * entry named by its id still takes its chain. `spared` (the caller's own device) and the devices it paired are never
   * taken by the chain, only when the caller is the target itself. Throws `not_found` when nothing active goes.
   */
  revoke: (target: string | null, spared: string | null) => RevokeOutcome;
  /** Revokes only this active device (its own logout): the devices it paired stay. */
  logout: (deviceId: string) => DeviceEntry[];
  revokeAll: () => DeviceEntry[];
  attachPush: (deviceId: string, apnsToken: string, environment: ApnsEnvironmentName) => void;
  detachPush: (deviceId: string) => DeviceEntry | null;
};

export const hashToken = sha256Hex;

const isActive = (entry: DeviceEntry): boolean => entry.revokedAt === null;

type Store = { all: () => DeviceEntry[]; add: (entry: DeviceEntry) => void; update: (entry: DeviceEntry) => void; persist: () => void };

/**
 * The ids an active device descends from through `pairedBy`: a revoke of one of them must still reach it, so these
 * tombstones stay however old they are. A visited set ends a corrupt file whose `pairedBy` ids form a loop.
 */
function ancestorsOfActive(entries: readonly DeviceEntry[]): Set<string> {
  const parentOf = new Map(entries.map((entry) => [entry.id, entry.pairedBy]));
  const ancestors = new Set<string>();
  for (const entry of entries.filter(isActive)) {
    for (let parent = entry.pairedBy; parent !== undefined && !ancestors.has(parent); parent = parentOf.get(parent)) ancestors.add(parent);
  }
  return ancestors;
}

function openStore({ path, now }: DeviceRegistryOptions): Store {
  const loaded = readJsonState(path, fileSchema, "device registry", { devices: [] }).devices;
  const cutoff = now().getTime() - TOMBSTONE_RETENTION_MS;
  const ancestors = ancestorsOfActive(loaded);
  let devices = loaded.filter((entry) => entry.revokedAt === null || Date.parse(entry.revokedAt) > cutoff || ancestors.has(entry.id));
  const persist = (): void => {
    writeJsonState(path, { devices });
  };
  if (devices.length !== loaded.length) persist();
  return {
    all: () => devices,
    add(entry): void {
      // Written first: a device whose write failed must not be active in memory with a token nobody holds.
      const next = [...devices, entry];
      writeJsonState(path, { devices: next });
      devices = next;
    },
    update(entry): void {
      devices = devices.map((existing) => (existing.id === entry.id ? entry : existing));
    },
    persist,
  };
}

type Issued = { name: string; ip: string; node: NodeBinding; pairedBy: string };

function newDevice({ name, ip, node, pairedBy }: Issued, createdAt: string): { token: string; device: DeviceEntry } {
  const token = newTokenHex();
  const device: DeviceEntry = {
    id: randomUUID(),
    name,
    tokenHash: hashToken(token),
    createdAt,
    lastSeenAt: createdAt,
    lastIp: ip,
    stableId: node.stableId,
    tags: node.tags,
    revokedAt: null,
    apnsToken: null,
    apnsEnvironment: null,
    pairedBy,
  };
  return { token, device };
}

function createCredentials(store: Store, options: DeviceRegistryOptions): Pick<DeviceRegistry, "issue" | "find" | "seen"> {
  const writeIntervalMs = options.lastSeenWriteIntervalMs ?? LAST_SEEN_WRITE_INTERVAL_MS;
  const stamp = (): string => options.now().toISOString();
  const lastWritten = new Map<string, number>();
  return {
    issue(name, ip, node, pairedBy): { token: string; device: DeviceEntry } {
      const { token, device } = newDevice({ name, ip, node, pairedBy }, stamp());
      lastWritten.set(device.id, options.now().getTime());
      store.add(device);
      return { token, device };
    },
    find(token): AuthenticateResult {
      const hash = hashToken(token);
      const entry = store.all().find((candidate) => candidate.tokenHash === hash);
      if (entry === undefined) return { state: "unknown" };
      return isActive(entry) ? { state: "ok", device: entry } : { state: "revoked" };
    },
    seen(deviceId, ip): void {
      const entry = store.all().find((candidate) => candidate.id === deviceId);
      if (entry === undefined) return;
      store.update({ ...entry, lastSeenAt: stamp(), lastIp: ip === UNKNOWN_ADDRESS ? entry.lastIp : ip });
      if (options.now().getTime() - (lastWritten.get(deviceId) ?? 0) >= writeIntervalMs) {
        lastWritten.set(deviceId, options.now().getTime());
        store.persist();
      }
    },
  };
}

/**
 * The one walk of the pairing chain: the ids of every entry whose window one of `roots` opened, and theirs, through
 * revoked entries too (a tombstone in the middle does not cut the chain). Breadth first with a visited set, so a corrupt
 * file whose `pairedBy` ids form a loop still ends; `master` is never a parent here, it is the machine, not a device.
 * `spared` (unless it is a root) is not entered: it and the devices it paired stay out of the walk.
 */
export function pairingChain(entries: readonly DeviceEntry[], roots: readonly string[], spared: string | null): string[] {
  const visited = new Set(spared === null ? roots : [...roots, spared]);
  const queue = [...roots];
  const found: string[] = [];
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    if (parent === MASTER_DEVICE_ID) continue;
    for (const entry of entries) {
      if (entry.pairedBy !== parent || visited.has(entry.id)) continue;
      visited.add(entry.id);
      found.push(entry.id);
      queue.push(entry.id);
    }
  }
  return found;
}

const notFound = (target: string): FardeskError => new FardeskError("not_found", `no active device with id or name "${target}"`);

function createRevocation(store: Store, now: () => Date): Pick<DeviceRegistry, "revoke" | "logout" | "revokeAll"> {
  const revokeMatching = (matches: (entry: DeviceEntry) => boolean): DeviceEntry[] => {
    const revoked = store.all().filter((entry) => isActive(entry) && matches(entry)).map((entry) => ({ ...entry, revokedAt: now().toISOString() }));
    for (const entry of revoked) store.update(entry);
    if (revoked.length > 0) store.persist();
    return revoked;
  };
  const revokeAll = (): DeviceEntry[] => revokeMatching(() => true);
  return {
    revokeAll,
    revoke(target, spared): RevokeOutcome {
      if (target === null) return { revoked: revokeAll(), chained: [] };
      const wanted = target.toLowerCase();
      // A name names active devices only; an id also names a tombstone, so a device that signed itself out still takes its chain.
      const roots = store.all().filter((entry) => entry.id === target || (isActive(entry) && entry.name.toLowerCase() === wanted)).map((entry) => entry.id);
      const named = new Set(roots);
      const chain = new Set(pairingChain(store.all(), roots, spared).filter((id) => !named.has(id)));
      const revoked = revokeMatching((entry) => named.has(entry.id) || chain.has(entry.id));
      if (revoked.length === 0) throw notFound(target);
      return { revoked, chained: revoked.filter((entry) => chain.has(entry.id)) };
    },
    logout(deviceId): DeviceEntry[] {
      const revoked = revokeMatching((entry) => entry.id === deviceId);
      if (revoked.length === 0) throw notFound(deviceId);
      return revoked;
    },
  };
}

function createPushRegistration(store: Store): Pick<DeviceRegistry, "attachPush" | "detachPush"> {
  const find = (deviceId: string): DeviceEntry | undefined => store.all().find((candidate) => candidate.id === deviceId);
  return {
    attachPush(deviceId, apnsToken, environment): void {
      const entry = find(deviceId);
      if (entry === undefined) return;
      store.update({ ...entry, apnsToken, apnsEnvironment: environment });
      store.persist();
    },
    detachPush(deviceId): DeviceEntry | null {
      const entry = find(deviceId);
      if (entry === undefined || entry.apnsToken === null) return null;
      store.update({ ...entry, apnsToken: null, apnsEnvironment: null });
      store.persist();
      return entry;
    },
  };
}

const toAuthDevice = (entry: DeviceEntry, currentId: string | null): AuthDevice => ({
  id: entry.id,
  name: entry.name,
  createdAt: entry.createdAt,
  lastSeenAt: entry.lastSeenAt,
  lastIp: entry.lastIp,
  revoked: !isActive(entry),
  current: entry.id === currentId,
  ...(entry.pairedBy === undefined ? {} : { pairedBy: entry.pairedBy }),
});

export function createDeviceRegistry(options: DeviceRegistryOptions): DeviceRegistry {
  const store = openStore(options);
  return {
    ...createCredentials(store, options),
    ...createRevocation(store, options.now),
    ...createPushRegistration(store),
    list: (currentId) => store.all().map((entry) => toAuthDevice(entry, currentId)),
    entries: () => store.all(),
  };
}
