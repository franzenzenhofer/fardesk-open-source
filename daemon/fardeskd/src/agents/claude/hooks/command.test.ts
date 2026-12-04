import { describe, expect, it } from "vitest";
import { CONFIG_DEFAULTS } from "../../../config/config.js";
import { buildHookCommand, buildHookEntries, HOOK_MARKER, HOOK_WAIT_HEADER } from "./command.js";

describe("buildHookCommand", () => {
  it("builds the exact curl line", () => {
    expect(buildHookCommand("/tmp/s/hook.sock", 0.25)).toBe(
      "curl -sf -m 0.25 --unix-socket '/tmp/s/hook.sock' -H 'Content-Type: application/json' --data-binary @- http://fardesk/hook 2>/dev/null || true",
    );
  });

  it("quotes single quotes in the socket path", () => {
    expect(buildHookCommand("/tmp/it's/hook.sock", 1)).toContain(String.raw`--unix-socket '/tmp/it'\''s/hook.sock'`);
  });

  it("carries the marker", () => {
    expect(buildHookCommand("/x", 1)).toContain(HOOK_MARKER);
  });
});

describe("buildHookEntries", () => {
  const entries = buildHookEntries({ socketPath: "/tmp/h.sock", permissionTimeoutSeconds: 120 });

  it("registers exactly four events", () => {
    expect(Object.keys(entries).sort()).toEqual(["PermissionRequest", "SessionEnd", "SessionStart", "Stop"]);
  });

  it("makes PermissionRequest synchronous with curl and hook timeouts above the permission timeout", () => {
    expect(entries["PermissionRequest"]).toEqual([
      {
        hooks: [{ type: "command", command: buildHookCommand("/tmp/h.sock", 125, 120), timeout: 130 }],
      },
    ]);
  });

  it("follows the configured permission window: the default of 12 hours gives 43205 s for curl and 43210 s for the hook (#240)", () => {
    expect(CONFIG_DEFAULTS.permissionTimeoutSeconds).toBe(43_200);
    const defaults = buildHookEntries({ socketPath: "/tmp/h.sock", permissionTimeoutSeconds: CONFIG_DEFAULTS.permissionTimeoutSeconds });
    expect(defaults["PermissionRequest"]).toEqual([{ hooks: [{ type: "command", command: buildHookCommand("/tmp/h.sock", 43_205, 43_200), timeout: 43_210 }] }]);
  });

  it("tells the daemon the window it was installed for in a header, only on the PermissionRequest hook", () => {
    expect(buildHookCommand("/tmp/h.sock", 43_205, 43_200)).toContain(`-H '${HOOK_WAIT_HEADER}: 43200' `);
    expect(buildHookCommand("/tmp/h.sock", 2)).not.toContain(HOOK_WAIT_HEADER);
  });

  it("makes the other three async with a 2 s curl limit and no matcher", () => {
    for (const event of ["Stop", "SessionStart", "SessionEnd"]) {
      expect(entries[event]).toEqual([
        { hooks: [{ type: "command", command: buildHookCommand("/tmp/h.sock", 2), async: true }] },
      ]);
    }
    expect(JSON.stringify(entries)).not.toContain("matcher");
  });
});
