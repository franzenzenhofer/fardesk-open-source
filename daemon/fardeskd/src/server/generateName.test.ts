// The Generate button on a real test daemon: POST /v1/sessions/:id/name asks the model once with the chat's facts,
// writes the name for the user (it replaces the user's own name: they asked for it) and answers with it.
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { nameResultSchema } from "../contract/schema.js";
import { FEATURES } from "../contract/features.js";
import { NAME_ONE_SYSTEM_PROMPT, parseOneName } from "../service/chatNames.js";

const daemons: TestDaemon[] = [];

afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.close();
});

type Call = { system: string; prompt: string };

async function rig(...answers: string[]): Promise<{ daemon: TestDaemon; calls: Call[]; id: string }> {
  const calls: Call[] = [];
  // One answer per call; the last one repeats.
  const modelAsk = async (system: string, prompt: string): Promise<string> => {
    calls.push({ system, prompt });
    return Promise.resolve(answers[Math.min(calls.length, answers.length) - 1] ?? "");
  };
  const daemon = await startTestDaemon({}, { modelAsk });
  daemons.push(daemon);
  const { sessionId: id } = daemon.home.addTranscript({ fixture: "01b-minimal-session" });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === id));
  return { daemon, calls, id };
}

const labelOf = (daemon: TestDaemon, id: string): { name: string | null; nameSource?: string | undefined } | undefined =>
  daemon.services.sessions().find((session) => session.id === id)?.label;

describe("POST /v1/sessions/:id/name", () => {
  it("names the chat 'project: current task' with one call, replaces the user's own name and answers with it", async () => {
    const { daemon, calls, id } = await rig('"fardesk: question card".');
    daemon.services.label(id, { name: "My own name" });
    const response = await daemon.call("POST", `/v1/sessions/${id}/name`);
    expect(response.status).toBe(200);
    expect(nameResultSchema.parse(response.json)).toEqual({ ok: true, name: "fardesk: question card" });
    expect(labelOf(daemon, id)).toMatchObject({ name: "fardesk: question card" });
    // Asked for by the user, so it is the user's name: no automatic write replaces it.
    expect(labelOf(daemon, id)?.nameSource).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.system.startsWith(NAME_ONE_SYSTEM_PROMPT)).toBe(true);
    expect(calls[0]?.prompt).toContain("folder:");
  });

  it("tells the model the name the chat has now and asks for a different one", async () => {
    const { daemon, calls, id } = await rig("fardesk: reply field");
    daemon.services.label(id, { name: "fardesk: question card" });
    expect((await daemon.call("POST", `/v1/sessions/${id}/name`)).status).toBe(200);
    expect(calls[0]?.prompt).toContain('current name: "fardesk: question card"');
    expect(calls[0]?.system).toContain("different");
    expect(labelOf(daemon, id)?.name).toBe("fardesk: reply field");
  });

  it("asks once more when the model answers the name the chat has now, so a tap on Generate changes the name", async () => {
    const { daemon, calls, id } = await rig("Fardesk: Question Card", "fardesk: reply field");
    daemon.services.label(id, { name: "fardesk: question card" });
    const response = await daemon.call("POST", `/v1/sessions/${id}/name`);
    expect(nameResultSchema.parse(response.json)).toEqual({ ok: true, name: "fardesk: reply field" });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.prompt).toContain("fardesk: question card");
  });

  it("says so when the model gives the same name twice, and keeps the name", async () => {
    const { daemon, calls, id } = await rig("fardesk: question card");
    daemon.services.label(id, { name: "fardesk: question card" });
    const response = await daemon.call("POST", `/v1/sessions/${id}/name`);
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.json)).toContain("same name");
    expect(calls).toHaveLength(2);
    expect(labelOf(daemon, id)?.name).toBe("fardesk: question card");
  });

  it("answers 404 for an unknown chat and 500 for an empty model answer, and changes nothing", async () => {
    const { daemon, id } = await rig("   ");
    expect((await daemon.call("POST", "/v1/sessions/no-such-chat/name")).status).toBe(404);
    expect((await daemon.call("POST", `/v1/sessions/${id}/name`)).status).toBe(500);
    expect(labelOf(daemon, id)?.name).toBeNull();
  });

  it("is announced as the feature generate-name", () => {
    expect(FEATURES).toContain("generate-name");
  });
});

describe("parseOneName", () => {
  it("takes the first line, drops quotes and a trailing dot, cuts at 40 characters", () => {
    expect(parseOneName("'fardesk: app icon.'\nmore")).toBe("fardesk: app icon");
    expect(parseOneName("`x`")).toBe("x");
    expect(parseOneName("")).toBeNull();
    expect(parseOneName("a".repeat(60))).toHaveLength(40);
  });
});
