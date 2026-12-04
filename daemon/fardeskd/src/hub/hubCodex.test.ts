// A Codex chat of a member machine passes through the hub with its agent, and the member's refusal passes through too.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { hubConfig } from "../../test/support/hubRig.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { errorResponseSchema, sessionSummarySchema } from "../contract/schema.js";
import { CODEX_READ_ONLY_MESSAGE } from "../agents/codex/descriptor.js";

const CODEX_ID = "019e0000-0000-7000-8000-0000000000bb";
let peer: TestDaemon;
let hub: TestDaemon;

beforeEach(async () => {
  const codex = createCodexHome();
  codex.addThread({ id: CODEX_ID, title: "Codex on the member", updatedAtMs: Date.now() - 3_600_000, rollout: [codexLine.item({ type: "UserMessage", content: [{ text: "hi" }] }, "2026-11-24T09:59:01.000Z")] });
  peer = await startTestDaemon({ name: "Peer A", codexHomes: [codex.dir] });
  hub = await startTestDaemon(await hubConfig(peer.url));
});

afterEach(async () => {
  await hub.close();
  await peer.close();
});

describe("hub with a Codex chat on a member", () => {
  it("lists it with agent codex and passes the member's read only refusal through", async () => {
    await waitUntil(() => peer.services.sessions().some((session) => session.id === CODEX_ID));
    let sessions: ReturnType<typeof sessionSummarySchema.parse>[] = [];
    await waitUntilAsync(async () => {
      const response = await hub.call("GET", "/m/Peer%20A/v1/sessions");
      sessions = response.status === 200 ? (response.json as unknown[]).map((row) => sessionSummarySchema.parse(row)) : [];
      return sessions.some((session) => session.id === CODEX_ID);
    });
    expect(sessions.find((session) => session.id === CODEX_ID)).toMatchObject({ agent: "codex", title: "Codex on the member" });
    const refused = await hub.call("POST", `/m/Peer%20A/v1/sessions/${CODEX_ID}/message`, { text: "hi" });
    expect(refused.status).toBe(501);
    expect(errorResponseSchema.parse(refused.json).error.message).toBe(CODEX_READ_ONLY_MESSAGE);
  });
});
