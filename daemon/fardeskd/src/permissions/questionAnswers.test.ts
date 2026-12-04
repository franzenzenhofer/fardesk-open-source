// Own answers, notes and "Chat about this" for AskUserQuestion: the broker states and the replies built from them.
import { describe, expect, it } from "vitest";
import { ask, setupBroker } from "../../test/support/brokerSetup.js";
import { PREVIEW_QUESTIONS_INPUT, TEA_PREVIEW, TWO_QUESTIONS_INPUT } from "../../test/support/questions.js";
import { FardeskError } from "../core/errors.js";
import { CHAT_ANSWER } from "./broker.js";
import type { BrokerAnswer } from "./broker.js";
import { CHAT_MESSAGE, toHookOutput, toSdkResult } from "../agents/claude/hooks/hookReply.js";

const LONG_TIMEOUT_MS = 60_000;
const SHORT_TIMEOUT_MS = 50;
const QUESTION_TEXT = "How should the drink be made?";
const EXTRAS_TEXT = "Which extras?";

const request = (input: unknown): { toolName: string; toolInput: unknown; suggestions: undefined } => ({ toolName: "AskUserQuestion", toolInput: input, suggestions: undefined });
const hook = (decision: Record<string, unknown>): Record<string, unknown> => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } });

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return error instanceof FardeskError ? error.code : "other";
  }
  return "none";
}

