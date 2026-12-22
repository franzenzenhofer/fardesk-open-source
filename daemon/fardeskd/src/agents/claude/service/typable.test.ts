import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../../../test/support/claudeHome.js";
import { waitUntil } from "../../../../test/support/env.js";
import { createFakeOsascript } from "../../../../test/support/fakeOsascript.js";
import { quietStoreDeps } from "../../../../test/support/storeDeps.js";
import { createTmuxSandbox, writeWrapper } from "../../../../test/support/terminals.js";
import { runCommand, runCommandWithInput } from "../../../config/bind.js";
import { createLogger } from "../../../core/log.js";
import { createGhostty } from "../foreign/ghostty.js";
import { createSessionStore } from "../../../sessions/store.js";
import type { SessionStore } from "../../../sessions/store.js";
import { createPlacementCache } from "./placements.js";
import { createTypableTrigger, createTypableWatch } from "./typable.js";
import type { TypableWatch } from "./typable.js";

const closers: (() => void)[] = [];

afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
});

type Rig = { watch: TypableWatch; store: SessionStore; home: ClaudeHome; commands: string[]; typable: Set<number>; shellChildren: Map<number, number> };

function rig(tmuxBinary: string = writeWrapper().binary): Rig {
  const home = createClaudeHome();
  const commands: string[] = [];
  const log = createLogger(() => undefined, () => new Date());
  const run = async (command: string, args: string[]): Promise<string> => {
    commands.push(command);
    return runCommand(command, args);
  };
  const shellChildren = new Map<number, number>();
  const store = createSessionStore(quietStoreDeps(home.dir, {
    shellChildren: (pid: number) => shellChildren.get(pid) ?? null,
    log,
    registryPollMs: 50,
    limits: { maxEnded: 100, maxEndedReadsPerRefresh: 100, maxFolders: 10 },
  }));
  const osascript = createFakeOsascript();
  const ghostty = createGhostty({ stateDir: home.dir, osascriptBinary: osascript.binary, run, log, cacheMs: 1_000, timeoutMs: 2_000, now: Date.now, machineName: "Studio" });
  const deps = { tmuxBinary, run, runWithInput: runCommandWithInput, ghostty, log };
  const typable = new Set<number>();
  const watch = createTypableWatch({ deps, store, typable, shellChildren, placements: createPlacementCache(Date.now), starting: { look: async (): Promise<void> => Promise.resolve() }, intervalMs: 60_000, now: Date.now });
  closers.push(() => { watch.close(); store.close(); home.dispose(); });
  return { watch, store, home, commands, typable, shellChildren };
}

describe("typable watch", () => {
  it("reads the process table and nothing else while there is no unowned live session, and forgets stale pids", async () => {
    const { watch, commands, typable } = rig();
    typable.add(424_242);
    await watch.refresh();
    expect(commands).toEqual(["ps"]);
    expect(typable.size).toBe(0);
  });

  it("looks at the process table once a live session exists", async () => {
    const { watch, store, home, commands } = rig();
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    home.addRegistry({ fixture: "busy", sessionId, pid: home.spawnLive() });
    await waitUntil(() => store.list().some((session) => session.id === sessionId));
    await watch.refresh();
    expect(commands).toContain("ps");
  });

  it("counts the child shells of a live session's process from the same table read, and recomputes when it changes", async () => {
    const { watch, store, home, shellChildren } = rig();
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    const pid = home.spawnLive();
    home.addRegistry({ fixture: "busy", sessionId, pid });
    await waitUntil(() => store.list().some((session) => session.id === sessionId));
    expect(shellChildren.has(pid)).toBe(false);
    await watch.refresh();
    expect(shellChildren.get(pid)).toBe(0);
  });

  it("counts a shell child of the session's process (a background Bash or Monitor runs as one)", async () => {
    const { watch, store, home, shellChildren } = rig();
    const shell = spawn("sh", ["-c", "sleep 30; true"], { stdio: "ignore" });
    closers.push(() => { shell.kill("SIGKILL"); });
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    home.addRegistry({ fixture: "busy", sessionId, pid: process.pid });
    await waitUntil(() => store.list().some((session) => session.id === sessionId));
    await watch.refresh();
    expect(shellChildren.get(process.pid)).toBeGreaterThanOrEqual(1);
  });

  it("makes a new live session typable at once on refresh, without waiting for the interval", async () => {
    const sandbox = createTmuxSandbox();
    closers.push(() => { sandbox.dispose(); });
    const { watch, store, home, typable } = rig(sandbox.binary);
    const { panePid } = sandbox.start("sleep 300");
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    home.addRegistry({ fixture: "busy", sessionId, pid: panePid });
    await waitUntil(() => store.list().some((session) => session.id === sessionId));
    expect(typable.has(panePid)).toBe(false);
    await watch.refresh();
    expect(typable.has(panePid)).toBe(true);
  });
});

describe("typable trigger", () => {
  it("refuses a refresh before a watch is attached and delegates after", async () => {
    const trigger = createTypableTrigger();
    await expect(trigger.refresh()).rejects.toThrow(/no typable watch/);
    const { watch, typable } = rig();
    typable.add(424_242);
    trigger.attach(watch);
    await trigger.refresh();
    expect(typable.size).toBe(0);
  });
});
