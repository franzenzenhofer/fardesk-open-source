// A cold chat resumed through the daemon, with the real Claude Code (#237). "Cold" cannot be waited for in a test (the
// prompt cache lives 5 minutes or 1 hour), so a real chat's transcript is moved back in time and its last answer claims a
// big context (test/support/coldTranscript.ts): Claude Code and the daemon both read idle time and size from there.
// Cost per run: five small haiku calls (the first turn, one summary, three answers of one word); "Don't send" adds none.
import { realpathSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { expectApiKilled } from "../../test/support/apiAssert.js";
import { ageTranscript } from "../../test/support/coldTranscript.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, sleep, waitUntil } from "../../test/support/env.js";
import { TEST_MODEL, TURN_TIMEOUT_MS, transcriptPath, transcriptText } from "../../test/support/owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "../../test/support/projectFolders.js";
import { actionResultSchema, messageResultSchema } from "../contract/schema.js";
import type { Activity } from "../contract/schema.js";
import { ASKED_BY } from "../permissions/coldGate.js";

const TEST_TIMEOUT_MS = 480_000;
const THREE_HOURS_MS = 3 * 60 * 60_000;
const CLAIMED_CONTEXT = 150_000;
/** Long enough for a message that was not held to reach the transcript. */
const HELD_CHECK_MS = 3000;
const EXIT_WRITE_MS = 2000;
let daemon: TestDaemon | null = null;
let cwd = "";

afterEach(async () => {
  const running = daemon;
  daemon = null;
  await running?.close();
  // A claude that was just stopped may still write its last line: wait, so its folder is moved too.
  await sleep(EXIT_WRITE_MS);
  // Claude Code files a chat after /clear under the folder's real path (/private/var/... for the temp folder).
  if (cwd !== "") for (const path of new Set([cwd, realpathSync(cwd)])) removeProjectFolders(path);
});

/** The body of a POST that must answer 200. */
const post = async (path: string, body?: unknown): Promise<unknown> => {
  const { status, json } = await (daemon as TestDaemon).call("POST", path, body);
  expect(status).toBe(200);
  return json;
};

const sessionOf = (id: string): { status: string; lastTurnAt: string | null } | undefined => daemon?.services.sessions().find((session) => session.id === id);
const items = (id: string): Activity[] => daemon?.services.activity(id, { limit: 200 }).items ?? [];
const said = (id: string, word: string): boolean => items(id).some((item) => item.kind === "assistant" && item.text.includes(word));
type Dialog = Extract<Activity, { kind: "dialog" }>;
const dialogs = (id: string): Dialog[] => items(id).flatMap((item) => (item.kind === "dialog" ? [item] : []));
type UserRow = Extract<Activity, { kind: "user" }>;
/** The owner's own rows: the commands of a clear (`/clear` and its output) are not his words. */
const plainUserRows = (id: string): UserRow[] => items(id).flatMap((item) => (item.kind === "user" && !/^\s*[</]/.test(item.text) ? [item] : []));
const userRowsWith = (id: string, word: string): UserRow[] => plainUserRows(id).filter((row) => row.text.includes(word));
/** A dialog Claude Code raised itself: its payload has no `askedBy`. */
const claudeCodeDialogs = (id: string): Dialog[] => dialogs(id).filter((dialog) => dialog.payload["askedBy"] !== ASKED_BY);

/** Waits until the chat's turn is over (idle, or ended), then moves it 3 h back. */
async function makeCold(id: string): Promise<void> {
  await waitUntil(() => ["idle", "ended"].includes(sessionOf(id)?.status ?? ""), TURN_TIMEOUT_MS);
  ageTranscript(transcriptPath(id), THREE_HOURS_MS, CLAIMED_CONTEXT);
  await waitUntil(() => Date.now() - Date.parse(sessionOf(id)?.lastTurnAt ?? "") > THREE_HOURS_MS - 60_000, TURN_TIMEOUT_MS);
}

/** A real haiku chat with one answered turn, ended, made to look idle for 3 h with a 150k context, and resumed. */
async function coldResumedChat(): Promise<string> {
  const { sessionId: id } = actionResultSchema.parse(await post("/v1/sessions/new", { cwd, prompt: "Reply with the single word OK.", worktree: false, model: TEST_MODEL }));
  await waitUntil(() => said(id, "OK"), TURN_TIMEOUT_MS);
  await waitUntil(() => sessionOf(id)?.status === "idle", TURN_TIMEOUT_MS);
  expect(await expectApiKilled(daemon as TestDaemon, `/v1/sessions/${id}/kill`)).toBe("none");
  await waitUntil(() => sessionOf(id)?.status === "ended", TURN_TIMEOUT_MS);
  await makeCold(id);
  expect(actionResultSchema.parse(await post(`/v1/sessions/${id}/resume`)).sessionId).toBe(id);
  return id;
}

/** Sends `word` to the cold chat (the word is the app's client message id too): the daemon holds it, asks, and the word never reaches Claude Code before the answer. */
async function sendHeld(id: string, word: string): Promise<Dialog> {
  const before = dialogs(id).length;
  expect(messageResultSchema.parse(await post(`/v1/sessions/${id}/message`, { text: `Reply with the single word ${word}.`, clientMessageId: word }))).toEqual({ ok: true, queued: true });
  await waitUntil(() => dialogs(id).length > before, TURN_TIMEOUT_MS);
  const asked = dialogs(id).at(-1) as Dialog;
  expect(asked).toMatchObject({ state: "pending", dialogKind: "cold_resume_quota", choices: ["resume", "new_conversation", "compact", "discard"], messages: [{ clientMessageId: word, state: "held" }] });
  expect(asked.payload).toMatchObject({ askedBy: ASKED_BY, contextTokens: CLAIMED_CONTEXT });
  expect(sessionOf(id)).toMatchObject({ status: "waiting", waitingFor: "dialog" });
  await sleep(HELD_CHECK_MS);
  expect(transcriptText(id)).not.toContain(word);
  return asked;
}

const answer = async (id: string, dialog: Dialog, choice: string): Promise<unknown> => post(`/v1/sessions/${id}/dialog/${dialog.requestId}`, { answer: choice });

describe("a cold chat resumed through the daemon (real claude, haiku)", () => {
  it("asks before the cold message, and Resume, Compact first and New conversation each send it; Claude Code itself never asks", async () => {
    cwd = makeTempDir("fd-cold-");
    daemon = await startTestDaemon({ claudeHomes: [CLAUDE_HOME], intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 }, coldResume: { ask: true } });
    const id = await coldResumedChat();

    // #246, one branch per answer: the summary first, then the message, once, in the same chat.
    await answer(id, await sendHeld(id, "ALPHA"), "compact");
    await waitUntil(() => said(id, "ALPHA"), TURN_TIMEOUT_MS);
    expect(transcriptText(id)).toContain(`"subtype":"compact_boundary"`);
    expect(userRowsWith(id, "ALPHA")).toHaveLength(1);

    // Resume: the message, once, in the same chat.
    await makeCold(id);
    await answer(id, await sendHeld(id, "BRAVO"), "resume");
    await waitUntil(() => said(id, "BRAVO"), TURN_TIMEOUT_MS);
    expect(userRowsWith(id, "BRAVO")).toHaveLength(1);

    // New conversation: the message is the first one of the new chat, once, never in the old one, and the old chat's
    // question says where it went, so the app moves the owner's bubble there.
    await makeCold(id);
    const cleared = await sendHeld(id, "CHARLIE");
    await answer(id, cleared, "new_conversation");
    const fresh = (): string | undefined => daemon?.services.sessions().find((session) => session.cwd === cwd && session.id !== id && said(session.id, "CHARLIE"))?.id;
    await waitUntil(() => fresh() !== undefined, TURN_TIMEOUT_MS);
    const freshId = fresh() ?? "";
    expect(transcriptText(freshId)).not.toContain("BRAVO");
    expect(userRowsWith(freshId, "CHARLIE")).toHaveLength(1);
    expect(plainUserRows(freshId)[0]?.text).toContain("CHARLIE");
    expect(userRowsWith(id, "CHARLIE")).toEqual([]);
    const went = (): unknown => dialogs(id).find((dialog) => dialog.requestId === cleared.requestId)?.messages;
    await waitUntil(() => JSON.stringify(went() ?? null).includes("sent"), TURN_TIMEOUT_MS);
    expect(went()).toEqual([{ clientMessageId: "CHARLIE", state: "sent", sessionId: freshId, text: "Reply with the single word CHARLIE." }]);
    expect(claudeCodeDialogs(id)).toEqual([]);

    // Don't send (#239): nothing reaches Claude Code, and the question's row tells the app the message was not sent, and why.
    await makeCold(freshId);
    const declined = await sendHeld(freshId, "DELTA");
    await answer(freshId, declined, "discard");
    const outcome = (): unknown => dialogs(freshId).find((dialog) => dialog.requestId === declined.requestId)?.messages;
    // Read from the activity page: an answered question stays there only when it says a message was not sent.
    await waitUntil(() => JSON.stringify(outcome() ?? null).includes("not_sent"), TURN_TIMEOUT_MS);
    expect(outcome()).toEqual([{ clientMessageId: "DELTA", state: "not_sent", text: "Reply with the single word DELTA.", reason: expect.stringMatching(/^You chose not to send it: the chat was idle for 3 h/) as unknown }]);
    expect(transcriptText(freshId)).not.toContain("DELTA");
  }, TEST_TIMEOUT_MS);
});
