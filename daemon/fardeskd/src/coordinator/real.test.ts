// The Coordinator's chat over HTTP with the real Claude Code: one chat with one id, whatever happens to the piece it runs in.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { restartTestDaemon, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { TEST_MODEL, TURN_TIMEOUT_MS } from "../../test/support/owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "../../test/support/projectFolders.js";
import { actionResultSchema, activityPageSchema, coordinatorMemorySchema, coordinatorStateSchema } from "../contract/schema.js";
import type { Activity, SessionSummary } from "../contract/schema.js";
import { COORDINATOR_ID } from "./chatId.js";
import { DIARY_FILE, openDiary } from "./diary.js";
import { isPlace } from "./note.js";
import { COORDINATOR_DIR, COORDINATOR_TITLE } from "./session.js";

const TEST_TIMEOUT_MS = 240_000;
const CHAT = `/v1/sessions/${COORDINATOR_ID}`;
let daemon: TestDaemon | null = null;

afterEach(async () => {
  const cwd = daemon === null ? null : join(daemon.config.stateDir, COORDINATOR_DIR);
  await daemon?.close();
  daemon = null;
  if (cwd !== null) removeProjectFolders(cwd);
});

function running(): TestDaemon {
  if (daemon === null) throw new Error("no daemon runs");
  return daemon;
}

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await running().call(method, path, body);
  expect(response).toMatchObject({ status: 200 });
  return response.json;
}

const rows = async (): Promise<Activity[]> => activityPageSchema.parse(await call("GET", `${CHAT}/activity?limit=200`)).items;
const chats = async (scope = ""): Promise<SessionSummary[]> => (await call("GET", `/v1/sessions${scope}`)) as SessionSummary[];
/** Every chat of this daemon's Coordinator folder: the Claude home holds the pieces of other test daemons too. */
const ownChats = async (): Promise<string[]> => (await chats("?scope=all")).filter(({ cwd }) => cwd === join(running().config.stateDir, COORDINATOR_DIR)).map(({ id }) => id);
const row = async (): Promise<SessionSummary | undefined> => (await chats()).find(({ id }) => id === COORDINATOR_ID);
const isIdle = (): boolean => running().services.sessions().find(({ id }) => id === COORDINATOR_ID)?.status === "idle";

/** Sends a message into the chat, waits until it is done and gives its first answer: a Stop hook of the person who runs the tests may ask for a second one. */
async function say(text: string): Promise<string> {
  await call("POST", `${CHAT}/message`, { text });
  const feed = (): readonly Activity[] => running().services.activity(COORDINATOR_ID, { limit: 200 }).items;
  const answer = (): Activity | undefined => {
    const items = feed();
    const asked = items.findLastIndex((item) => item.kind === "user" && item.text === text);
    return asked === -1 ? undefined : items.slice(asked).find((item) => item.kind === "assistant" && item.text.trim() !== "");
  };
  await waitUntil(() => answer() !== undefined && isIdle(), TURN_TIMEOUT_MS);
  const said = answer();
  return said?.kind === "assistant" ? said.text : "";
}

const CONFIG = {
  claudeHomes: [CLAUDE_HOME],
  coordinator: { enabled: true, fullTools: false, mayApprove: false, peerTokens: {}, model: TEST_MODEL },
  intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 },
};

describe("the Coordinator's chat (real claude, haiku)", () => {
  it("is one chat with one id over a lost piece, a Clear, a restart and a Forget", async () => {
    daemon = await startTestDaemon(CONFIG);
    const stream = await daemon.openStream();
    expect(await say("The secret word is PINEAPPLE. Reply with the single word OK.")).toContain("OK");
    expect(await row()).toMatchObject({ title: COORDINATOR_TITLE, owned: true, status: "idle", replyMode: "composer" });
    expect(coordinatorStateSchema.parse(await call("GET", "/v1/coordinator"))).toEqual({ sessionId: COORDINATOR_ID, status: "idle" });

    // The piece goes away. The chat stays idle and writable, and the next piece knows what was said.
    await call("POST", `${CHAT}/kill`, { closeTab: false });
    expect(await row()).toMatchObject({ status: "idle" });
    expect(await say("Which secret word did I tell you? Reply with only that word.")).toContain("PINEAPPLE");
    expect((await rows()).filter(({ kind }) => kind === "user")).toHaveLength(2);

    // Clear: the history stays in view, the next answer does not know it.
    await call("POST", `${CHAT}/clear`);
    expect((await rows()).at(-1)).toMatchObject({ kind: "system", text: expect.stringContaining("Cleared") as string });
    expect(await say("Which secret word did I tell you before? Reply with only that word, or NONE when you do not know one. Use no tools.")).not.toContain("PINEAPPLE");

    // No piece ever shows as a chat of its own, neither in a list nor in the stream.
    expect(await ownChats()).toEqual([COORDINATOR_ID]);
    const told = stream.events.flatMap((event) => (event.type === "session" ? [event.session.id] : event.type === "activity" ? [event.sessionId] : []));
    expect(told).toContain(COORDINATOR_ID);
    const pieces = new Set(openDiary(join(daemon.config.stateDir, DIARY_FILE), { warn: (): void => undefined }).rows().map(({ piece }) => piece).filter((piece) => !isPlace(piece)));
    expect(pieces.size).toBe(3);
    expect(told.filter((id) => pieces.has(id))).toEqual([]);
    stream.close();

    const before = (await rows()).map(({ id }) => id);
    daemon = await restartTestDaemon(daemon, CONFIG);
    expect((await rows()).map(({ id }) => id)).toEqual(before);
    expect(await ownChats()).toEqual([COORDINATOR_ID]);

    await call("DELETE", "/v1/coordinator/memory");
    expect(coordinatorMemorySchema.parse(await call("GET", "/v1/coordinator/memory"))).toEqual({ notes: [] });
    expect((await rows()).map(({ kind }) => kind)).toEqual(["system"]);
    expect(await ownChats()).toEqual([COORDINATOR_ID]);
  }, TEST_TIMEOUT_MS);

  it("knows the computers without a lookup, uses its tools without a permission question, and answers the old route", async () => {
    daemon = await startTestDaemon(CONFIG);
    const asked = "Which computer does the live overview name? Reply with only its name and use no tools.";
    expect(actionResultSchema.parse(await call("POST", "/v1/coordinator", { prompt: asked })).sessionId).toBe(COORDINATOR_ID);
    const answered = (): boolean => running().services.activity(COORDINATOR_ID, { limit: 200 }).items.some((item) => item.kind === "assistant" && item.text.includes("test-mac"));
    await waitUntil(() => answered() && isIdle(), TURN_TIMEOUT_MS);
    await say("Call computer_state once, then reply with the single word DONE.");
    const feed = await rows();
    expect(feed.some((item) => item.kind === "tool" && item.tool === "mcp__fardesk__computer_state" && item.status === "ok")).toBe(true);
    expect(feed.some(({ kind }) => kind === "permission")).toBe(false);
  }, TEST_TIMEOUT_MS);
});