describe("broker: own answers and notes", () => {
  it("takes an own text for a multi-select question next to option labels", async () => {
    const { broker } = setupBroker(LONG_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    broker.answer("s1", requestId, "Tea", { answers: ["Tea", "Milk, oat drink from the fridge"] });
    expect(await answer).toEqual({ state: "answered", option: "Tea", answers: ["Tea", "Milk, oat drink from the fridge"] });
  });

  it("carries the notes into the answered state and records the answers on the activity", async () => {
    const { broker, events } = setupBroker(LONG_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    broker.answer("s1", requestId, "Tea", { answers: ["Tea", "Sugar"], notes: ["no leaves", null] });
    expect(await answer).toEqual({ state: "answered", option: "Tea", answers: ["Tea", "Sugar"], notes: ["no leaves", null] });
    expect(events.at(-1)).toMatchObject({ activity: { kind: "question", state: "answered", answer: "Tea | Sugar" } });
  });

  it("refuses notes of the wrong length and empty answers, and keeps the question pending", async () => {
    const { broker } = setupBroker(LONG_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    expect(codeOf(() => { broker.answer("s1", requestId, "Tea", { answers: ["Tea", "Milk"], notes: ["only one"] }); })).toBe("invalid_request");
    expect(codeOf(() => { broker.answer("s1", requestId, "Tea", { notes: ["a", null, "c"] }); })).toBe("invalid_request");
    expect(codeOf(() => { broker.answer("s1", requestId, "Tea", { answers: ["Tea", "  "] }); })).toBe("invalid_request");
    expect(broker.pendingKind("s1")).toBe("question");
    broker.close();
    await answer;
  });

  it("the single option of an older app still answers a request with several questions", async () => {
    const { broker } = setupBroker(LONG_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    broker.answer("s1", requestId, "Tea");
    expect(await answer).toEqual({ state: "answered", option: "Tea" });
  });
});

describe("broker: chat about this", () => {
  it("settles a pending question as chat and ends the activity as answered with the chat text", async () => {
    const { broker, events } = setupBroker(LONG_TIMEOUT_MS);
    const { requestId, answer } = broker.ask(ask(TWO_QUESTIONS_INPUT));
    broker.chat("s1", requestId, "wait, what is in it?");
    expect(await answer).toEqual({ state: "chat", message: "wait, what is in it?" });
    expect(events.at(-1)).toMatchObject({ activity: { kind: "question", state: "answered", answer: CHAT_ANSWER } });
    expect(CHAT_ANSWER).toBe("Chat about this");
  });

  it("works without a message and is refused for a permission, an unknown id and a resolved question", async () => {
    const { broker } = setupBroker(LONG_TIMEOUT_MS);
    const permission = broker.ask({ sessionId: "s1", toolName: "Bash", toolInput: { command: "ls" }, cwd: "/work" });
    const question = broker.ask(ask(TWO_QUESTIONS_INPUT));
    expect(codeOf(() => { broker.chat("s1", permission.requestId); })).toBe("invalid_request");
    expect(codeOf(() => { broker.chat("s1", "nope"); })).toBe("not_found");
    broker.chat("s1", question.requestId);
    expect(await question.answer).toEqual({ state: "chat" });
    expect(codeOf(() => { broker.chat("s1", question.requestId); })).toBe("not_found");
    broker.close();
    await permission.answer;
  });

  it("answers conflict for a question that was handed off to the terminal", async () => {
    const { broker } = setupBroker(SHORT_TIMEOUT_MS);
    const handle = broker.ask(ask(TWO_QUESTIONS_INPUT));
    await handle.answer;
    expect(broker.handedOff("s1", handle.requestId)).not.toBeNull();
    expect(codeOf(() => { broker.chat("s1", handle.requestId, "hello"); })).toBe("conflict");
    broker.close();
  });
});

describe("hook reply: annotations", () => {
  it("adds no annotations key when there is no note and no preview", () => {
    const answer: BrokerAnswer = { state: "answered", option: "Tea", answers: ["Tea", "Milk"] };
    expect(toHookOutput(answer, request(TWO_QUESTIONS_INPUT))).toEqual(
      hook({ behavior: "allow", updatedInput: { questions: TWO_QUESTIONS_INPUT.questions, answers: { "Tea or coffee?": "Tea", "Which extras?": "Milk" } } }),
    );
  });

  it("adds the preview of the chosen option of a single choice", () => {
    const answer: BrokerAnswer = { state: "answered", option: "Tea", answers: ["Tea", "Milk"] };
    const output = toHookOutput(answer, request(PREVIEW_QUESTIONS_INPUT)) as { hookSpecificOutput: { decision: { updatedInput: Record<string, unknown> } } };
    expect(output.hookSpecificOutput.decision.updatedInput["annotations"]).toEqual({ [QUESTION_TEXT]: { preview: TEA_PREVIEW } });
  });

  it("adds notes with the preview, drops blank notes, and never a preview for a multi-select question", () => {
    const answer: BrokerAnswer = { state: "answered", option: "Tea", answers: ["Tea", "Milk"], notes: ["extra hot", "  "] };
    expect(toSdkResult(answer, request(PREVIEW_QUESTIONS_INPUT))).toEqual({
      behavior: "allow",
      updatedInput: {
        questions: PREVIEW_QUESTIONS_INPUT.questions,
        answers: { [QUESTION_TEXT]: "Tea", [EXTRAS_TEXT]: "Milk" },
        annotations: { [QUESTION_TEXT]: { preview: TEA_PREVIEW, notes: "extra hot" } },
      },
    });
  });

  it("an own text for a single choice has no preview, only its note", () => {
    const answer: BrokerAnswer = { state: "answered", option: "Mate", answers: ["Mate", "Sugar"], notes: [null, "a pinch"] };
    const output = toHookOutput(answer, request(PREVIEW_QUESTIONS_INPUT)) as { hookSpecificOutput: { decision: { updatedInput: Record<string, unknown> } } };
    expect(output.hookSpecificOutput.decision.updatedInput["annotations"]).toEqual({ [EXTRAS_TEXT]: { notes: "a pinch" } });
  });
});

describe("hook reply: chat verdict", () => {
  it("denies with the chat message, on the hook path and the SDK path", () => {
    expect(CHAT_MESSAGE).toBe("The user wants to chat about this instead of choosing an option. Do not ask again now; wait for the user's next message.");
    expect(toHookOutput({ state: "chat" }, request(TWO_QUESTIONS_INPUT))).toEqual(hook({ behavior: "deny", message: CHAT_MESSAGE }));
    expect(toSdkResult({ state: "chat" }, request(TWO_QUESTIONS_INPUT))).toEqual({ behavior: "deny", message: CHAT_MESSAGE });
  });

  it("adds what the user said", () => {
    const message = `${CHAT_MESSAGE} The user says: what does it cost?`;
    expect(toHookOutput({ state: "chat", message: "what does it cost?" }, request(TWO_QUESTIONS_INPUT))).toEqual(hook({ behavior: "deny", message }));
    expect(toSdkResult({ state: "chat", message: "what does it cost?" }, request(TWO_QUESTIONS_INPUT))).toEqual({ behavior: "deny", message });
  });
});
