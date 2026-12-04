// F14: which requests ask Tailscale afresh. The real-daemon tests are in nodeBinding.test.ts; these pin the path rules.
import { describe, expect, it } from "vitest";
import { asksTailscaleAfresh } from "./freshRoutes.js";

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
});
