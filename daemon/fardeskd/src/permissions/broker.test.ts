import { describe, expect, it } from "vitest";
import { TWO_QUESTIONS_INPUT } from "../../test/support/questions.js";
import { thrown } from "../../test/support/errors.js";
import type { FinishedToolCall } from "../agents/claude/transcript/index.js";
import { ask, bash, BROKER_NOW as NOW, setupBroker } from "../../test/support/brokerSetup.js";
import { sleep } from "../../test/support/env.js";
import { HISTORY_LIMIT } from "./broker.js";

const SHORT_TIMEOUT_MS = 50;
const LONG_TIMEOUT_MS = 60_000;
const QUESTION_INPUT = {
  questions: [{ question: "Tea or coffee?", header: "Drink", options: [{ label: "Tea" }, { label: "Coffee" }] }],
};
const FREE_TEXT_INPUT = { questions: [{ question: "Your name?", options: [] }] };

const setup = (timeoutMs = LONG_TIMEOUT_MS): ReturnType<typeof setupBroker> => setupBroker(timeoutMs);

const finishedBash = (command: string, startOffsetMs: number): FinishedToolCall => ({
  id: "toolu_bash",
  tool: "Bash",
  input: { command },
  startedAt: new Date(NOW.getTime() + startOffsetMs).toISOString(),
});

function expectCode(action: () => unknown, code: string): void {
  expect(thrown(action).code).toBe(code);
}

