// What an open app learns about the Coordinator's chat from the stream alone. The program never says a word and the list never
// looks for changes by itself: nothing else covers up a row that was not told.
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon, TestStream } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { coordinatorRow } from "../../test/support/standInRig.js";
import type { SessionSummary } from "../contract/schema.js";
import { COORDINATOR_ID } from "../coordinator/chatId.js";

const FAKE_CLAUDE = fileURLToPath(new URL("../../test/support/fakeDialogClaude.mjs", import.meta.url));
const CHAT = `/v1/sessions/${COORDINATOR_ID}`;
const CONFIG = { claudeBinary: FAKE_CLAUDE, intervals: { registryPollMs: 60_000, transcriptPollMs: 60_000, pingMs: 60_000 } };
let daemon: TestDaemon;

afterEach(async () => { await daemon.close(); });

const told = ({ events }: TestStream): SessionSummary[] => events.flatMap((event) => (event.type === "session" && event.session.id === COORDINATOR_ID ? [event.session] : []));

async function say(text: string): Promise<void> {
  expect((await daemon.call("POST", `${CHAT}/message`, { text })).status).toBe(200);
}

describe("the Coordinator's row in the stream", () => {
  it("comes with the first message, and again with every new piece, as the list has it", async () => {
    daemon = await startTestDaemon(CONFIG);
    const stream = await daemon.openStream();
    expect(coordinatorRow(daemon)).toBeUndefined();
    await say("What needs me?");
    await waitUntil(() => told(stream).length > 0);
    expect(told(stream).at(-1)).toEqual(coordinatorRow(daemon));

    // The piece is lost: the next message begins a new one.
    expect((await daemon.call("POST", `${CHAT}/kill`, { closeTab: false })).status).toBe(200);
    const before = told(stream).length;
    await say("And now?");
    await waitUntil(() => told(stream).length > before);
    expect(told(stream).at(-1)).toEqual(coordinatorRow(daemon));
  });
});
