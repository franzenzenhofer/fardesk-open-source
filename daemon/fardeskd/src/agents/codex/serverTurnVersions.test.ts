// Every Codex version with recordings (test/fixtures/codex/app-server/<version>) played through one app-server turn, as
// the daemon would run it: only a version in the table gets the app-server path, and for each the card shows what the
// terminal would (taken from that version's own request) and the phone's answer goes back in that version's words. The
// edges of the protocol (broken lines, a dying server) are tested once, in serverTurn.test.ts.
import { describe, expect, it } from "vitest";
import { REPLAY_CWD, blocksOf, hasRecording, pendingOf, recordedVersions, recording, turnRig } from "../../../test/support/appServerReplay.js";
import type { Block, TurnRig, TurnRigOptions, Wire } from "../../../test/support/appServerReplay.js";
import { waitUntil } from "../../../test/support/env.js";
import { COMMAND_APPROVAL } from "./approvals.js";
import { APP_SERVER_VERSIONS, appServerVersionOf } from "./appServerVersions.js";

const VERSIONS = recordedVersions();

type Params = Record<string, unknown>;

/** The params of the first message of this method the server sent in these blocks. */
function sent(blocks: Block[], method: string): Params {
  const wire = blocks.flatMap((block) => block.server).find((message) => message.method === method);
  if (wire === undefined) throw new Error(`the recording has no ${method}`);
  return wire.params as Params;
}

/** The answer the server gave to the client's first request of this method. */
function answerTo(blocks: Block[], method: string): Params {
  const block = blocks.find((candidate) => candidate.client.method === method);
  const answer = block?.server.find((wire: Wire) => wire.method === undefined && wire.id === block.client.id);
  if (answer === undefined) throw new Error(`the recording has no answer to ${method}`);
  return answer.result as Params;
}

const threadOf = (blocks: Block[], method = "thread/start"): string => (answerTo(blocks, method).thread as { id: string }).id;
const turnOf = (blocks: Block[]): string => (answerTo(blocks, "turn/start").turn as { id: string }).id;
const requestIdOf = (activity: Awaited<ReturnType<typeof pendingOf>>): string => ("requestId" in activity ? activity.requestId : "");

describe("the app-server version table", () => {
  it("knows exactly the Codex versions whose exchanges were recorded", () => {
    expect(Object.keys(APP_SERVER_VERSIONS).sort()).toEqual(VERSIONS);
  });
});

