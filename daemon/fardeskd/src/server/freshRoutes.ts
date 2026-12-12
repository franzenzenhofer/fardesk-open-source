// The actions whose caller is checked against Tailscale afresh instead of a whois answer kept up to a minute (F14): they
// pair a device, revoke one, rotate the master token or install code. A node that changed a moment ago (another device
// at the address, other tags) must not pass them on its old answer. Every other request keeps the cache.
import { MASTER_ROUTE, canonicalPath } from "../auth/masterRoutes.js";
import { MACHINE_UPDATE_PATH } from "../update/lifeline.js";
import { PAIR_CODE_PATH, REVOKE_PATH } from "./context.js";

/** Every entry is a registered POST route: freshRoutes.test.ts checks it against the app, so a renamed route fails there. */
export const FRESH_ROUTES: readonly string[] = [PAIR_CODE_PATH, REVOKE_PATH, MASTER_ROUTE.rotateToken, MACHINE_UPDATE_PATH, MASTER_ROUTE.forceUpdate, "/v1/hub/update-all"];

/** A POST to one of these routes, also through the hub's machine path (`/m/<machine>/...`). A path that cannot be read asks afresh. */
export function asksTailscaleAfresh(method: string, path: string): boolean {
  if (method !== "POST") return false;
  let canonical: string;
  try {
    canonical = canonicalPath(path);
  } catch {
    return true;
  }
  return FRESH_ROUTES.includes(canonical.replace(/^\/m\/[^/]+(?=\/)/, ""));
}