describe("broker permissions", () => {
  it("publishes a pending permission activity and resolves on allow", async () => {
    const { broker, events } = setup();
    const { requestId, answer } = broker.ask(bash("ls"));
    expect(requestId).toBe("id1");
    expect(events).toEqual([
      {
        type: "activity",
        sessionId: "s1",
        activity: {
          id: "req-id1",
          ts: NOW.toISOString(),
          kind: "permission",
          requestId: "id1",
          tool: "Bash",
          title: "Allow command?",
          summary: "ls",
          cwd: "/work",
          destructive: false,
          state: "pending",
        },
      },
    ]);
    expect(broker.pendingKind("s1")).toBe("permission");
    broker.decide("s1", requestId, "allow");
    expect(await answer).toEqual({ state: "allowed", always: false });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ activity: { id: "req-id1", state: "allowed" } });
    expect(broker.pendingKind("s1")).toBeNull();
    broker.close();
  });

  it("maps allow_always and deny", async () => {
    const { broker, events } = setup();
    const first = broker.ask(bash("ls"));
    const second = broker.ask(bash("rm -rf x"));
    expect(broker.activities("s1")).toMatchObject([{ destructive: false }, { destructive: true }]);
    broker.decide("s1", first.requestId, "allow_always");
    broker.decide("s1", second.requestId, "deny");
    expect(await first.answer).toEqual({ state: "allowed", always: true });
    expect(await second.answer).toEqual({ state: "denied" });
    expect(events.map((e) => (e.type === "activity" ? e.activity : null))).toMatchObject([
      { state: "pending" },
      { state: "pending" },
      { state: "allowed" },
      { state: "denied" },
    ]);
  });

  it("rejects unknown, foreign, resolved and wrong-kind decisions", async () => {
    const { broker } = setup();
    const permission = broker.ask(bash("ls"));
    const question = broker.ask(ask(QUESTION_INPUT));
    expectCode(() => { broker.decide("s1", "nope", "allow"); }, "not_found");
    expectCode(() => { broker.decide("other", permission.requestId, "allow"); }, "not_found");
    expectCode(() => { broker.decide("s1", question.requestId, "allow"); }, "invalid_request");
    broker.decide("s1", permission.requestId, "allow");
    await permission.answer;
    expectCode(() => { broker.decide("s1", permission.requestId, "deny"); }, "not_found");
    broker.close();
    await question.answer;
  });

  it("a request of a session without a dialog of its own (owned) ends expired after the timeout, never waiting at the computer", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const { requestId, answer } = broker.ask({ ...bash("ls"), fallback: "none" });
    expect(await answer).toEqual({ state: "expired", timedOut: true });
    expect(events[1]).toMatchObject({ activity: { state: "expired" } });
    expect(broker.handedOff("s1", requestId)).toBeNull();
    expect(broker.waitsAtTerminal("s1")).toBe(false);
  });

  it("a timed-out hook request waits at the terminal", async () => {
    const { broker } = setup(SHORT_TIMEOUT_MS);
    expect(broker.waitsAtTerminal("s1")).toBe(false);
    await broker.ask(bash("ls")).answer;
    expect(broker.waitsAtTerminal("s1")).toBe(true);
    broker.cancelSession("s1");
    expect(broker.waitsAtTerminal("s1")).toBe(false);
  });

  it("expires after the timeout", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const { answer } = broker.ask(bash("ls"));
    expect(await answer).toEqual({ state: "expired", timedOut: true });
    expect(events[1]).toMatchObject({ activity: { state: "terminal" } });
    expect(broker.pendingKind("s1")).toBeNull();
  });

  it("does not expire a request that was decided before the timeout", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(bash("ls"));
    broker.decide("s1", requestId, "allow");
    await answer;
    await sleep(SHORT_TIMEOUT_MS * 2);
    expect(events).toHaveLength(2);
  });

  it("a timeout is marked as timed out, every other expiry is not (only a timeout hands off to the terminal)", async () => {
    const { broker } = setup();
    const closed = broker.ask(bash("ls"));
    broker.cancelRequest("s1", closed.requestId);
    expect(await closed.answer).toEqual({ state: "expired" });
    broker.cancelRequest("s1", closed.requestId);
    broker.cancelRequest("unknown", "nope");
  });

  it("toolFinished expires the pending request of that tool call only", async () => {
    const { broker } = setup();
    const mine = broker.ask(bash("ls"));
    const otherTool = broker.ask({ ...bash("ls"), toolName: "Edit", toolInput: { file_path: "/work/a.txt", old_string: "a", new_string: "b" } });
    const otherSession = broker.ask({ ...bash("ls"), sessionId: "s2" });
    broker.toolFinished("s1", finishedBash("ls", -200));
    expect(await mine.answer).toEqual({ state: "expired" });
    expect(broker.pendingKind("s2")).toBe("permission");
    expect(broker.pendingKind("s1")).toBe("permission");
    broker.toolFinished("s1", finishedBash("ls", -3_600_000));
    expect(broker.pendingKind("s1")).toBe("permission");
    broker.close();
    await Promise.all([otherTool.answer, otherSession.answer]);
  });

  it("a parallel call that finished does not end the request of another call (same tool, other input; other tool)", async () => {
    const { broker } = setup();
    const pending = broker.ask(bash("rm x"));
    broker.toolFinished("s1", finishedBash("ls", -100));
    broker.toolFinished("s1", { id: "toolu_read", tool: "Read", input: { file_path: "/work/a.txt" }, startedAt: new Date(NOW.getTime() - 100).toISOString() });
    expect(broker.pendingKind("s1")).toBe("permission");
    broker.toolFinished("s1", finishedBash("rm x", -100));
    expect(await pending.answer).toEqual({ state: "expired" });
    broker.close();
  });

  it("a finished tool call ends the handed-off permission too, so no stale terminal card stays (attention invariant)", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const handedOff = broker.ask(bash("ls"));
    await handedOff.answer;
    expect(broker.waitsAtTerminal("s1")).toBe(true);
    broker.toolFinished("s1", finishedBash("ls", -100));
    expect(events.at(-1)).toMatchObject({ activity: { kind: "permission", requestId: handedOff.requestId, state: "expired" } });
    expect(broker.waitsAtTerminal("s1")).toBe(false);
    expect(broker.handedOff("s1", handedOff.requestId)).toBeNull();
  });

  it("the same question asked again supersedes its handed-off copy: only the newest is open at the computer (#444)", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const first = broker.ask(ask(QUESTION_INPUT));
    await first.answer;
    expect(broker.handedOff("s1", first.requestId)).not.toBeNull();
    const second = broker.ask(ask(QUESTION_INPUT));
    expect(broker.handedOff("s1", first.requestId)).toBeNull();
    const expired = events.filter((event) => event.type === "activity" && event.activity.kind === "question" && event.activity.requestId === first.requestId && event.activity.state === "expired");
    expect(expired).toHaveLength(1);
    await second.answer;
    expect(broker.handedOff("s1", second.requestId)).not.toBeNull();
    expect(broker.activities("s1").filter((activity) => "state" in activity && activity.state === "terminal")).toHaveLength(1);
    broker.close();
  });

  it("another input, another tool or another chat does not supersede a handed-off request", async () => {
    const { broker } = setup(SHORT_TIMEOUT_MS);
    const first = broker.ask(ask(QUESTION_INPUT));
    await first.answer;
    broker.ask(ask(FREE_TEXT_INPUT));
    broker.ask(bash("ls"));
    broker.ask(ask(QUESTION_INPUT, "s2"));
    expect(broker.handedOff("s1", first.requestId)).not.toBeNull();
    broker.close();
  });

  it("a restarted daemon holds no request: the old one expires everything, the new one has nothing pending or handed off", async () => {
    const { broker } = setup();
    const permission = broker.ask(bash("ls"));
    const question = broker.ask(ask(QUESTION_INPUT));
    broker.close();
    expect(await permission.answer).toEqual({ state: "expired" });
    expect(await question.answer).toEqual({ state: "expired" });
    const restarted = setup().broker;
    expect(restarted.pendingKind("s1")).toBeNull();
    expect(restarted.waitsAtTerminal("s1")).toBe(false);
    expect(restarted.handedOff("s1", permission.requestId)).toBeNull();
    restarted.close();
  });

  it("cancelSession expires only that session's pending entries", async () => {
    const { broker } = setup();
    const mine = broker.ask(bash("ls"));
    const other = broker.ask({ ...bash("pwd"), sessionId: "s2" });
    broker.cancelSession("s1");
    expect(await mine.answer).toEqual({ state: "expired" });
    expect(broker.pendingKind("s2")).toBe("permission");
    broker.cancelSession("unknown");
    broker.close();
    expect(await other.answer).toEqual({ state: "expired" });
  });
});

