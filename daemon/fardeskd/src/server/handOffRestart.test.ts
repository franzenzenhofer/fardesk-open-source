// #240: open requests survive a daemon restart. They come back waiting at the computer with everything the card showed,
// and the phone can still answer them by typing into the terminal (here a Ghostty terminal through a stand-in
// osascript). A request whose session no longer waits is dropped. Real daemons on one state folder and one Claude
// home, real hook command, a fake `ghostty -> zsh -> claude` process tree.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { BASH_DIALOG, startGhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import type { GhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import { hookSocket } from "../../test/support/daemon.js";
import { HOOK_SESSION_ID, hookFixtureText } from "../../test/support/hookSession.js";
import { runHook } from "../../test/support/hookRun.js";
import { buildHookCommand } from "../agents/claude/hooks/command.js";
import { REQUESTS_FILE } from "../permissions/requestStore.js";

const TERMINAL_ID = "7C1F0E2A-3333-4000-8000-0000000000EE";

let rig: GhosttyHandOff;

beforeEach(async () => {
  rig = await startGhosttyHandOff(TERMINAL_ID);
  rig.osascript.setScreen(BASH_DIALOG);
});

afterEach(async () => {
  await rig.close();
});

const keptPath = (): string => join(rig.daemon.config.stateDir, REQUESTS_FILE);
const kept = (): unknown[] => (JSON.parse(readFileSync(keptPath(), "utf8")) as { requests: unknown[] }).requests;

describe("a daemon restart", () => {
  it("keeps the card of a waiting permission with what it asks, and the phone can still allow it", async () => {
    const before = await rig.handOff("PermissionRequest-bash.json");
    expect(kept()).toHaveLength(1);
    await rig.restart();
    await waitUntil(() => rig.atComputer()[0]?.typable === true);
    const after = rig.atComputer()[0];
    expect(after).toMatchObject({ requestId: before.requestId, kind: "permission", tool: "Bash", title: "Allow command?", summary: "touch a1.txt", state: "terminal", typable: true });
    expect(rig.daemon.services.sessions().find((session) => session.id === HOOK_SESSION_ID)).toMatchObject({ status: "waiting", waitingFor: "terminal" });
    const answer = rig.daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${before.requestId}`, { decision: "allow" });
    await waitUntil(() => rig.osascript.pressed().length === 1);
    rig.setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(rig.osascript.pressed()[0]).toEqual(["digit1", TERMINAL_ID]);
    await waitUntil(() => rig.atComputer().length === 0 && kept().length === 0);
  });

  it("keeps a question with its options", async () => {
    await rig.handOff("PermissionRequest-askuserquestion.json");
    await rig.restart();
    await waitUntil(() => rig.atComputer().length === 1);
    expect(rig.atComputer()[0]).toMatchObject({ kind: "question", text: "Do you prefer tea or coffee?", options: ["Tea", "Coffee"], state: "terminal" });
  });

  it("drops a request whose session no longer waits after the restart (answered at the computer meanwhile)", async () => {
    await rig.handOff("PermissionRequest-bash.json");
    await rig.daemon.stop();
    expect(kept()).toHaveLength(1);
    rig.setRegistry("busy");
    await rig.restart();
    await waitUntil(() => kept().length === 0);
    expect(rig.atComputer()).toEqual([]);
  });

  it("ends a kept request when its session leaves its wait", async () => {
    await rig.handOff("PermissionRequest-bash.json");
    await rig.restart();
    await waitUntil(() => rig.atComputer().length === 1);
    rig.setRegistry("busy");
    await waitUntil(() => rig.atComputer().length === 0 && kept().length === 0);
  });

  it("keeps a request that still waited for the phone when the daemon stopped (its hook connection ends with it)", async () => {
    await rig.close();
    rig = await startGhosttyHandOff(TERMINAL_ID, 60);
    rig.osascript.setScreen(BASH_DIALOG);
    const hook = runHook(buildHookCommand(hookSocket(rig.daemon), 20), hookFixtureText("PermissionRequest-bash.json"));
    await waitUntil(() => rig.daemon.services.activity(HOOK_SESSION_ID, {}).items.some((item) => item.kind === "permission" && item.state === "pending"));
    await rig.restart();
    expect(await hook).toMatchObject({ code: 0, stdout: "" });
    await waitUntil(() => rig.atComputer()[0]?.typable === true);
    expect(rig.atComputer()[0]).toMatchObject({ kind: "permission", summary: "touch a1.txt", state: "terminal" });
  });

  it("starts with no requests when the kept file is unreadable", async () => {
    await rig.daemon.stop();
    writeFileSync(keptPath(), "{ not json");
    await rig.restart();
    expect(rig.atComputer()).toEqual([]);
    await rig.handOff("PermissionRequest-bash.json");
    expect(kept()).toHaveLength(1);
  });
});
