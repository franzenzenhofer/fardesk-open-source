// The Codex adapter as a machine runs it: whether Fardesk can run Codex here is decided once, before the runtime exists,
// and the machine, the gate and the facts of every chat say the same thing.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { startWithMain } from "../../../test/support/startedAgents.js";
import { programsAsNamed, stubHost } from "../../../test/support/agentHost.js";
import { codexLine, createCodexHome } from "../../../test/support/codexHome.js";
import type { CodexTestHome } from "../../../test/support/codexHome.js";
import { createFakeCodex } from "../../../test/support/fakeCodex.js";
import { runCommand } from "../../config/bind.js";
import type { Config } from "../../config/config.js";
import { agentServices } from "../../service/agentServices.js";
import { machineAgentFacts } from "../machineAgents.js";
import type { ProgramFinder } from "../program.js";
import type { Agents } from "../runtime.js";
import type { AgentHost, AgentRuntime } from "../types.js";
import { codexAdapter } from "./adapter.js";
import { CODEX_HELD_MESSAGE, CODEX_READ_ONLY_MESSAGE } from "./descriptor.js";

const ID = "019e0000-0000-7000-8000-0000000000bb";
const WRITE_CAPABILITIES = ["start", "message", "interrupt", "end", "resume"];
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

type HostOverrides = NonNullable<Parameters<typeof stubHost>[0]>;
type Setup = { codex: CodexTestHome; host: AgentHost };

function setup(codexSection: Record<string, unknown> | undefined, overrides: HostOverrides = {}): Setup {
  const codex = createCodexHome();
  codex.addThread({ id: ID, rollout: [codexLine.meta(ID, "/work/x", "2026-11-24T09:59:01.000Z"), codexLine.item({ type: "UserMessage", content: [{ text: "earlier" }] }, "2026-11-24T09:59:03.000Z")], cwd: "/work/x", updatedAtMs: Date.now() - 3_600_000 });
  const config = (codexSection === undefined ? {} : { codex: codexSection }) as unknown as Config;
  const base = stubHost({ config, run: runCommand, sessions: { refresh: (): void => undefined } as unknown as AgentHost["sessions"], ...overrides });
  return { codex, host: { ...base, source: { ...base.source, codexHomes: [{ path: codex.dir, name: "codex-test" }] } } };
}

async function runtimeFor(codexSection: Record<string, unknown> | undefined, overrides: HostOverrides = {}): Promise<AgentRuntime> {
  const runtime = await codexAdapter.create(setup(codexSection, overrides).host);
  if (runtime === null) throw new Error("codex must be on");
  closers.push(() => runtime.close());
  return runtime;
}

