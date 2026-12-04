import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expectApiError, expectApiOk } from "../../test/support/apiAssert.js";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { activityPageSchema, machineSchema, sessionSummarySchema } from "../contract/schema.js";
import { CODEX_READ_ONLY_MESSAGE } from "../agents/codex/descriptor.js";

const CODEX_ID = "019e0000-0000-7000-8000-0000000000aa";
const T = (second: number): string => `2026-11-24T09:59:${String(second).padStart(2, "0")}.000Z`;

let daemon: TestDaemon;

beforeEach(async () => {
  const codex = createCodexHome();
  codex.addThread({ id: CODEX_ID, title: "Codex task", updatedAtMs: Date.now() - 3_600_000, rollout: [codexLine.meta(CODEX_ID, "/work/project", T(1)), codexLine.item({ type: "UserMessage", content: [{ text: "hello codex" }] }, T(2)), codexLine.item({ type: "AgentMessage", content: [{ text: "hello person" }] }, T(3))] });
  daemon = await startTestDaemon({ codexHomes: [codex.dir] });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === CODEX_ID));
});

afterEach(async () => {
  await daemon.close();
});

const WRITE_ROUTES: [path: string, body?: unknown][] = [
  ["message", { text: "hi" }],
  ["stop"],
  ["kill"],
  ["clear"],
  ["compact"],
  ["resume"],
  ["takeover"],
  ["fork"],
  ["terminal"],
  ["permission/r1", { decision: "allow" }],
  ["answer/q1", { option: "a" }],
  ["questions/q1/chat", {}],
  ["dialog/r1", { answer: "a" }],
];

describe("Codex chats are read only", () => {
  it("lists the chat with its agent and serves its feed", async () => {
    const list = (await daemon.call("GET", "/v1/sessions")).json as unknown[];
    const chat = list.map((entry) => sessionSummarySchema.parse(entry)).find((session) => session.id === CODEX_ID);
    expect(chat).toMatchObject({ agent: "codex", title: "Codex task", status: "ended" });
    const page = activityPageSchema.parse((await daemon.call("GET", `/v1/sessions/${CODEX_ID}/activity`)).json);
    expect(page.items.map((row) => row.kind)).toEqual(["user", "assistant"]);
  });

  it.each(WRITE_ROUTES)("refuses %s with the one clear reason", async (path, body) => {
    const message = await expectApiError(daemon, "POST", `/v1/sessions/${CODEX_ID}/${path}`, 501, "unsupported", body);
    expect(message).toBe(CODEX_READ_ONLY_MESSAGE);
  });

  it("lets other sessions through to their own errors: an unknown one is not found, an ended Claude one has already ended", async () => {
    await expectApiError(daemon, "POST", "/v1/sessions/nope/message", 404, "not_found", { text: "hi" });
    const { sessionId } = daemon.home.addTranscript({ fixture: "01b-minimal-session" });
    await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
    await expectApiError(daemon, "POST", `/v1/sessions/${sessionId}/kill`, 409, "conflict");
  });

  it("refuses an attachment upload", async () => {
    const response = await daemon.fetch(`/v1/sessions/${CODEX_ID}/attachments`, { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "image/png" }, body: new Uint8Array([1]) });
    expect(response.status).toBe(501);
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe(CODEX_READ_ONLY_MESSAGE);
  });

  it("lets the owner generate a name for a Codex chat (it writes only Fardesk's own label)", async () => {
    await daemon.close();
    const codex = createCodexHome();
    codex.addThread({ id: CODEX_ID, title: "Codex task", updatedAtMs: Date.now() - 3_600_000, rollout: [codexLine.item({ type: "UserMessage", content: [{ text: "hello codex" }] }, T(2))] });
    const prompts: string[] = [];
    const modelAsk = async (_system: string, prompt: string): Promise<string> => {
      prompts.push(prompt);
      return Promise.resolve("project: codex task");
    };
    daemon = await startTestDaemon({ codexHomes: [codex.dir] }, { modelAsk });
    await waitUntil(() => daemon.services.sessions().some((session) => session.id === CODEX_ID));
    const response = await daemon.call("POST", `/v1/sessions/${CODEX_ID}/name`);
    expect(response).toMatchObject({ status: 200, json: { ok: true, name: "project: codex task" } });
    expect(prompts[0]).toContain("hello codex");
    expect(daemon.services.sessions().find((session) => session.id === CODEX_ID)?.label).toMatchObject({ name: "project: codex task" });
  });

  it("still lets the owner name, mute, pin and hide a chat", async () => {
    await expectApiOk(daemon, `/v1/sessions/${CODEX_ID}/label`, { name: "My Codex", pinned: true });
    await expectApiOk(daemon, `/v1/sessions/${CODEX_ID}/mute`, { muted: true });
    const chat = daemon.services.sessions().find((session) => session.id === CODEX_ID);
    expect(chat).toMatchObject({ muted: true, label: { name: "My Codex", pinned: true } });
    await expectApiOk(daemon, `/v1/sessions/${CODEX_ID}/hide`);
    expect(daemon.services.sessions().some((session) => session.id === CODEX_ID)).toBe(false);
  });

  it("announces the feature codex-sessions", async () => {
    const machine = machineSchema.parse((await daemon.call("GET", "/v1/machine")).json);
    expect(machine.features).toContain("codex-sessions");
  });
});
