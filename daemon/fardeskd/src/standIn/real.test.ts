// The Coordinator's chat goes on while the hub is away, with the real Claude Code: the hub stops in the middle of an answer,
// and later comes back in the middle of one.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { TEST_MODEL, TURN_TIMEOUT_MS, claudeIsInstalled } from "../../test/support/owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "../../test/support/projectFolders.js";
import { coordinatorRow, startStandInRig } from "../../test/support/standInRig.js";
import type { StandInRig } from "../../test/support/standInRig.js";
import type { Activity } from "../contract/schema.js";
import { COORDINATOR_ID } from "../coordinator/chatId.js";
import { COORDINATOR_DIR } from "../coordinator/session.js";

const TEST_TIMEOUT_MS = 300_000;
const MESSAGE = `/v1/sessions/${COORDINATOR_ID}/message`;
let rig: StandInRig | undefined;

afterEach(async () => {
  const folders = rig === undefined ? [] : [rig.hub(), rig.standIn, rig.member].map(({ config }) => join(config.stateDir, COORDINATOR_DIR));
  await rig?.close();
  rig = undefined;
  for (const folder of folders) removeProjectFolders(folder);
});

const feedOf = ({ services }: TestDaemon): readonly Activity[] => (coordinatorRow({ services } as TestDaemon) === undefined ? [] : services.activity(COORDINATOR_ID, { limit: 200 }).items);
const isIdle = (daemon: TestDaemon): boolean => coordinatorRow(daemon)?.status === "idle";
/** What the Coordinator said after the owner's message `text`. */
function answersTo(daemon: TestDaemon, text: string): string[] {
  const items = feedOf(daemon);
  const asked = items.findLastIndex((item) => item.kind === "user" && item.text === text);
  return asked === -1 ? [] : items.slice(asked).flatMap((item) => (item.kind === "assistant" && item.text.trim() !== "" ? [item.text] : []));
}
const isAnswered = (daemon: TestDaemon, text: string, word: string): boolean => answersTo(daemon, text).some((answer) => answer.includes(word)) && isIdle(daemon);

describe("the Coordinator on a stand-in (real claude, haiku)", () => {
  it("finishes the answer the hub was cut off in, and the hub takes over the answer the stand-in is in", async () => {
    await claudeIsInstalled();
    rig = await startStandInRig({ enabled: true, fullTools: false, mayApprove: false, peerTokens: {}, model: TEST_MODEL }, { claudeHomes: [CLAUDE_HOME] });
    const { hub, hubBack, standIn, keyForPhone, takeOver } = rig;
    const key = await keyForPhone();
    const first = "The secret word is PINEAPPLE. Reply with the single word OK.";
    expect((await hub().call("POST", MESSAGE, { text: first })).status).toBe(200);
    await waitUntil(() => isAnswered(hub(), first, "OK"), TURN_TIMEOUT_MS);

    // The owner asks, and the hub goes away before the answer is there.
    const second = "Without any tool: count from 1 to 60 in words, one per line, and write the secret word as the very last line.";
    expect((await hub().call("POST", MESSAGE, { text: second })).status).toBe(200);
    await waitUntil(() => standIn.services.shift.rowsAfter(null).some(({ activity }) => activity.kind === "user" && activity.text === second), TURN_TIMEOUT_MS);
    expect(isAnswered(hub(), second, "PINEAPPLE")).toBe(false);
    await hub().stop();
    expect((await takeOver(key)).status).toBe(200);
    await waitUntil(() => isAnswered(standIn, second, "PINEAPPLE"), TURN_TIMEOUT_MS);
    expect(feedOf(standIn).filter(({ kind }) => kind === "user")).toHaveLength(2);

    // The hub is back while the stand-in still answers: that answer is finished there and read here, once.
    const third = "The secret colour is TURQUOISE. Without any tool: count from 1 to 60 in words, one per line, and write the secret colour as the very last line.";
    expect((await standIn.call("POST", MESSAGE, { text: third }, key)).status).toBe(200);
    await waitUntil(() => coordinatorRow(standIn)?.status === "working", TURN_TIMEOUT_MS);
    await hubBack();
    await waitUntil(() => isAnswered(hub(), third, "TURQUOISE"), TURN_TIMEOUT_MS);
    // Counted out once: a Stop hook of the person running the tests may add a word of its own after it.
    expect(answersTo(hub(), third).filter((answer) => /sixty\W+TURQUOISE/.test(answer))).toHaveLength(1);
    expect(coordinatorRow(standIn)).toBeUndefined();

    const last = "Which secret word and which secret colour did I tell you? Reply with only these two words.";
    expect((await hub().call("POST", MESSAGE, { text: last })).status).toBe(200);
    await waitUntil(() => isAnswered(hub(), last, "PINEAPPLE"), TURN_TIMEOUT_MS);
    expect(answersTo(hub(), last).join(" ")).toContain("TURQUOISE");
  }, TEST_TIMEOUT_MS);
});