describe("whether Fardesk can run Codex here", () => {
  it("can where the codex command answers: it starts, writes, interrupts, ends and resumes, and says which version", async () => {
    const fake = createFakeCodex();
    const runtime = await runtimeFor({ binary: fake.binary });
    expect(Object.keys(runtime.actions).sort()).toEqual(["end", "interrupt", "message", "resume", "start"]);
    // without the app-server (`codex.appServer`, off by default) Codex cannot ask, so nothing is answered from the phone
    expect(runtime.capabilities).toEqual(["list", "read", "live", "name", ...WRITE_CAPABILITIES]);
    expect(runtime.readOnlyMessage).toBe(CODEX_HELD_MESSAGE);
    expect(runtime.machine?.()).toEqual({ version: "codex-cli 9.9.9", homes: ["codex-test"] });
  });

  it("cannot where the command is not there, and stays read only with today's message", async () => {
    const lines: string[] = [];
    const runtime = await runtimeFor({ binary: "/no/such/codex" }, { lines });
    expect(runtime.actions).toEqual({});
    expect(runtime.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(runtime.readOnlyMessage).toBeUndefined();
    expect(runtime.machine?.().version).toBeNull();
    expect(lines.some((line) => line.includes("codex_version_unknown"))).toBe(true);
    // the machine says why, so the app does not offer a start that must fail
    expect(runtime.machine?.().missing).toBe("Codex was not found at /no/such/codex");
  });

  it("finds a bare name through the lookup, asks the path it found for the version, and says nothing is missing", async () => {
    const asked: string[][] = [];
    const run: AgentHost["run"] = (command, args) => { asked.push([command, ...args]); return Promise.resolve("codex-cli 1.0.0"); };
    const found: ProgramFinder = { find: (spec) => Promise.resolve(`/found/${spec.configured}`), missing: () => null };
    const runtime = await runtimeFor({ binary: "codex" }, { run, programs: found });
    expect(asked).toEqual([["/found/codex", "--version"]]);
    expect(runtime.capabilities).toContain("start");
    expect(runtime.machine?.()).not.toHaveProperty("missing");
  });

  it("says a bare name that is not found is missing, in plain words, and stays read only", async () => {
    const lookup: ProgramFinder = { find: () => Promise.reject(new Error("not found")), missing: () => "Codex was not found on this computer" };
    const runtime = await runtimeFor({ binary: "codex" }, { programs: lookup });
    expect(runtime.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(runtime.machine?.().missing).toBe("Codex was not found on this computer");
    const off = await runtimeFor({ binary: "codex", start: false }, { programs: lookup });
    expect(off.machine?.()).not.toHaveProperty("missing");
  });

  it("does not where codex.start is off, but still says which version is installed", async () => {
    const fake = createFakeCodex();
    const runtime = await runtimeFor({ binary: fake.binary, start: false });
    expect(runtime.actions).toEqual({});
    expect(runtime.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(runtime.machine?.().version).toBe("codex-cli 9.9.9");
  });

  it("asks the command once, before the runtime is handed out, and refuses a codex section it does not understand", async () => {
    const asked: string[][] = [];
    const run: AgentHost["run"] = (command, args) => { asked.push([command, ...args]); return Promise.resolve("codex-cli 1.0.0"); };
    const runtime = await runtimeFor({ binary: "my-codex" }, { run, programs: programsAsNamed });
    expect(runtime.machine?.().version).toBe("codex-cli 1.0.0");
    expect(asked).toEqual([["my-codex", "--version"]]);
    await expect(codexAdapter.create(setup({ sandbox: "everything" }).host)).rejects.toThrow();
  });
});

describe("the app-server switch", () => {
  const versionIs = (line: string): AgentHost["run"] => () => Promise.resolve(line);

  it.each(["0.170.0", "0.171.0", "0.172.0"])("lets the phone answer Codex where it is on and the version was recorded (%s)", async (version) => {
    const runtime = await runtimeFor({ binary: "my-codex", appServer: true }, { run: versionIs(`codex-cli ${version}\n`), programs: programsAsNamed });
    expect(runtime.capabilities).toBeUndefined();
    expect(codexAdapter.descriptor.capabilities).toEqual(expect.arrayContaining(["approve", "answer"]));
    expect(runtime.machine?.().features).toEqual(["codex-approvals"]);
  });

  it("keeps codex exec for a version it does not know, and says which ones it knows", async () => {
    const lines: string[] = [];
    const runtime = await runtimeFor({ binary: "my-codex", appServer: true }, { run: versionIs("codex-cli 0.169.0"), lines, programs: programsAsNamed });
    expect(runtime.capabilities).not.toContain("approve");
    expect(runtime.capabilities).toContain("start");
    expect(runtime.machine?.().features).toBeUndefined();
    expect(lines.some((line) => line.includes("codex_app_server_unknown_version") && line.includes("0.169.0") && line.includes("0.170.0"))).toBe(true);
  });

  it("is off by default, also for a recorded version", async () => {
    const runtime = await runtimeFor({ binary: "my-codex" }, { run: versionIs("codex-cli 0.170.0"), programs: programsAsNamed });
    expect(runtime.capabilities).not.toContain("answer");
    expect(runtime.machine?.().features).toBeUndefined();
  });
});

describe("a chat whose index row cannot be read (#508)", () => {
  it("is listed as uncertain, takes no message, works again once the row is repaired, and can be ended all the time", async () => {
    const fake = createFakeCodex();
    const { codex, host } = setup({ binary: fake.binary });
    const runtime = await codexAdapter.create(host);
    if (runtime === null) throw new Error("codex must be on");
    closers.push(() => runtime.close());
    const { source, actions } = runtime;
    source.refresh(true);
    await actions.resume?.(ID);
    const setCreated = (value: string | number): void => {
      const database = new DatabaseSync(join(codex.dir, "state_5.sqlite"));
      database.prepare("UPDATE threads SET created_at_ms = ? WHERE id = ?").run(value, ID);
      database.close();
      source.refresh(true);
    };
    setCreated("soon");
    expect(source.find(ID)).toMatchObject({ capabilities: ["list", "read", "live", "name", "end"], canStop: false, summary: "Uncertain: Codex's entry for this chat cannot be read. Read only for now." });
    for (const action of [actions.message?.(ID, "hi", []), actions.resume?.(ID)]) await expect(action).rejects.toMatchObject({ code: "conflict" });
    expect(fake.runs()).toEqual([]);
    setCreated(Date.now() - 4_000_000);
    expect(source.find(ID)?.capabilities).toContain("message");
    setCreated("soon");
    await actions.end?.(ID, false);
    source.refresh(true);
    expect(source.find(ID)?.capabilities).toEqual(["list", "read", "live", "name"]);
  });
});

describe("what the machine and the gate say about Codex", () => {
  async function agentsWith(codexSection: Record<string, unknown>): Promise<{ agents: Agents; services: ReturnType<typeof agentServices> }> {
    const { host } = setup(codexSection);
    return startWithMain(host, codexAdapter, closers);
  }

  it("offers Codex for a new chat only where it can run, with its version", async () => {
    const fake = createFakeCodex();
    const installed = machineAgentFacts((await agentsWith({ binary: fake.binary })).agents.started).agents.find((agent) => agent.id === "codex");
    expect(installed?.capabilities).toEqual(expect.arrayContaining(WRITE_CAPABILITIES));
    expect(installed?.version).toBe("codex-cli 9.9.9");
    const missing = machineAgentFacts((await agentsWith({ binary: "/no/such/codex" })).agents.started).agents.find((agent) => agent.id === "codex");
    expect(missing?.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(missing?.version).toBeNull();
    expect(missing?.unavailable).toBe("Codex was not found at /no/such/codex");
    expect(installed).not.toHaveProperty("unavailable");
  });

  it("refuses a new Codex chat with the read only message where it cannot run", async () => {
    const { services } = await agentsWith({ binary: "/no/such/codex" });
    await expect(services.newSession({ cwd: "/", prompt: "x", worktree: false, model: null, agent: "codex" })).rejects.toThrow(CODEX_READ_ONLY_MESSAGE);
  });

  it("refuses a message to a chat it does not run with the reason, and a read only Codex with today's text", async () => {
    const refused = async (agents: Agents, services: ReturnType<typeof agentServices>, message: string): Promise<void> => {
      const gated = agents.gate(services as unknown as Parameters<typeof agents.gate>[0]);
      await expect(new Promise((resolve) => { resolve(gated.message(ID, "hi")); })).rejects.toThrow(message);
    };
    const fake = createFakeCodex();
    const running = await agentsWith({ binary: fake.binary });
    await refused(running.agents, running.services, CODEX_HELD_MESSAGE);
    const readOnly = await agentsWith({ binary: fake.binary, start: false });
    await refused(readOnly.agents, readOnly.services, CODEX_READ_ONLY_MESSAGE);
  });
});
