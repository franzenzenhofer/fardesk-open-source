// "Update all": find the newest version in the fleet that a machine can prove with a package that passes this machine's
// check, take that package and hand it to every older machine. A holder that cannot is skipped and named in its row.
// The machine that runs this (the hub) is updated last, because its own restart ends the request.
import type { UpdateAllMachine, UpdateAllResult } from "../contract/schema.js";
import type { Machine as FleetMember } from "../coordinator/local.js";
import { FardeskError } from "../core/errors.js";
import { compareVersions, isOlder } from "../core/semver.js";
import { sha256Hex } from "../auth/tokenCrypto.js";
import type { MachineEndpoint } from "../coordinator/types.js";
import type { ReleaseSignature } from "./signature.js";

type Seen = { name: string; endpoint: FleetMember["endpoint"]; version: string | null; problem: string | null };
type Package = { bytes: Uint8Array; sha256: string; signature: string | null };
/** This machine's signature check (Services.verifyUpdatePackage): the signed statement, null when it trusts no key, 403 when the check fails. */
export type PackageCheck = (bytes: Uint8Array, signature: string | null) => ReleaseSignature | null;

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : "request failed");

/** Throws `invalid_request` when `version` is no release number: a machine that tells one cannot be ranked. */
function assertVersion(version: string): void {
  // The comparison is where the version rules live; comparing the version with itself only parses it.
  compareVersions(version, version);
}

async function inspect(member: FleetMember): Promise<Seen> {
  const base = { name: member.name, endpoint: member.endpoint };
  if (member.endpoint === null) return { ...base, version: null, problem: `${member.name} is not linked to this hub (no token in coordinator.peerTokens)` };
  try {
    const { version } = await member.endpoint.machine();
    assertVersion(version);
    return { ...base, version, problem: null };
  } catch (error) {
    return { ...base, version: null, problem: `${member.name} could not be read: ${reasonOf(error)}` };
  }
}

type Readable = Seen & { version: string; endpoint: MachineEndpoint };

const isReadable = (entry: Seen): entry is Readable => entry.version !== null && entry.endpoint !== null;

/** Every machine that told its version, newest first (the given order among equals): the holders to take a package from. */
function ranked(seen: Seen[]): Readable[] {
  const readable = seen.filter(isReadable);
  if (readable.length === 0) throw new FardeskError("unsupported", "no machine could be read, so there is nothing to update from");
  return [...readable].sort((a, b) => compareVersions(b.version, a.version));
}

/** The package of one holder with its signature (null: none, or the holder is older than `signed-update`), checked by this machine. */
async function packageOf(endpoint: MachineEndpoint, version: string, check: PackageCheck): Promise<Package> {
  const bytes = await endpoint.updatePackage();
  const signature = await endpoint.updateSignature();
  // While this machine trusts a key, a package that fails the check reaches no machine, also no older one that checks nothing itself.
  const signed = check(bytes, signature);
  // Stops a holder that reports the newest version but hands over a package signed for another one.
  if (signed !== null && signed.version !== version) throw new FardeskError("forbidden", `it reports version ${version}, but its package is signed for version ${signed.version}`);
  return { bytes, sha256: sha256Hex(bytes), signature };
}

type Source = { holder: Readable; pack: Package | null; skipped: Map<string, string> };

/**
 * The newest holder whose package verifies (L-5). A holder that reports a version it cannot prove (no package, no
 * signature, a package signed for another version) is skipped, and the next one is asked, also one of an older version.
 * A holder that no other machine is older than needs no package. The run fails only when every holder that was needed
 * failed; a machine that tells a version it cannot prove then blocks nothing but its own row.
 */
async function findSource(holders: Readable[], check: PackageCheck): Promise<Source> {
  const skipped = new Map<string, string>();
  for (const holder of holders) {
    if (skipped.has(holder.name)) continue;
    const behind = holders.some((other) => !skipped.has(other.name) && isOlder(other.version, holder.version));
    if (!behind) {
      if (skipped.size === 0) return { holder, pack: null, skipped };
      continue;
    }
    try {
      return { holder, pack: await packageOf(holder.endpoint, holder.version, check), skipped };
    } catch (error) {
      skipped.set(holder.name, reasonOf(error));
    }
  }
  const reasons = [...skipped].map(([name, reason]) => `${name}: ${reason}`);
  throw new FardeskError("not_found", `no machine can give a release package that verifies, so no machine was updated (${reasons.join("; ")})`);
}

function skippedRow(entry: Seen, version: string, reason: string): UpdateAllMachine {
  const base = { name: entry.name, from: entry.version };
  if (entry.version === version) return { ...base, result: "current", message: `already on ${version}; its package was skipped as the source of the update: ${reason}` };
  return { ...base, result: "failed", message: `${entry.name} was skipped as the source of the update: ${reason}` };
}

async function push(target: Readable, version: string, pack: Package): Promise<UpdateAllMachine> {
  const base = { name: target.name, from: target.version };
  try {
    await target.endpoint.startUpdate(pack.bytes, pack.sha256, pack.signature);
    return { ...base, result: "started", message: `installing ${version}, restarts when done` };
  } catch (error) {
    return { ...base, result: "failed", message: `${target.name} refused the update: ${reasonOf(error)}` };
  }
}

/** The row of a machine that gets no update, or the machine itself when it is older than `version` and can take one. */
function settled(entry: Seen, version: string): UpdateAllMachine | Readable {
  if (entry.problem !== null) return { name: entry.name, from: null, result: "failed", message: entry.problem };
  // inspect() sets a problem for every machine it could not read, so a machine without one has a version and an endpoint.
  if (!isReadable(entry)) throw new FardeskError("internal", `${entry.name} has no problem, but no version or no link either`);
  if (!isOlder(entry.version, version)) return { name: entry.name, from: entry.version, result: "current", message: `already on ${entry.version}` };
  return entry;
}

/**
 * The machines come with this machine first; `localName` is the one that restarts itself, so it goes last. `check` is
 * this machine's signature check: the package is checked here once, and again by every receiver that trusts a key.
 */
export async function updateAll(fleet: FleetMember[], localName: string, check: PackageCheck): Promise<UpdateAllResult> {
  const seen = await Promise.all(fleet.map(inspect));
  const { holder, pack, skipped } = await findSource(ranked(seen), check);
  const version = holder.version;
  const results = new Map<string, UpdateAllMachine>();
  const outdated: Readable[] = [];
  for (const entry of seen) {
    const reason = skipped.get(entry.name);
    const done = reason === undefined ? settled(entry, version) : skippedRow(entry, version, reason);
    if ("result" in done) results.set(entry.name, done);
    else outdated.push(done);
  }
  if (pack !== null) {
    const peers = outdated.filter((entry) => entry.name !== localName);
    for (const result of await Promise.all(peers.map(async (entry) => push(entry, version, pack)))) results.set(result.name, result);
    for (const entry of outdated.filter((candidate) => candidate.name === localName)) results.set(entry.name, await push(entry, version, pack));
  }
  return { source: holder.name, version, machines: fleet.flatMap((member) => results.get(member.name) ?? []) };
}
