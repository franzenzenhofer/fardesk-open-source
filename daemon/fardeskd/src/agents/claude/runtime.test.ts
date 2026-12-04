// The Claude runtime on its own: a real runtime over a real home, with a runner that starts nothing.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stubHost } from "../../../test/support/agentHost.js";
import { createClaudeHome } from "../../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../../test/support/claudeHome.js";
import { setupBroker } from "../../../test/support/brokerSetup.js";
import { testConfig } from "../../../test/support/daemon.js";
import { freePort } from "../../../test/support/env.js";
import { NOT_AN_ERROR } from "../../../test/support/fakeAgents.js";
import type { ProgramFinder } from "../program.js";
import type { AgentHost, AgentRuntime } from "../types.js";
import { AUTOMATION_ROOTS_ENV } from "./sessions/automation.js";
import { HOOK_SOCKET_FILE } from "./hooks/socket.js";
import type { OwnedRunner } from "./owned/types.js";
import { createClaudeRuntime, fallbackRequest, TEMP_FOLDER_REFUSAL } from "./runtime.js";
import type { SessionRecord } from "../../sessions/store.js";

type Rig = { runtime: AgentRuntime; calls: string[]; lines: string[]; config: AgentHost["config"] };

/** The id the recording runner starts every chat under. */
const STARTED = "start-id";
const homes: ClaudeHome[] = [];
const open: AgentRuntime[] = [];

afterEach(async () => {
  for (const runtime of open.splice(0)) await runtime.close();
  for (const home of homes.splice(0)) home.dispose();
});

/** A runner that records what it is asked and starts nothing. */
function recordingRunner(calls: string[], restore: () => Promise<void>): OwnedRunner {
  const note = (name: string) => (): Promise<string> => { calls.push(name); return Promise.resolve(`${name}-id`); };
  const noteDone = (name: string) => (): Promise<void> => { calls.push(name); return Promise.resolve(); };
  return {
    start: note("start"), resume: note("resume"), takeover: note("takeover"), fork: note("fork"),
    send: (): void => { calls.push("send"); },
    interrupt: noteDone("interrupt"),
    clear: note("clear"),
    compact: noteDone("compact"),
    setModel: noteDone("setModel"),
    stop: noteDone("stop"),
    isOwned: (id): boolean => id === "mine" || id === STARTED,
    follow: (id): string => id,
    isBusy: (): boolean => false,
    restore,
    close: noteDone("close"),
  };
}

async function rig(options: Partial<AgentHost["options"]> = {}, claudeHomes: boolean = true, restore: () => Promise<void> = () => Promise.resolve()): Promise<Rig> {
  const home = createClaudeHome();
  homes.push(home);
  const config = testConfig(home, await freePort(), claudeHomes ? {} : { claudeHomes: [] });
  const calls: string[] = [];
  const lines: string[] = [];
  // The started chat is listed at once, like Claude Code registering it (the start answers only then).
  const sessions: AgentHost["sessions"] = { find: (id) => (id === STARTED ? ({ summary: { id } } as unknown as SessionRecord) : undefined), get: (): never => { throw new Error("no session"); }, list: (): [] => [], recompute: (): void => undefined, refresh: (): void => { calls.push("refresh"); }, poll: (): void => undefined };
  const runner = recordingRunner(calls, restore);
  const host = stubHost({ config, lines, requests: setupBroker(1000).broker, sessions, options: { createOwned: (): OwnedRunner => runner, terminal: { available: () => false }, ...options } });
  const runtime = await createClaudeRuntime(host);
  open.push(runtime);
  return { runtime, calls, lines, config };
}

