// The wire side of the agent plug-ins: the machine lists its agents, every session lists what can be done with it,
// and a new session names an agent only if that agent can start.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expectApiError } from "../../test/support/apiAssert.js";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { machineSchema, sessionSummarySchema } from "../contract/schema.js";

const CODEX_ID = "019e0000-0000-7000-8000-0000000000cc";

async function startWithCodexChat(): Promise<TestDaemon> {
  const codex = createCodexHome();
  codex.addThread({ id: CODEX_ID, title: "Codex task", updatedAtMs: Date.now() - 3_600_000, rollout: [codexLine.item({ type: "UserMessage", content: [{ text: "hi" }] }, "2026-11-24T09:59:01.000Z")] });
  const started = await startTestDaemon({ codexHomes: [codex.dir] });
  await waitUntil(() => started.services.sessions().some((session) => session.id === CODEX_ID));
  return started;
}

let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startWithCodexChat();
});

afterEach(async () => {
  await daemon.close();
});

describe("agent capabilities on the wire", () => {
  it("announces the feature and lists Claude and Codex on the machine, Codex without start", async () => {
    const machine = machineSchema.parse((await daemon.call("GET", "/v1/machine")).json);
    expect(machine.features).toContain("agent-capabilities");
    expect(machine.agents?.map((agent) => agent.id)).toEqual(["claude", "codex"]);
    expect(machine.agents?.[0]?.capabilities).toContain("start");
    expect(machine.agents?.[1]).toMatchObject({ displayName: "Codex", capabilities: ["list", "read", "live", "name"], resumeCommand: "codex resume {id}" });
  });

  it("gives a Codex session exactly its agent's capabilities and a Claude session its own", async () => {
    const sessions = ((await daemon.call("GET", "/v1/sessions")).json as unknown[]).map((row) => sessionSummarySchema.parse(row));
    expect(sessions.find((session) => session.id === CODEX_ID)?.capabilities).toEqual(["list", "read", "live", "name"]);
    const { sessionId } = daemon.home.addTranscript({ fixture: "01b-minimal-session" });
    await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
    expect(daemon.services.sessions().find((session) => session.id === sessionId)?.capabilities).toEqual(expect.arrayContaining(["read", "resume", "name"]));
  });

  it("refuses a new session for an agent that cannot start, and for one that does not exist", async () => {
    const request = { cwd: "/tmp", prompt: "hi", worktree: false, model: null };
    expect(await expectApiError(daemon, "POST", "/v1/sessions/new", 501, "unsupported", { ...request, agent: "codex" })).toBe("Codex sessions are read only in Fardesk");
    await expectApiError(daemon, "POST", "/v1/sessions/new", 400, "invalid_request", { ...request, agent: "pi" });
  });
});