describe("broker questions", () => {
  it("publishes a question and resolves on a valid option", async () => {
    const { broker, events } = setup();
    const { requestId, answer } = broker.ask(ask(QUESTION_INPUT));
    expect(events[0]).toMatchObject({
      activity: { kind: "question", id: "req-id1", text: "Tea or coffee?", options: ["Tea", "Coffee"], state: "pending" },
    });
    expect(broker.pendingKind("s1")).toBe("question");
    broker.answer("s1", requestId, "Coffee");
    expect(await answer).toEqual({ state: "answered", option: "Coffee" });
    expect(events[1]).toMatchObject({ activity: { kind: "question", state: "answered" } });
  });

  it("accepts the user's own words besides the options, but not an empty text", async () => {
    const { broker } = setup();
    const choice = broker.ask(ask(QUESTION_INPUT));
    expectCode(() => { broker.answer("s1", choice.requestId, "   "); }, "invalid_request");
    broker.answer("s1", choice.requestId, "Milk");
    expect(await choice.answer).toEqual({ state: "answered", option: "Milk" });
    const free = broker.ask(ask(FREE_TEXT_INPUT));
    broker.answer("s1", free.requestId, "Alex");
    expect(await free.answer).toEqual({ state: "answered", option: "Alex" });
  });

  it("a request with several questions takes exactly one answer per question", async () => {
    const { broker, events } = setup();
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    expect(events[0]).toMatchObject({ activity: { text: "Tea or coffee?", questions: [{ text: "Tea or coffee?", optionDetails: [{ label: "Tea" }, { label: "Coffee" }] }, { text: "Which extras?", options: ["Milk", "Sugar"], multiSelect: true }] } });
    expectCode(() => { broker.answer("s1", requestId, "Tea", { answers: ["Tea"] }); }, "invalid_request");
    broker.answer("s1", requestId, "Tea", { answers: ["Tea", "Milk, Sugar"] });
    expect(await answer).toEqual({ state: "answered", option: "Tea", answers: ["Tea", "Milk, Sugar"] });
  });

  it("rejects answers for unknown ids, resolved questions and permissions", async () => {
    const { broker } = setup();
    const permission = broker.ask(bash("ls"));
    const question = broker.ask(ask(FREE_TEXT_INPUT));
    expectCode(() => { broker.answer("s1", "nope", "x"); }, "not_found");
    expectCode(() => { broker.answer("s1", permission.requestId, "x"); }, "invalid_request");
    broker.answer("s1", question.requestId, "x");
    await question.answer;
    expectCode(() => { broker.answer("s1", question.requestId, "x"); }, "not_found");
    broker.close();
    await permission.answer;
  });

  it("a finished AskUserQuestion call expires the pending question and the handed-off one", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    const handedOff = broker.ask(ask(QUESTION_INPUT));
    await handedOff.answer;
    expect(broker.pendingKind("s1")).toBeNull();
    const call = { id: "toolu_q", tool: "AskUserQuestion", input: QUESTION_INPUT, startedAt: NOW.toISOString() };
    broker.toolFinished("s1", { ...call, input: { questions: [] } });
    expect(events.at(-1)).toMatchObject({ activity: { kind: "question", state: "terminal" } });
    broker.toolFinished("s1", call);
    expect(events.at(-1)).toMatchObject({ activity: { kind: "question", requestId: handedOff.requestId, state: "expired" } });
    broker.close();
  });

  it("expires a question on timeout", async () => {
    const { broker, events } = setup(SHORT_TIMEOUT_MS);
    expect(await broker.ask(ask(FREE_TEXT_INPUT)).answer).toEqual({ state: "expired", timedOut: true });
    expect(events[1]).toMatchObject({ activity: { kind: "question", state: "terminal" } });
  });

  it("throws invalid_request for a malformed question without creating an entry", () => {
    const { broker, events } = setup();
    expectCode(() => broker.ask(ask({})), "invalid_request");
    expect(events).toHaveLength(0);
    expect(broker.activities("s1")).toEqual([]);
  });
});

