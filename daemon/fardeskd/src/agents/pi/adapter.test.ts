// The pi adapter as the core sees it: off by default, a read only source, a runtime with actions when rpc is on, and the
// refusals every other adapter gets from the core's gate.
import { afterEach, describe, expect, it } from "vitest";
import { NOT_AN_ERROR, adapterOf, runningWith } from "../../../test/support/fakeAgents.js";
import { startWithMain } from "../../../test/support/startedAgents.js";
import { programsAsNamed, stubHost } from "../../../test/support/agentHost.js";
import { makeTempDir, waitUntil } from "../../../test/support/env.js";
import { createPiHome, piLine } from "../../../test/support/piHome.js";
import { quietStoreDeps } from "../../../test/support/storeDeps.js";
import { runCommand } from "../../config/bind.js";
import { createBus } from "../../core/bus.js";
import type { Config } from "../../config/config.js";
import { agentServices } from "../../service/agentServices.js";
import { createProgramFinder } from "../program.js";
import type { ProgramFinder } from "../program.js";
import { startAgents } from "../runtime.js";
import type { Agents } from "../runtime.js";
import type { AgentHost, AgentRuntime } from "../types.js";
import { piAdapter } from "./adapter.js";
import { PI_READ_ONLY_MESSAGE, piDescriptor } from "./descriptor.js";

const ID = "019e0000-0000-7000-8000-00000000000a";
type HostOverrides = NonNullable<Parameters<typeof stubHost>[0]>;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function hostFor(pi: Record<string, unknown> | undefined, overrides: HostOverrides = {}): AgentHost {
  const config = { agents: pi === undefined ? {} : { pi } } as unknown as Config;
  // the command runs as configured (a test's own `run` answers the bare name "pi"); the lookup itself has tests of its own
  return stubHost({ config, sessions: { refresh: (): void => undefined } as unknown as AgentHost["sessions"], run: runCommand, programs: programsAsNamed, ...overrides });
}

async function runtimeFor(pi: Record<string, unknown>, overrides: HostOverrides = {}): Promise<AgentRuntime> {
  const runtime = await piAdapter.create(hostFor(pi, overrides));
  if (runtime === null) throw new Error("pi must be on");
  closers.push(() => runtime.close());
  return runtime;
}