describe("the Claude runtime", () => {
  it("listens for the hooks of its homes on the state folder's socket and reports its machine facts", async () => {
    const { runtime, config } = await rig();
    expect(existsSync(join(config.stateDir, HOOK_SOCKET_FILE))).toBe(true);
    const info = runtime.machine?.();
    expect(info).toMatchObject({ version: null, homes: [expect.any(String)], features: [], ghosttyAutomation: expect.stringMatching(/^(ok|denied|unknown)$/) as string });
    expect(info?.health?.homesWithoutHooks).toHaveLength(1);
    expect(runtime.repair?.()).toEqual([]);
    expect((await runtime.probeTerminal?.()) ?? "none").toMatch(/^(ok|denied|unknown)$/);
  });

  it("says Claude Code is missing, in plain words, while its program is not found, and asks again at every report", async () => {
    const state = { installed: false };
    const asked: string[] = [];
    const programs: ProgramFinder = {
      find: () => Promise.reject(new Error("not found")),
      missing: (spec) => { asked.push(`${spec.configKey}=${spec.configured}`); return state.installed ? null : `${spec.displayName} was not found on this computer`; },
    };
    const { runtime } = await rig({ programs });
    expect(runtime.machine?.().missing).toBe("Claude Code was not found on this computer");
    state.installed = true;
    expect(runtime.machine?.()).not.toHaveProperty("missing");
    expect(asked).toEqual(["claudeBinary=claude", "claudeBinary=claude"]);
  });

  it("offers the open-terminal feature where the machine can open a terminal", async () => {
    const { runtime } = await rig({ terminal: { available: () => true } });
    expect(runtime.machine?.().features).toEqual(["open-terminal"]);
  });

  it("hands the coordinator the runner's start, send, isOwned and stop", async () => {
    const { runtime, calls } = await rig();
    const host = runtime.host;
    await expect(host?.start({ cwd: "/work", prompt: "go", worktree: false, model: null })).resolves.toBe("start-id");
    host?.send("mine", "hello");
    expect(host?.isOwned("mine")).toBe(true);
    expect(host?.isOwned("theirs")).toBe(false);
    await host?.stop("mine");
    expect(calls).toEqual(["start", "send", "stop"]);
  });

  it("asks with the test's own model call, else through the first home's login, else not at all", async () => {
    const own = async (): Promise<string> => Promise.resolve("named");
    expect((await rig({ modelAsk: own })).runtime.host?.ask).toBe(own);
    expect(typeof (await rig()).runtime.host?.ask).toBe("function");
    expect((await rig({}, false)).runtime.host?.ask).toBeNull();
  });

  it("maps its actions to the runner, and refreshes the sessions after the ones that change which chat is which", async () => {
    const { runtime, calls } = await rig();
    const { actions } = runtime;
    await expect(actions.resume?.("s1")).resolves.toBe("resume-id");
    await expect(actions.takeover?.("s1")).resolves.toBe("takeover-id");
    await expect(actions.fork?.("s1")).resolves.toBe("fork-id");
    await expect(actions.start?.({ cwd: "/work", prompt: "go", worktree: false, model: null })).resolves.toBe("start-id");
    expect(calls.filter((call) => call === "refresh")).toHaveLength(3);
    expect(Object.keys(actions).toSorted()).toEqual(["clear", "compact", "end", "fork", "interrupt", "message", "openInTerminal", "resume", "setModel", "start", "takeover"]);
  });

  it("ends a chat it started that never shows up in the list, so no hidden process stays behind (#224)", async () => {
    const calls: string[] = [];
    const owned = { alive: true };
    const unlisted: OwnedRunner = {
      ...recordingRunner(calls, () => Promise.resolve()),
      start: () => Promise.resolve("never-listed"),
      isOwned: (id) => id === "never-listed" && owned.alive,
      stop: () => { calls.push("stop"); return Promise.resolve(); },
    };
    const listedWait = { waitMs: 100, pollMs: 20 };
    const { runtime, lines } = await rig({ createOwned: () => unlisted, terminal: { available: () => false, listedWait } });
    const request = { cwd: "/work", worktree: false, model: null };
    await expect(runtime.actions.start?.(request)).rejects.toMatchObject({ code: "conflict", message: "Claude did not start on the computer: the new chat never registered" });
    expect(calls).toEqual(["stop"]);
    // a stop that fails is logged, and the start still says why it failed
    unlisted.stop = (): Promise<void> => Promise.reject(new Error("already gone"));
    await expect(runtime.actions.start?.(request)).rejects.toMatchObject({ code: "conflict" });
    expect(lines.some((line) => line.includes("owned_start_not_ended") && line.includes("already gone"))).toBe(true);
    // a chat whose process is gone already is not stopped again
    owned.alive = false;
    calls.length = 0;
    await expect(runtime.actions.start?.(request)).rejects.toMatchObject({ code: "conflict" });
    expect(calls).toEqual([]);
  });

  it("refuses a start in the system temp folder before anything runs, with and without a prompt, with and without a terminal", async () => {
    const saved = process.env[AUTOMATION_ROOTS_ENV];
    process.env[AUTOMATION_ROOTS_ENV] = "/private/tmp";
    try {
      const { runtime, calls } = await rig();
      for (const extra of [{ prompt: "go" }, {}, { prompt: "go", terminal: true }]) {
        await expect(runtime.actions.start?.({ cwd: "/private/tmp/some-chat", worktree: false, model: null, ...extra })).rejects.toMatchObject({ code: "invalid_request", message: TEMP_FOLDER_REFUSAL });
      }
      expect(calls).toEqual([]);
    } finally {
      if (saved === undefined) Reflect.deleteProperty(process.env, AUTOMATION_ROOTS_ENV);
      else process.env[AUTOMATION_ROOTS_ENV] = saved;
    }
  });

  it("brings back what ran before, and says in the log when that fails, whatever was thrown", async () => {
    const calm = await rig();
    await calm.runtime.restore?.();
    expect(calm.calls).toContain("refresh");
    const failing = await rig({}, true, () => Promise.reject(new Error("corrupt state file")));
    await failing.runtime.restore?.();
    expect(failing.lines.some((line) => line.includes("owned_restore_failed") && line.includes("corrupt state file"))).toBe(true);
    const odd = await rig({}, true, () => Promise.reject(NOT_AN_ERROR));
    await odd.runtime.restore?.();
    expect(odd.lines.some((line) => line.includes("owned_restore_failed") && line.includes("plain text"))).toBe(true);
  });

  it("starts its terminal watch once the sessions exist, and closes it, the hook receiver and the runner", async () => {
    const { runtime, calls, config } = await rig();
    runtime.ready?.();
    await runtime.close();
    open.length = 0;
    expect(calls).toContain("close");
    expect(existsSync(join(config.stateDir, HOOK_SOCKET_FILE))).toBe(false);
  });
});

describe("the request of a terminal start that fell back (M12)", () => {
  it("drops the tab's session id and the terminal flag, and keeps everything else", () => {
    const request = { cwd: "/work", prompt: "hi", worktree: true, model: null, terminal: true as const, sessionId: "6f1c2b0e-3b6d-4a39-9d55-0c8f4f0f7a11" };
    expect(fallbackRequest(request)).toEqual({ cwd: "/work", prompt: "hi", worktree: true, model: null, terminal: false });
    expect("sessionId" in fallbackRequest(request)).toBe(false);
  });
});