describe("broker history", () => {
  it("returns activities oldest first and the oldest pending kind", async () => {
    const { broker } = setup();
    const first = broker.ask(bash("ls"));
    broker.ask(ask(FREE_TEXT_INPUT));
    broker.decide("s1", first.requestId, "allow");
    await first.answer;
    expect(broker.activities("s1").map((a) => a.id)).toEqual(["req-id1", "req-id2"]);
    expect(broker.pendingKind("s1")).toBe("question");
    expect(broker.activities("none")).toEqual([]);
    broker.close();
  });

  it("caps history by dropping the oldest resolved entries first", async () => {
    const { broker } = setup();
    const pending = broker.ask(bash("keep-me"));
    for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) {
      const entry = broker.ask(bash(`cmd ${String(index)}`));
      broker.decide("s1", entry.requestId, "allow");
      await entry.answer;
    }
    const ids = broker.activities("s1").map((a) => a.id);
    expect(ids).toHaveLength(HISTORY_LIMIT);
    expect(ids[0]).toBe(`req-${pending.requestId}`);
    expect(ids).not.toContain("req-id2");
    broker.close();
  });

  it("never drops pending entries, even beyond the cap", async () => {
    const { broker } = setup();
    const entries = Array.from({ length: HISTORY_LIMIT + 3 }, () => broker.ask(bash("ls")));
    expect(broker.activities("s1")).toHaveLength(HISTORY_LIMIT + 3);
    broker.close();
    await Promise.all(entries.map((entry) => entry.answer));
    expect(broker.activities("s1")).toHaveLength(HISTORY_LIMIT);
  });
});

