// Ticket 249: a request row names the tool call it was asked for (`toolUseId`), so the app can drop the settled request
// row once the transcript row of that call (whose id is the tool call's id) is in the chat: one row per request.
import { describe, expect, it } from "vitest";
import type { StreamEvent } from "../contract/schema.js";
import type { FinishedToolCall } from "../agents/claude/transcript/index.js";
import { ask, bash, BROKER_NOW as NOW, setupBroker } from "../../test/support/brokerSetup.js";

const QUESTION_INPUT = { questions: [{ question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }] }] };
const PLAN_INPUT = { plan: "# Plan\nDo it." };

const finished = (id: string, tool: string, input: Record<string, unknown>): FinishedToolCall => ({ id, tool, input, startedAt: NOW.toISOString() });

const lastActivity = (events: StreamEvent[]): unknown => events.filter((event) => event.type === "activity").at(-1)?.activity;

describe("a request names its tool call (toolUseId)", () => {
  it("a request of a chat the daemon runs carries the tool call id Claude Code asked with", () => {
    const { broker } = setupBroker(60_000);
    const handle = broker.ask({ ...bash("ls"), toolUseId: "toolu_owned" });
    expect(handle.activity).toMatchObject({ kind: "permission", toolUseId: "toolu_owned" });
    broker.close();
  });

  it("an answered question learns its tool call when the call finishes, and is sent again with it", async () => {
    const { broker, events } = setupBroker(60_000);
    const { requestId, answer } = broker.ask(ask(QUESTION_INPUT));
    broker.answer("s1", requestId, "Tea");
    await answer;
    broker.toolFinished("s1", finished("toolu_q", "AskUserQuestion", QUESTION_INPUT));
    expect(lastActivity(events)).toMatchObject({ id: `req-${requestId}`, state: "answered", answer: "Tea", toolUseId: "toolu_q" });
  });

  it("an allowed permission learns its tool call", async () => {
    const { broker, events } = setupBroker(60_000);
    const { requestId, answer } = broker.ask(bash("ls"));
    broker.decide("s1", requestId, "allow");
    await answer;
    broker.toolFinished("s1", finished("toolu_ls", "Bash", { command: "ls" }));
    expect(lastActivity(events)).toMatchObject({ id: `req-${requestId}`, kind: "permission", state: "allowed", toolUseId: "toolu_ls" });
  });

  it("an approved plan learns its tool call", async () => {
    const { broker, events } = setupBroker(60_000);
    const { requestId, answer } = broker.ask({ sessionId: "s1", toolName: "ExitPlanMode", toolInput: PLAN_INPUT, cwd: "/work" });
    broker.decide("s1", requestId, "allow");
    await answer;
    broker.toolFinished("s1", finished("toolu_plan", "ExitPlanMode", PLAN_INPUT));
    expect(lastActivity(events)).toMatchObject({ id: `req-${requestId}`, state: "allowed", toolUseId: "toolu_plan" });
  });

  it("a request answered at the computer ends with its tool call named, in one event", () => {
    const { broker, events } = setupBroker(60_000);
    const { requestId } = broker.ask(bash("ls"));
    const before = events.length;
    broker.toolFinished("s1", finished("toolu_ls", "Bash", { command: "ls" }));
    expect(events.length).toBe(before + 1);
    expect(lastActivity(events)).toMatchObject({ id: `req-${requestId}`, state: "expired", toolUseId: "toolu_ls" });
  });

  it("another tool call names nothing and sends nothing", async () => {
    const { broker, events } = setupBroker(60_000);
    const { requestId, answer } = broker.ask(bash("ls"));
    broker.decide("s1", requestId, "allow");
    await answer;
    const before = events.length;
    broker.toolFinished("s1", finished("toolu_other", "Bash", { command: "pwd" }));
    expect(events.length).toBe(before);
    expect(broker.activities("s1")[0]).not.toHaveProperty("toolUseId");
  });
});
