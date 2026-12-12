// F14: which requests ask Tailscale afresh. The real-daemon tests are in nodeBinding.test.ts; these pin the path rules.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import { createLogger } from "../core/log.js";
import { registerMemberPairRoutes } from "../hub/memberPair.js";
import { registerUpdateAllRoute } from "../hub/updateRoute.js";
import { isMemberPairPath } from "./context.js";
import type { AppEnv } from "./context.js";
import { FRESH_ROUTES, asksTailscaleAfresh } from "./freshRoutes.js";
import { registerRoutes } from "./routes.js";

describe("asksTailscaleAfresh (F14)", () => {
  it("is true for a POST that pairs, revokes, rotates or installs, also through the hub's machine path and however it is written", () => {
    for (const path of ["/v1/auth/pair-code", "/v1/auth/revoke", "/v1/machine/update", "/m/Studio/v1/machine/update", "/v1//machine/./update", "/v1/MACHINE/update/force", "/m/x/v1/hub/update-all", "/v1/%zz"]) {
      expect({ path, fresh: asksTailscaleAfresh("POST", path) }).toEqual({ path, fresh: true });
    }
  });

  it("is false for every other request, and for a GET of the same paths", () => {
    for (const [method, path] of [["GET", "/v1/machine"], ["GET", "/v1/auth/revoke"], ["POST", "/v1/sessions/new"], ["POST", "/m/Studio/v1/sessions/new"], ["POST", "/v1/auth/logout"]] as const) {
      expect({ method, path, fresh: asksTailscaleAfresh(method, path) }).toEqual({ method, path, fresh: false });
    }
  });

  it("names only routes the app registers: a renamed route cannot drop out of the list unnoticed", async () => {
    const daemon = await startTestDaemon();
    try {
      const app = new Hono<AppEnv>();
      const log = createLogger(() => undefined, () => new Date());
      registerRoutes(app, daemon.services, {}, log);
      registerMemberPairRoutes(app, daemon.services, daemon.config, log);
      registerUpdateAllRoute(app, daemon.services, daemon.config);
      const posts = new Set(app.routes.filter((route) => route.method === "POST").map((route) => route.path));
      expect(FRESH_ROUTES.filter((path) => !posts.has(path))).toEqual([]);
      const memberPair = app.routes.filter((route) => route.path.startsWith("/v1/hub/member-pair")).map((route) => route.path);
      expect(memberPair.length).toBeGreaterThan(0);
      expect(memberPair.filter((path) => !isMemberPairPath(path))).toEqual([]);
    } finally {
      await daemon.close();
    }
  });
});
