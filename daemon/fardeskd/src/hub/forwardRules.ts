// What the hub refuses to forward to a member (SEC-07, F05, F06). It judges the path the member will see: decoded, dot
// segments resolved, case folded. The hub's own master token opens every member route, so the rules live here.
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { canonicalPath, isMasterOnlyRoute } from "../auth/masterRoutes.js";
import { FardeskError } from "../core/errors.js";

// Peer auth operations that an ordinary device may forward (pairing is never forwarded: F06).
const DEVICE_PEER_AUTH = new Set(["/v1/auth/devices", "/v1/auth/revoke"]);

/** Throws when this caller may not have `path` forwarded to a member; `caller` is a device id, `master`, or undefined for an anonymous request. */
export function assertForwardable(caller: string | undefined, path: string): void {
  const canonical = canonicalPath(path);
  if (canonical === "/m" || canonical.startsWith("/m/")) throw new FardeskError("invalid_request", "a path through another machine is not forwarded");
  if (canonical === "/v1/auth/pair") throw new FardeskError("invalid_request", "a pairing code is redeemed on the machine itself, the hub does not forward it");
  if (caller === MASTER_DEVICE_ID) return;
  if (isMasterOnlyRoute(path)) throw new FardeskError("unauthorized", "the hub master token is required for this peer operation");
  if (canonical === "/v1/auth" || canonical.startsWith("/v1/auth/")) {
    if (!DEVICE_PEER_AUTH.has(canonical)) throw new FardeskError("unauthorized", "the hub master token is required for this peer operation");
  }
}