describe.each(VERSIONS)("the recordings of codex-cli %s", (version) => {
  const play = (name: string): Block[] => recording(name, version);
  /** As the daemon decides it (adapter.ts): a version the table does not know keeps codex exec, so it is never played. */
  const rig = (blocks: Block[], options: TurnRigOptions = {}): TurnRig => {
    if (appServerVersionOf(`codex-cli ${version}`) === null) throw new Error(`codex-cli ${version} is not in the app-server version table, so the daemon keeps codex exec`);
    return turnRig(blocks, options);
  };
  const resumed = (...rest: Block[]): Block[] => [...blocksOf(play("resume"), "initialize", "initialized", "thread/resume"), ...rest];

  it("shows the whole command and runs it when allowed", async () => {
    const blocks = play("command").slice(0, 5);
    const thread = threadOf(blocks);
    const { turn, replay, broker } = rig(blocks);
    expect(await turn.thread()).toBe(thread);
    const asked = await pendingOf(broker, thread);
    expect(asked).toMatchObject({ kind: "permission", tool: "Bash", title: "Allow command?", summary: sent(blocks, COMMAND_APPROVAL).command, cwd: REPLAY_CWD, destructive: false });
    broker.decide(thread, requestIdOf(asked), "allow");
    expect(await turn.exited).toEqual({ code: 0, problem: null });
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "accept" } }]);
    expect(turn.broken()).toBeNull();
    expect(replay.jobs[0]?.args).toEqual(["app-server"]);
    expect(replay.sent.find((message) => message.method === "thread/start")?.params).toEqual({ cwd: REPLAY_CWD, approvalPolicy: "on-request", sandbox: "read-only" });
    expect(replay.unexpected).toEqual([]);
  });

  it("declines a command when denied, on a resumed chat", async () => {
    const thread = threadOf(play("resume"), "thread/resume");
    expect(thread).toBe(threadOf(play("command")));
    const { turn, replay, broker } = rig(resumed(...play("command").slice(5)), { job: { sessionId: thread } });
    broker.decide(thread, requestIdOf(await pendingOf(broker, thread)), "deny");
    expect(await turn.exited).toEqual({ code: 0, problem: null });
    expect(replay.replies).toEqual([{ id: 1, result: { decision: "decline" } }]);
    expect(replay.sent.find((message) => message.method === "thread/resume")?.params).toMatchObject({ threadId: thread, excludeTurns: true });
    expect(replay.unexpected).toEqual([]);
  });

  it("shows the reason Codex gives when it asks to leave the sandbox; Always allow is an accept where Codex does not offer more", async () => {
    const blocks = play("escalate");
    const request = sent(blocks, COMMAND_APPROVAL);
    expect(request.availableDecisions).not.toContain("acceptForSession");
    const { turn, replay, broker } = rig(blocks);
    const thread = await turn.thread();
    const asked = await pendingOf(broker, thread);
    expect(asked).toMatchObject({ kind: "permission", summary: `${String(request.command)}\n\n${String(request.reason)}` });
    broker.decide(thread, requestIdOf(asked), "allow_always");
    await turn.exited;
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "accept" } }]);
  });

  it("shows the file and its diff, which come with the item before the request; Always allow on files is acceptForSession", async () => {
    const { turn, replay, broker } = rig(play("file-change"));
    const thread = await turn.thread();
    const asked = await pendingOf(broker, thread);
    expect(asked).toMatchObject({ kind: "permission", tool: "Edit", title: "Allow edit?", summary: "Add notes.txt (+1)\n\nhello probe" });
    broker.decide(thread, requestIdOf(asked), "allow_always");
    await turn.exited;
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "acceptForSession" } }]);
  });

  it("asks a question with its options, and the answer goes back under the question's id", async () => {
    const { turn, replay, broker } = rig(play("question"));
    const thread = await turn.thread();
    const asked = await pendingOf(broker, thread);
    expect(asked).toMatchObject({ kind: "question", text: "Which colour should the probe use?", options: ["Red", "Blue"], questions: [{ header: "Colour", optionDetails: [{ label: "Red", description: "Use red for the probe." }, { label: "Blue", description: "Use blue for the probe." }] }] });
    broker.answer(thread, requestIdOf(asked), "Blue");
    await turn.exited;
    expect(replay.replies).toEqual([{ id: 0, result: { answers: { probe_colour: { answers: ["Blue"] } } } }]);
  });

  it("interrupts the running turn through the protocol", async () => {
    const blocks = play("interrupt");
    const { turn, replay } = rig(blocks);
    await turn.thread();
    await waitUntil(() => replay.sent.some((message) => message.method === "turn/start"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await turn.stop(2000);
    expect(replay.sent.find((message) => message.method === "turn/interrupt")?.params).toEqual({ threadId: threadOf(blocks), turnId: turnOf(blocks) });
    expect(turn.broken()).toBeNull();
  });

  it("ends the turn as failed with Codex's words when it does not know the chat", async () => {
    const refusal = blocksOf(play("errors"), "turn/start")[0] as Block;
    const missing = (refusal.client.params as { threadId: string }).threadId;
    const { turn } = rig(resumed().slice(0, 2).concat([{ client: { ...refusal.client, method: "thread/resume" }, server: refusal.server }]), { job: { sessionId: missing } });
    await expect(turn.thread()).rejects.toThrow(`Codex did not start a chat: thread not found: ${missing}`);
    expect((await turn.exited).problem).toBe(`thread not found: ${missing}`);
    expect(turn.broken()).toBeNull();
  });

  it.runIf(hasRecording("always", version))("answers Always allow on a command with accept where Codex does not list acceptForSession", async () => {
    const blocks = play("always");
    expect(sent(blocks, COMMAND_APPROVAL).availableDecisions).not.toContain("acceptForSession");
    const { turn, replay, broker } = rig(blocks);
    const thread = await turn.thread();
    broker.decide(thread, requestIdOf(await pendingOf(broker, thread)), "allow_always");
    expect(await turn.exited).toEqual({ code: 0, problem: null });
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "accept" } }]);
    expect(broker.activities(thread)).toHaveLength(1);
  });

  it.runIf(hasRecording("multi-file", version))("shows every file of a change, and Always allow on files is acceptForSession", async () => {
    const { turn, replay, broker } = rig(play("multi-file"));
    const thread = await turn.thread();
    const asked = await pendingOf(broker, thread);
    expect(asked).toMatchObject({ kind: "permission", tool: "Edit", title: "Allow edit?", summary: "Add alpha.txt (+1)\nAdd beta.txt (+1)\n\none\ntwo" });
    broker.decide(thread, requestIdOf(asked), "allow_always");
    expect(await turn.exited).toEqual({ code: 0, problem: null });
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "acceptForSession" } }]);
    // the second patch of the turn (alpha.txt again) came without a request: Codex took the session grant
    expect(broker.activities(thread)).toHaveLength(1);
    expect(replay.unexpected).toEqual([]);
  });
});
