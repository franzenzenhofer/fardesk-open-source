import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import type { UninstallScope } from "../../../cli/types.js";
import { installHooks } from "../hooks/installer.js";
import { hookEntriesOf } from "../hooks/state.js";
import { CROSS_SESSION_RECORD_FILE } from "../sessions/crossSessionRecord.js";
import { claudeUninstallItems } from "./uninstall.js";

const NOW = new Date("2026-12-01T10:00:00.000Z");

function scopeWith(settings: (claude: string, outside: string) => void): UninstallScope {
  const home = makeTempDir("fdcu-home-");
  const claude = join(home, ".claude");
  mkdirSync(claude);
  settings(claude, makeTempDir("fdcu-outside-"));
  return { home, config: null, stateDir: join(home, ".local", "state", "fardesk"), now: () => NOW };
}

describe("what uninstall finds in a Claude home", () => {
  it("leaves alone a settings file that is not valid JSON", () => {
    const items = claudeUninstallItems(scopeWith((claude) => { writeFileSync(join(claude, "settings.json"), "{ not json"); }));
    expect(items).toEqual([expect.objectContaining({ verb: "left alone", text: expect.stringContaining("not valid JSON") as string })]);
  });

  it("leaves alone a settings file that is a symlink out of the home folder, hooks and setting alike", () => {
    const scope = scopeWith((claude, outside) => {
      writeFileSync(join(outside, "settings.json"), JSON.stringify({ crossSessionInbound: "accept", hooks: { Stop: [{ hooks: [{ type: "command", command: "curl http://fardesk/hook" }] }] } }));
      symlinkSync(join(outside, "settings.json"), join(claude, "settings.json"));
    });
    mkdirSync(scope.stateDir, { recursive: true });
    writeFileSync(join(scope.stateDir, CROSS_SESSION_RECORD_FILE), JSON.stringify({ homes: [join(scope.home, ".claude")] }));
    const items = claudeUninstallItems(scope);
    expect(items.map((item) => [item.verb, item.run])).toEqual([
      ["left alone", undefined],
      ["left alone", undefined],
    ]);
    expect(items.map((item) => item.text).join("\n")).toMatch(/hooks in .*the file is outside the home folder[\s\S]*crossSessionInbound .*the file is outside the home folder/);
  });

  it("install then uninstall gives the user's settings file back byte for byte (own hooks, other keys, their order)", async () => {
    const user = {
      model: "opus",
      permissions: { allow: ["Bash(git status)"], deny: [] },
      hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-guard" }] }] },
      statusLine: { type: "command", command: "my-status" },
    };
    const original = `${JSON.stringify(user, null, 2)}\n`;
    const scope = scopeWith((claude) => { writeFileSync(join(claude, "settings.json"), original); });
    const path = join(scope.home, ".claude", "settings.json");
    installHooks(path, hookEntriesOf({ stateDir: scope.stateDir, permissionTimeoutSeconds: 900 }), NOW);
    expect(readFileSync(path, "utf8")).not.toBe(original);
    const [item] = claudeUninstallItems(scope);
    expect(item?.verb).toBe("edit");
    await item?.run?.();
    expect(readFileSync(path, "utf8")).toBe(original);
    expect(claudeUninstallItems(scope)).toEqual([{ verb: "gone", text: expect.stringContaining("Fardesk hooks: none in") as string }]);
  });

  it("finds nothing to do in settings without Fardesk hooks or the setting", () => {
    const items = claudeUninstallItems(scopeWith((claude) => { writeFileSync(join(claude, "settings.json"), JSON.stringify({ theme: "dark" })); }));
    expect(items).toEqual([{ verb: "gone", text: expect.stringContaining("Fardesk hooks: none in") as string }]);
  });
});
