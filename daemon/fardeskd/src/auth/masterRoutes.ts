// The routes only the master token may call (a device gets 401 on them). The hub keeps a device caller from reaching them
// on a member, where the hub's own master token would otherwise let the request through (SEC-07). One list, checked in the hub.
import { FardeskError } from "../core/errors.js";
import { MASTER_DEVICE_ID } from "./deviceRegistry.js";

/** The one list: the hub reads it to keep a device from these routes on a member, and every handler that demands the master token names its route from here. */
export const MASTER_ROUTE = { homesReload: "/v1/homes/reload", pushForget: "/v1/push/forget", rotateToken: "/v1/auth/rotate-token", forceUpdate: "/v1/machine/update/force", notify: "/v1/notify", nodeKey: "/v1/auth/node-key", standIn: "/v1/stand-in", standInChat: "/v1/stand-in/chat" } as const;
export type MasterRoute = (typeof MASTER_ROUTE)[keyof typeof MASTER_ROUTE];
export const MASTER_ONLY_ROUTES: readonly string[] = Object.values(MASTER_ROUTE);

/** The handler side of a master-only route: 401 unless the caller is the master token. A route that is not on the list is a programming error, so it fails loud. */
export function requireMasterCaller(route: MasterRoute, callerId: string, what: string): void {
  if (!MASTER_ONLY_ROUTES.includes(route)) throw new Error(`${route} demands the master token but is not in MASTER_ONLY_ROUTES`);
  if (callerId !== MASTER_DEVICE_ID) throw new FardeskError("unauthorized", `only the master token can ${what}`);
}

/** The path as the member will see it: percent-decoded until stable, empty and `.` segments dropped, `..` resolved, no query. */
export function canonicalPath(path: string): string {
  let decoded = path;
  for (let round = 0; round < 3; round += 1) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new FardeskError("invalid_request", "the path is not valid URL encoding");
    }
    if (next === decoded) break;
    decoded = next;
  }
  const kept: string[] = [];
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") kept.pop();
    else kept.push(segment.toLowerCase());
  }
  return `/${kept.join("/")}`;
}

export const isMasterOnlyRoute = (path: string): boolean => MASTER_ONLY_ROUTES.includes(canonicalPath(path));
