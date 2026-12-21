// Own answers, notes and "Chat about this" over HTTP, through the real hook command and a real test daemon.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hookSocket, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon, TestStream } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { HOOK_SESSION_ID, hookFixtureText, pendingRequestId, printedDecision, seedHookSession } from "../../test/support/hookSession.js";
import { runHook } from "../../test/support/hookRun.js";
import type { HookRun } from "../../test/support/hookRun.js";
import { PREVIEW_QUESTIONS_INPUT, TEA_PREVIEW } from "../../test/support/questions.js";
import { buildHookCommand } from "../agents/claude/hooks/command.js";
import { okResultSchema } from "../contract/schema.js";
import { CHAT_MESSAGE } from "../agents/claude/hooks/hookReply.js";

const HOOK_MAX_SECONDS = 20;
const DRINK = "How should the drink be made?";
const EXTRAS = "Which extras?";
const OWN_EXTRA = "oat drink from the fridge";

let daemon: TestDaemon;
let stream: TestStream;

beforeEach(async () => {
  daemon = await startTestDaemon();
  await seedHookSession(daemon);
  stream = await daemon.openStream();
});

/** The last question activity the stream carried: the answered state is only ever published, the feed lists open requests only. */
const lastQuestion = (): Record<string, unknown> | undefined =>
  stream.events.flatMap((event) => (event.type === "activity" && event.activity.kind === "question" ? [event.activity] : [])).at(-1);

afterEach(async () => {
  await daemon.close();
});

/** The AskUserQuestion hook payload of the committed fixture, with this test's questions. */
function askHook(): Promise<HookRun> {
  const payload = { ...(JSON.parse(hookFixtureText("PermissionRequest-askuserquestion.json")) as object), tool_input: PREVIEW_QUESTIONS_INPUT };
  return runHook(buildHookCommand(hookSocket(daemon), HOOK_MAX_SECONDS), JSON.stringify(payload));
}

const answerPath = (requestId: string): string => `/v1/sessions/${HOOK_SESSION_ID}/answer/${requestId}`;
const chatPath = (requestId: string): string => `/v1/sessions/${HOOK_SESSION_ID}/questions/${requestId}/chat`;

const decisionOf = printedDecision;

/** Fires the question hook, posts the body to the route of the pending request and answers the hook's run. */
async function settle(path: (requestId: string) => string, body?: unknown): Promise<HookRun> {
  const hook = askHook();
  const response = await daemon.call("POST", path(await pendingRequestId(daemon, "question")), body);
  expect(okResultSchema.parse(response.json)).toEqual({ ok: true });
  return hook;
}

describe("answering a question with notes and an own text", () => {
  it("hands Claude the answers and the annotations exactly as the terminal dialog would", async () => {
    const body = { option: "Tea", answers: ["Tea", `Milk, ${OWN_EXTRA}`], notes: ["extra hot", null] };
    const decision = decisionOf(await settle(answerPath, body));
    expect(decision).toEqual({
      behavior: "allow",
      updatedInput: {
        questions: PREVIEW_QUESTIONS_INPUT.questions,
        answers: { [DRINK]: "Tea", [EXTRAS]: `Milk, ${OWN_EXTRA}` },
        annotations: { [DRINK]: { preview: TEA_PREVIEW, notes: "extra hot" } },
      },
    });
    await waitUntil(() => lastQuestion()?.["state"] === "answered");
    expect(lastQuestion()).toMatchObject({ answer: `Tea | Milk, ${OWN_EXTRA}` });
  });

  it("an app of 4.5.0 sending only an option, or an option with answers, works unchanged", async () => {
    const single = decisionOf(await settle(answerPath, { option: "Coffee" })) as { updatedInput: Record<string, unknown> };
    expect(single.updatedInput["answers"]).toEqual({ [DRINK]: "Coffee" });
    expect(single.updatedInput).not.toHaveProperty("annotations");
    const several = decisionOf(await settle(answerPath, { option: "Coffee", answers: ["Coffee", "Sugar"] })) as { updatedInput: Record<string, unknown> };
    expect(several.updatedInput["answers"]).toEqual({ [DRINK]: "Coffee", [EXTRAS]: "Sugar" });
    expect(several.updatedInput).not.toHaveProperty("annotations");
  });

  it("refuses notes of the wrong length with 400 and keeps the question open", async () => {
    const hook = askHook();
    const requestId = await pendingRequestId(daemon, "question");
    const response = await daemon.call("POST", answerPath(requestId), { option: "Tea", answers: ["Tea", "Milk"], notes: ["one"] });
    expect(response).toMatchObject({ status: 400, json: { error: { code: "invalid_request" } } });
    await daemon.call("POST", answerPath(requestId), { option: "Tea" });
    expect(decisionOf(await hook)["behavior"]).toBe("allow");
  });
});

describe("chat about this", () => {
  it("denies the tool call with the chat message", async () => {
    const decision = decisionOf(await settle(chatPath));
    expect(decision).toEqual({ behavior: "deny", message: CHAT_MESSAGE });
    await waitUntil(() => lastQuestion()?.["state"] === "answered");
    expect(lastQuestion()).toMatchObject({ answer: "Chat about this" });
  });

  it("adds what the user said", async () => {
    const decision = decisionOf(await settle(chatPath, { message: "what does it cost?" }));
    expect(decision).toEqual({ behavior: "deny", message: `${CHAT_MESSAGE} The user says: what does it cost?` });
  });

  it("answers 404 for an unknown request and 400 for a body that is not a chat request", async () => {
    expect((await daemon.call("POST", chatPath("nope"), {})).status).toBe(404);
    const hook = askHook();
    const requestId = await pendingRequestId(daemon, "question");
    expect((await daemon.call("POST", chatPath(requestId), { message: "" })).status).toBe(400);
    await daemon.call("POST", chatPath(requestId));
    expect(decisionOf(await hook)["behavior"]).toBe("deny");
  });
});

describe("chat about a question that waits at the terminal", () => {
  it("answers 409 conflict with a plain reason when that terminal cannot be reached (#143: a reachable one gets Escape)", async () => {
    await daemon.close();
    daemon = await startTestDaemon({ permissionTimeoutSeconds: 1 });
    await seedHookSession(daemon);
    expect(await askHook()).toMatchObject({ code: 0, stdout: "" });
    await waitUntil(() => daemon.services.activity(HOOK_SESSION_ID, {}).items.some((item) => item.kind === "question" && item.state === "terminal"));
    const requestId = daemon.services.activity(HOOK_SESSION_ID, {}).items.flatMap((entry) => (entry.kind === "question" ? [entry.requestId] : []))[0] ?? "";
    const response = await daemon.call("POST", chatPath(requestId), { message: "hi" });
    expect(response).toMatchObject({ status: 409, json: { error: { code: "conflict" } } });
    expect(JSON.stringify(response.json)).toContain("cannot be typed into: tap Fix it to take the chat over");
  });
});
