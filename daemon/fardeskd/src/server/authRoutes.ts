// /v1/auth/*: pair (the only route without a bearer), pair-code, pair-window, rotate-token, logout, devices, revoke.
import { logoutRequestSchema, pairRequestSchema, revokeRequestSchema } from "../contract/schema.js";
import { PairingRefused } from "../auth/tailnetCaller.js";
import type { PairScope } from "../auth/pairOps.js";
import { SHA256_HEX_PATTERN } from "../contract/hash.js";
import { FardeskError } from "../core/errors.js";
import type { Services } from "../service/types.js";
import { MASTER_ROUTE } from "../auth/masterRoutes.js";
import { PAIR_CODE_PATH, PAIR_PATH, REVOKE_PATH, clientIp, localAddress } from "./context.js";
import type { Context } from "hono";
import type { App, AppEnv } from "./context.js";
import { parseBody } from "./validate.js";

const OK = { ok: true } as const;

/** A refused pairing hands the caller's tailnet device name to the audit middleware, then fails as before. */
export const rememberPeer = (c: Context<AppEnv>) => (error: unknown): never => {
  if (error instanceof PairingRefused && error.device !== null) c.set("peer", error.device);
  throw error;
};

/** The `window` query parameter: the id of a pairing window (hex SHA-256 of its code). */
export function windowParam(c: Context<AppEnv>): string {
  const id = c.req.query("window") ?? "";
  if (!SHA256_HEX_PATTERN.test(id)) throw new FardeskError("invalid_request", "window must be the 64 hex characters of the pairing window id");
  return id;
}

/** `scope=this-machine` keeps the window (and the phone) on this machine; absent, a member opens it on its hub (additive, 4.44). */
function scopeParam(c: Context<AppEnv>): PairScope {
  const scope = c.req.query("scope");
  if (scope === undefined || scope === "hub") return "hub";
  if (scope === "this-machine") return scope;
  throw new FardeskError("invalid_request", "scope must be hub or this-machine");
}

/**
 * The pairing redeem is the one route without a bearer, so it is the one a web page on the owner's computer could post
 * to: a page may send a plain-text or form body without asking first, never one marked as JSON. Every released app and
 * CLI sends `application/json`; anything else is refused before the code is looked at, so a page cannot spend a code.
 */
function requireJsonBody(c: Context<AppEnv>): void {
  const mediaType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") throw new FardeskError("invalid_request", "a pairing request must be sent as application/json");
}

export function registerAuthRoutes(app: App, services: Services): void {
  const { auth } = services;
  app.post(PAIR_PATH, async (c) => {
    requireJsonBody(c);
    return c.json(await auth.pair(await parseBody(c, pairRequestSchema), clientIp(c)).catch(rememberPeer(c)));
  });
  app.post(PAIR_CODE_PATH, async (c) => c.json(await auth.openPairWindow(c.get("deviceId"), { ip: clientIp(c), address: localAddress(c) }, scopeParam(c))));
  app.get("/v1/auth/pair-window", async (c) => c.json(await auth.pairWindowStatus(c.get("deviceId"), windowParam(c))));
  app.post("/v1/auth/pair-window/close", async (c) => {
    await auth.closePairWindow(c.get("deviceId"), windowParam(c));
    return c.json(OK);
  });
  app.post(MASTER_ROUTE.rotateToken, (c) => {
    auth.rotateToken(c.get("deviceId"));
    return c.json(OK);
  });
  app.post("/v1/auth/logout", async (c) => {
    auth.logout(c.get("deviceId"), await parseBody(c, logoutRequestSchema));
    return c.json(OK);
  });
  app.get("/v1/auth/devices", (c) => c.json(auth.devices(c.get("deviceId"))));
  app.post(REVOKE_PATH, async (c) => c.json(await auth.revoke(await parseBody(c, revokeRequestSchema), { deviceId: c.get("deviceId"), ip: clientIp(c) })));
}
