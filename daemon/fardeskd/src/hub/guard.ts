// The refusals every hub entry point shares: unknown machine (404) and a machine the hub cannot reach (503).
import { FardeskError, UnreachableError } from "../core/errors.js";
import { NOT_REACHABLE } from "./failure.js";
import type { Hub } from "./hub.js";
import type { PeerMonitor, PeerStatus } from "./monitor.js";

export function decodeMachine(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new FardeskError("invalid_request", `machine name "${raw}" is not valid URL encoding`);
  }
}

export function knownPeer(hub: Hub, name: string): PeerMonitor {
  const peer = hub.peer(name);
  if (peer === undefined) throw new FardeskError("not_found", `no machine "${name}"; known machines: ${hub.machineNames().join(", ")}`);
  return peer;
}

/**
 * "The hub could not reach Studio. This computer did not answer in time. ... Detail: no answer within 10 s." When it last
 * answered is not in these words (the hub does not know the reader's time zone): it goes with the answer as `lastAnswered`.
 */
export function unreachable(name: string, { problem, detail, lastSeen }: Pick<PeerStatus, "problem" | "detail" | "lastSeen">): UnreachableError {
  const why = `${problem ?? NOT_REACHABLE}${detail === null ? "" : ` Detail: ${detail}.`}`;
  const never = lastSeen === null ? " It has not answered since the hub started." : "";
  return new UnreachableError(`The hub could not reach ${name}. ${why}${never}`, lastSeen);
}

/** For reads the app repeats on its own (the stream, GETs): refused from the last probe, at once. */
export function requireOnline(peer: PeerMonitor): void {
  const status = peer.status();
  if (!status.online) throw unreachable(peer.name, status);
}

/**
 * For an owner action: a peer the last probe counted away is asked again first, so an action is never refused from a
 * flag that is a probe cycle old while the computer already answers again.
 */
export async function requireReachable(peer: PeerMonitor): Promise<void> {
  const status = peer.status().online ? peer.status() : await peer.recheck();
  if (!status.online) throw unreachable(peer.name, status);
}
