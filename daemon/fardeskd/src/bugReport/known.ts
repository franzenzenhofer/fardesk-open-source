// What the scrubber of a bug report knows of this computer (feature "bug-reports", #219), gathered when a report is made:
// the computer's names and addresses, the user and the home, the paired devices, the peers, the Claude homes and the
// folders of the chats. Nothing of it is written anywhere; it only decides what a report may not hold.
import { homedir, hostname, networkInterfaces, userInfo } from "node:os";
import { isIP } from "node:net";
import type { KnownValues } from "./scrub.js";

export type HostFacts = { hostName: string; userName: string; home: string; addresses: string[] };

export type KnownSources = {
  /** The configured name and the display name of this computer. */
  name: string;
  displayName?: string | undefined;
  peers: readonly { name: string; url: string; displayName?: string | undefined }[];
  hubAddress: string | null;
  claudeHomes: readonly { path: string; name: string }[];
  /** The names of the paired devices. */
  devices: readonly string[];
  /** The folders of the chats; those inside the daemon's own state folder (the Coordinator's) are not a project. */
  folders: readonly string[];
  stateDir: string;
  host: HostFacts;
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** The system's own facts: host name, user, home, and every address that is not the loopback. */
export function hostFacts(): HostFacts {
  const addresses = Object.values(networkInterfaces()).flatMap((entries) => (entries ?? []).filter((entry) => !entry.internal).map((entry) => entry.address.split("%")[0] ?? entry.address));
  return { hostName: hostname(), userName: userInfo().username, home: homedir(), addresses: addresses.filter((address) => !LOOPBACK.has(address)) };
}

const firstLabel = (host: string): string => host.split(".")[0] ?? host;
const unique = (values: readonly (string | undefined)[]): string[] => [...new Set(values.filter((value): value is string => value !== undefined && value.trim() !== ""))];
const isInside = (folder: string, root: string): boolean => folder === root || folder.startsWith(`${root}/`);

/** A peer's host: its address, or a host name whose first label names the computer. */
function peerHost(url: string): { address: string; name: string | null } | null {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/gu, "");
    return isIP(host) === 0 ? { address: host, name: firstLabel(host) } : { address: host, name: null };
  } catch {
    return null;
  }
}

export function knownValuesOf(sources: KnownSources): KnownValues {
  const { host } = sources;
  const hosts = sources.peers.map((peer) => peerHost(peer.url)).filter((found) => found !== null);
  const addresses = unique([...host.addresses, sources.hubAddress ?? undefined, ...hosts.map((found) => found.address), host.hostName]).filter((address) => !LOOPBACK.has(address));
  return {
    computerNames: unique([sources.name, sources.displayName, host.hostName, firstLabel(host.hostName)]),
    addresses,
    userNames: unique([host.userName]),
    homePaths: unique([host.home]),
    deviceNames: unique([...sources.devices]),
    peerNames: unique([...sources.peers.flatMap((peer) => [peer.name, peer.displayName]), ...hosts.map((found) => found.name ?? undefined)]),
    claudeHomes: unique(sources.claudeHomes.flatMap((home) => [home.path, home.name])),
    folders: unique(sources.folders.filter((folder) => !isInside(folder, sources.stateDir))),
  };
}