describe("the pi adapter", () => {
  it("is off unless agents.pi.enabled is set, and refuses a config it does not understand", async () => {
    expect(await piAdapter.create(hostFor(undefined))).toBeNull();
    expect(await piAdapter.create(hostFor({ enabled: false, rpc: true }))).toBeNull();
    await expect(piAdapter.create(hostFor({ enabled: true, rpc: "yes" }))).rejects.toThrow();
    expect(piAdapter.createSource(stubHost().source, { changed: () => undefined })).toBeNull();
    expect(piAdapter.configSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(piDescriptor).toMatchObject({ id: "pi", displayName: "Pi", resumeCommand: "pi --session {id}", readOnlyMessage: PI_READ_ONLY_MESSAGE });
  });

  it("lists the chats of its homes read only, and says where they are and which pi version it found", async () => {
    const home = createPiHome();
    home.addSession({ id: ID, lines: [piLine.header(ID, "/work/x"), piLine.user("a", null, "hi"), piLine.assistant("b", "a", "ok")], ageMs: 3_600_000 });
    const runtime = await runtimeFor({ enabled: true, rpc: false, homes: [home.dir], binary: home.fakePi() });
    runtime.source.refresh(true);
    expect(runtime.source.list().map((facts) => facts.id)).toEqual([ID]);
    expect(runtime.actions).toEqual({});
    await waitUntil(() => runtime.machine?.().version === "9.9.9");
    expect(runtime.machine?.().homes).toEqual([home.dir.split("/").pop()]);
  });

  it("lets the one switch `enabled` also turn on starting and writing, but only where the pi command answers", async () => {
    const home = createPiHome();
    const binary = home.fakePi();
    const installed = await runtimeFor({ enabled: true, homes: [home.dir], binary });
    expect(Object.keys(installed.actions).sort()).toEqual(["end", "interrupt", "message", "resume", "start"]);
    expect(installed.capabilities).toBeUndefined();
    expect(installed.machine?.().version).toBe("9.9.9");
    const missing = await runtimeFor({ enabled: true, homes: [home.dir] }, { run: () => Promise.reject(new Error("pi: command not found")) });
    expect(missing.actions).toEqual({});
    expect(missing.capabilities).toEqual(["list", "read", "live", "name"]);
    const refused = await runtimeFor({ enabled: true, rpc: false, homes: [home.dir], binary });
    expect(refused.actions).toEqual({});
  });

  it("says pi is missing, in plain words, where it should start chats and its program is not found; never where rpc is off", async () => {
    const home = createPiHome();
    const lookup: ProgramFinder = { find: () => Promise.reject(new Error("not found")), missing: (spec) => `${spec.displayName} was not found on this computer` };
    const missing = await runtimeFor({ enabled: true, homes: [home.dir] }, { programs: lookup });
    expect(missing.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(missing.machine?.().missing).toBe("pi was not found on this computer");
    const off = await runtimeFor({ enabled: true, rpc: false, homes: [home.dir] }, { programs: lookup });
    expect(off.machine?.()).not.toHaveProperty("missing");
    const pinned = await runtimeFor({ enabled: true, homes: [home.dir], binary: "/no/such/pi" }, { programs: createProgramFinder() });
    expect(pinned.machine?.().missing).toBe("pi was not found at /no/such/pi");
  });

  it("asks the store to look again when a pi process appears in a folder", async () => {
    const home = createPiHome();
    const refreshes: number[] = [];
    const run: AgentHost["run"] = (command) => Promise.resolve(command === "ps" ? "  100 1 ?? pi\n" : command === "lsof" ? "p100\nn/work/x\n" : "9.9.9");
    const sessions = { refresh: (): void => { refreshes.push(1); } } as unknown as AgentHost["sessions"];
    const runtime = await runtimeFor({ enabled: true, homes: [home.dir] }, { run, sessions });
    runtime.source.refresh(false);
    await waitUntil(() => refreshes.length > 0);
  });

  it("does not need pi installed to read its files", async () => {
    const lines: string[] = [];
    const runtime = await runtimeFor({ enabled: true, homes: [makeTempDir()] }, { lines, run: () => Promise.reject(new Error("pi: command not found")) });
    await waitUntil(() => lines.some((line) => line.includes("pi_version_unknown")));
    expect(runtime.machine?.().version).toBeNull();
    await expect(runtimeFor({ enabled: true, homes: [makeTempDir()] }, { run: () => Promise.reject(NOT_AN_ERROR) })).resolves.toBeDefined();
    await expect(runtimeFor({ enabled: true, homes: [makeTempDir()] }, { run: () => Promise.resolve("  ") })).resolves.toBeDefined();
  });

  it("is skipped, not fatal, when its config is wrong, next to the default agent", async () => {
    const errors: string[] = [];
    const main = adapterOf("main", ["list", "read", "start"], runningWith("main", ["m1"]));
    const agents = await startAgents(stubHost({ lines: errors, config: { agents: { pi: { enabled: "maybe" } } } as unknown as Config }), [main, piAdapter]);
    expect(agents.started.map((agent) => agent.descriptor.id)).toEqual(["main"]);
    expect(errors.some((line) => line.includes("agent_start_failed") && line.includes('"agent":"pi"'))).toBe(true);
  });
});

describe("a pi chat started in a terminal", () => {
  async function agentsWith(pi: Record<string, unknown>): Promise<{ agents: Agents; services: ReturnType<typeof agentServices> }> {
    const home = createPiHome();
    home.addSession({ id: ID, lines: [piLine.header(ID, "/work/x"), piLine.user("a", null, "hi"), piLine.assistant("b", "a", "ok")], ageMs: 3_600_000 });
    const host = hostFor({ enabled: true, homes: [home.dir], binary: home.fakePi(), ...pi });
    return startWithMain(host, piAdapter, closers);
  }

  it("is refused every write with the read only message of pi, whether Fardesk may run pi chats or not", async () => {
    for (const pi of [{ rpc: false }, {}, { rpc: true }]) {
      const { agents, services } = await agentsWith(pi);
      const gated = agents.gate(services as unknown as Parameters<typeof agents.gate>[0]);
      const refused = async (action: () => unknown): Promise<void> => { await expect(new Promise((resolve) => { resolve(action()); })).rejects.toThrow(PI_READ_ONLY_MESSAGE); };
      await refused(() => gated.message(ID, "hi"));
      await refused(() => gated.stop(ID));
      await refused(() => gated.kill(ID));
      await refused(() => gated.clear(ID));
      await refused(() => gated.fork(ID));
    }
    const { services: withoutRpc } = await agentsWith({ rpc: false });
    await expect(withoutRpc.newSession({ cwd: "/", prompt: "x", worktree: false, model: null, agent: "pi" })).rejects.toThrow(PI_READ_ONLY_MESSAGE);
  });

  it("announces only what it can do here: read only without the rpc mode, start and write with it", async () => {
    const capabilitiesWith = async (pi: Record<string, unknown>): Promise<readonly string[] | undefined> =>
      (await agentsWith(pi)).agents.started.find((agent) => agent.descriptor.id === "pi")?.descriptor.capabilities;
    expect(await capabilitiesWith({ rpc: false })).toEqual(["list", "read", "live", "name"]);
    expect(await capabilitiesWith({ rpc: true })).toEqual(expect.arrayContaining(["start", "message", "interrupt", "end", "resume"]));
    expect(await capabilitiesWith({})).toEqual(expect.arrayContaining(["start", "message", "interrupt", "end", "resume"]));
  });
});

describe("pi chats Fardesk runs beyond the history limit", () => {
  it("lists every chat whose pi runs, also when newer files pass the limit, and each one can be ended", async () => {
    const home = createPiHome();
    const source = { ...quietStoreDeps("/no/such/home", { limits: { maxEnded: 1, maxEndedReadsPerRefresh: 10, maxFolders: 5 } }), bus: createBus(), onToolFinished: (): void => undefined };
    const { agents, services } = await startWithMain(hostFor({ enabled: true, rpc: true, homes: [home.dir], binary: home.fakePi() }, { source }), piAdapter, closers);
    const pi = agents.started.find((agent) => agent.descriptor.id === "pi")?.runtime;
    if (pi === undefined) throw new Error("pi must be started");
    const idle = async (id: string): Promise<void> => { await waitUntil(() => { pi.source.refresh(true); return pi.source.find(id)?.status === "idle"; }); };
    const start = async (prompt: string): Promise<string> => (await services.newSession({ cwd: makeTempDir("fd-pi-cwd-"), prompt, worktree: false, model: null, agent: "pi" })).sessionId;
    const first = await start("first");
    await idle(first);
    const second = await start("second");
    await idle(second);
    expect(pi.source.list().map((facts) => facts.id).toSorted()).toEqual([first, second].toSorted());
    await expect(services.kill(first)).resolves.toBe("none");
    await expect(services.kill(second)).resolves.toBe("none");
    pi.source.refresh(true);
    expect(pi.source.list().map((facts) => facts.id)).toEqual([second]);
  });
});

describe("pi chats Fardesk runs (agents.pi.rpc)", () => {
  it("starts a chat, lists it as owned, answers messages, ends it and resumes it from its file", async () => {
    const home = createPiHome();
    const runtime = await runtimeFor({ enabled: true, rpc: true, homes: [home.dir], binary: home.fakePi() });
    const started = await runtime.actions.start?.({ cwd: makeTempDir("fd-pi-cwd-"), prompt: "build it", worktree: false, model: null });
    if (typeof started !== "string") throw new Error("start must exist with rpc on and answer with the plain session id");
    const id: string = started;
    runtime.source.refresh(true);
    expect(runtime.source.find(id)).toMatchObject({ owned: true, replyMode: "composer", title: "build it" });
    await waitUntil(() => { runtime.source.refresh(false); return runtime.source.find(id)?.status === "idle"; });
    expect(runtime.source.find(id)?.summary).toBe("Done: build it");
    await expect(runtime.actions.message?.(id, "next", [])).resolves.toBe("delivered");
    await waitUntil(() => { runtime.source.refresh(false); return runtime.source.find(id)?.summary === "Done: next"; });
    await runtime.actions.end?.(id, false);
    runtime.source.refresh(true);
    expect(runtime.source.find(id)).toMatchObject({ status: "ended", owned: false, replyMode: "resume" });
    expect(runtime.source.find(id)?.capabilities).toContain("resume");
    await expect(runtime.actions.resume?.(id)).resolves.toBe(id);
    runtime.source.refresh(true);
    expect(runtime.source.find(id)).toMatchObject({ owned: true });
    await expect(runtime.actions.resume?.("nobody")).rejects.toThrow("no pi session nobody");
  });
});
