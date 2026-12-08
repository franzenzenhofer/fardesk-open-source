import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { CLAUDE_HOME, TEST_MODEL, TURN_TIMEOUT_MS, moveProjectFoldersToTrash } from "../../test/support/owned.js";
import { actionResultSchema, coordinatorStateSchema } from "../contract/schema.js";
import { COORDINATOR_DIR, COORDINATOR_TITLE } from "./session.js";

const TEST_TIMEOUT_MS = 240_000;
const PROMPT = "List my sessions and reply with only the number of sessions on this machine.";
let daemon: TestDaemon | null = null;

afterEach(async () => {
  const cwd = daemon === null ? null : join(daemon.config.stateDir, COORDINATOR_DIR);
  await daemon?.close();
  daemon = null;
  if (cwd !== null) moveProjectFoldersToTrash(cwd);
});

async function ask(prompt: string): Promise<string> {
  const response = await daemon?.call("POST", "/v1/coordinator", { prompt });
  expect(response?.status).toBe(200);
  return actionResultSchema.parse(response?.json).sessionId;
}

async function startCoordinatorDaemon(): Promise<TestDaemon> {
  daemon = await startTestDaemon({
    claudeHomes: [CLAUDE_HOME],
    coordinator: { enabled: true, fullTools: false, mayApprove: false, peerTokens: {}, model: TEST_MODEL },
    intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 },
  });
  return daemon;
}

type Items = ReturnType<TestDaemon["services"]["activity"]>["items"];
const itemsOf = (id: string): Items => daemon?.services.activity(id, { limit: 200 }).items ?? [];
const statusOf = (id: string): string | undefined => daemon?.services.allSessions().find((session) => session.id === id)?.status;
const state = async (): Promise<ReturnType<typeof coordinatorStateSchema.parse>> => coordinatorStateSchema.parse((await daemon?.call("GET", "/v1/coordinator"))?.json);

/** Waits for a non-empty answer after the user's message that contains `marker`. */
async function answerAfter(id: string, marker: string): Promise<void> {
  const asked = (): number => itemsOf(id).findIndex((item) => item.kind === "user" && item.text.includes(marker));
  await waitUntil(() => asked() >= 0, TURN_TIMEOUT_MS);
  await waitUntil(() => itemsOf(id).slice(asked()).some((item) => item.kind === "assistant" && item.text.trim().length > 0), TURN_TIMEOUT_MS);
}

describe("coordinator (real claude, haiku)", () => {
  it("starts an owned session titled Coordinator that calls list_sessions, and reuses it for the next prompt", async () => {
    const running = await startCoordinatorDaemon();
    expect(await state()).toEqual({ sessionId: null });
    const id = await ask(PROMPT);
    expect((await state()).sessionId).toBe(id);
    const toolIndex = (): number => itemsOf(id).findIndex((item) => item.kind === "tool" && item.tool === "mcp__fardesk__list_sessions");
    await waitUntil(() => toolIndex() >= 0, TURN_TIMEOUT_MS);
    await waitUntil(() => itemsOf(id).slice(toolIndex()).some((item) => item.kind === "assistant" && item.text.trim().length > 0), TURN_TIMEOUT_MS);
    const session = running.services.sessions().find((candidate) => candidate.id === id);
    expect(session).toMatchObject({ owned: true, title: COORDINATOR_TITLE });
    expect(itemsOf(id).some((item) => item.kind === "permission")).toBe(false);
    expect(await ask("Thanks, reply with the single word OK.")).toBe(id);
  }, TEST_TIMEOUT_MS);

  // The second life (#232): start, end its session, start again. The second start continues the same conversation (a
  // resume, with its tools) and answers. Unit tests replace the start with a fake and cannot see the flags Claude Code refuses.
  it("continues the same conversation after its session ended, and answers", async () => {
    const running = await startCoordinatorDaemon();
    const first = await ask("Reply with the single word FIRST.");
    await answerAfter(first, "FIRST");
    expect((await running.call("POST", `/v1/sessions/${first}/kill`, { closeTab: false })).status).toBe(200);
    await waitUntil(() => statusOf(first) === "ended", TURN_TIMEOUT_MS);
    expect(await state()).toEqual({ sessionId: first, status: "ended" });
    const second = await ask("Reply with the single word SECOND.");
    expect(second).toBe(first);
    await answerAfter(second, "SECOND");
    expect(statusOf(second)).not.toBe("ended");
    expect((await state()).status).not.toBe("ended");
  }, TEST_TIMEOUT_MS);
});
