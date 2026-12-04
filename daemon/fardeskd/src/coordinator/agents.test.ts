// The coordinator over several coding agents (AA-9): rows carry the agent and what a session allows now, a machine
// reports its agents, a read only session is refused with the agent's own words, and spawn_session names an agent.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startCodexDaemon } from "../../test/support/codexDaemon.js";
import { runTool } from "../../test/support/coordinator.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { createCoordinatorBackend } from "./backend.js";
import type { SessionListing } from "./types.js";

const CODEX_ID = "019e0000-0000-7000-8000-0000000000cc";

let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startCodexDaemon(CODEX_ID, "Codex task");
});

afterEach(async () => {
  await daemon.close();
});

const backend = (): ReturnType<typeof createCoordinatorBackend> => createCoordinatorBackend(daemon.config, daemon.services, () => null);

describe("list_sessions and search_sessions over several agents", () => {
  it("name the agent of every row and what the session allows, and report each machine's agents", async () => {
    const { sessionId } = daemon.home.addTranscript({ fixture: "01b-minimal-session" });
    await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
    const listing = JSON.parse((await runTool(backend(), "list_sessions", {})).text) as SessionListing;
    const codex = listing.sessions.find((row) => row.id === CODEX_ID);
    const claude = listing.sessions.find((row) => row.id === sessionId);
    expect(codex).toMatchObject({ agent: "codex", can: ["list", "read", "live", "name"], title: "Codex task" });
    expect(claude?.agent).toBe("claude");
    expect(claude?.can).toContain("resume");
    const [machine] = listing.machines;
    expect(machine?.agents.map((agent) => agent.id)).toEqual(["claude", "codex"]);
    expect(machine?.agents.find((agent) => agent.id === "codex")).toEqual({ id: "codex", name: "Codex", can: ["list", "read", "live", "name"] });
    const found = JSON.parse((await runTool(backend(), "search_sessions", { text: "codex" })).text) as { sessions: { id: string; agent: string; can: string[] }[] };
    expect(found.sessions).toEqual([expect.objectContaining({ id: CODEX_ID, agent: "codex", can: ["list", "read", "live", "name"] })]);
  });

  it("report no agents for a machine that is not linked", async () => {
    const listing = JSON.parse((await runTool(createCoordinatorBackend({ ...daemon.config, peers: [{ name: "far-away", url: "http://127.0.0.1:9" }] }, daemon.services, () => null), "list_sessions", {})).text) as SessionListing;
    expect(listing.machines.find((machine) => machine.machine === "far-away")).toMatchObject({ state: "not linked", agents: [] });
  });
});

describe("acting on a read only session", () => {
  it("answers unsupported with the agent's own words for send_message, stop_session and clear", async () => {
    for (const [tool, args] of [["send_message", { text: "hi" }], ["stop_session", {}], ["clear_session", {}]] as const) {
      const result = await runTool(backend(), tool, { machine: daemon.config.name, sessionId: CODEX_ID, ...args });
      expect(result.isError).toBe(true);
      expect(result.text).toContain("Codex sessions are read only in Fardesk");
    }
  });
});

describe("spawn_session", () => {
  it("takes an agent, refuses one that cannot start with its own words and an unknown one as a bad request", async () => {
    const cwd = daemon.config.stateDir;
    const readOnly = await runTool(backend(), "spawn_session", { machine: daemon.config.name, cwd, prompt: "go", agent: "codex" });
    expect(readOnly).toMatchObject({ isError: true });
    expect(readOnly.text).toContain("Codex sessions are read only in Fardesk");
    const unknown = await runTool(backend(), "spawn_session", { machine: daemon.config.name, cwd, prompt: "go", agent: "pi" });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('unknown agent "pi"');
  });
});