describe("a finished tool call ends only its own request (#303)", () => {
  it("matches by the tool use id when the request carries one: an equal call a moment later stays open", async () => {
    const { broker } = setup();
    const first = broker.ask({ ...bash("npm test"), toolUseId: "toolu_1" });
    const second = broker.ask({ ...bash("npm test"), toolUseId: "toolu_2" });
    broker.toolFinished("s1", { ...finishedBash("npm test", 0), id: "toolu_1" });
    expect(await first.answer).toEqual({ state: "expired" });
    expect(broker.activities("s1").find((a) => a.id === `req-${second.requestId}`)).toMatchObject({ state: "pending" });
    broker.close();
  });

  it("without ids ends nothing when two requests fit the call: which one it was cannot be told", async () => {
    const { broker } = setup();
    const first = broker.ask(bash("npm test"));
    broker.decide("s1", first.requestId, "allow");
    await first.answer;
    const second = broker.ask(bash("npm test"));
    broker.toolFinished("s1", finishedBash("npm test", 0));
    expect(broker.activities("s1")).toMatchObject([{ requestId: first.requestId, state: "allowed" }, { requestId: second.requestId, state: "pending" }]);
    expect(broker.activities("s1")[0]).not.toHaveProperty("toolUseId");
    broker.close();
  });
});

describe("the broker forgets a chat it is done with (#305)", () => {
  it("holds nothing of a chat once its requests ended and their tool calls finished", async () => {
    const { broker } = setup();
    const allowed = broker.ask(bash("ls"));
    broker.decide("s1", allowed.requestId, "allow");
    await allowed.answer;
    const atComputer = broker.ask({ ...bash("pwd"), sessionId: "s2" });
    expect(broker.heldSessions()).toBe(2);
    broker.toolFinished("s1", finishedBash("ls", 0));
    broker.toolFinished("s2", { ...finishedBash("pwd", 0), id: "toolu_pwd" });
    expect(await atComputer.answer).toEqual({ state: "expired" });
    expect(broker.activities("s1")).toEqual([]);
    expect(broker.heldSessions()).toBe(0);
  });

  it("keeps an open request and a cold question whose outcome the activity page shows", () => {
    const { broker } = setup();
    const open = broker.ask(bash("ls"));
    const held = [{ clientMessageId: "c1", state: "held" as const }];
    const cold = broker.askDialog({ sessionId: "s2", dialogKind: "cold_resume_quota", payload: {}, choices: ["discard"], messages: held });
    broker.answerDialog("s2", cold.requestId, "discard");
    broker.setDialogMessages("s2", cold.requestId, [{ clientMessageId: "c1", state: "not_sent", reason: "No." }]);
    broker.toolFinished("s1", { ...finishedBash("pwd", 0), id: "toolu_pwd" });
    expect(broker.activities("s1")).toMatchObject([{ requestId: open.requestId, state: "pending" }]);
    expect(broker.activities("s2")).toMatchObject([{ requestId: cold.requestId, state: "answered" }]);
    expect(broker.heldSessions()).toBe(2);
    broker.close();
  });
});

describe("broker dialogs", () => {
  it("keeps the messages a dialog holds on its row; a change sends the row again, the same list or an unknown request does nothing (#239)", () => {
    const { broker, events } = setup();
    const held = [{ clientMessageId: "c1", state: "held" as const }];
    const { requestId } = broker.askDialog({ sessionId: "s1", dialogKind: "cold_resume_quota", payload: {}, choices: ["resume"], messages: held });
    expect(events.at(-1)).toMatchObject({ activity: { kind: "dialog", messages: held } });
    broker.setDialogMessages("s1", requestId, held);
    broker.setDialogMessages("s1", "unknown", []);
    broker.setDialogMessages("s2", requestId, []);
    expect(events).toHaveLength(1);
    broker.answerDialog("s1", requestId, "resume");
    const notSent = [{ clientMessageId: "c1", state: "not_sent" as const, reason: "No." }];
    broker.setDialogMessages("s1", requestId, notSent);
    expect(events).toHaveLength(3);
    expect(events.at(-1)).toMatchObject({ activity: { state: "answered", messages: notSent } });
    expect(broker.askDialog({ sessionId: "s1", dialogKind: "other", payload: {}, choices: [] }).activity).not.toHaveProperty("messages");
  });
});
