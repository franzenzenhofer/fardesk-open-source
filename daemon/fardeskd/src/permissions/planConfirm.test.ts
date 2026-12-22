// #204: a plan answered from the phone is "confirming" until Claude Code is seen to take the answer. If it does not,
// the plan comes back as waiting at the computer, with its text and choices.
import { describe, expect, it } from "vitest";
import { setupBroker } from "../../test/support/brokerSetup.js";
import { HISTORY_LIMIT } from "./broker.js";
import { EXIT_PLAN_MODE } from "./describe.js";

const PLAN = "# Make tea\n\n1. Boil water.\n2. Pour it.";

function planAsked(fallback: "terminal" | "none" = "terminal"): ReturnType<typeof setupBroker> & { requestId: string } {
  const rig = setupBroker(60_000, false);
  const { requestId } = rig.broker.ask({ sessionId: "s1", toolName: EXIT_PLAN_MODE, toolInput: { plan: PLAN }, cwd: "/work", fallback });
  return { ...rig, requestId };
}

const call = { id: "toolu_1", tool: EXIT_PLAN_MODE, input: { plan: PLAN }, startedAt: "2026-11-15T10:00:00.000Z" };

describe("a plan answered from the phone", () => {
  it("comes back as waiting at the computer, whole, when Claude Code did not take the answer", () => {
    const { broker, events, requestId } = planAsked();
    broker.decide("s1", requestId, "approve_manual");
    expect(broker.activities("s1")[0]).toMatchObject({ state: "allowed" });
    expect(broker.waitsAtTerminal("s1")).toBe(false);
    const reopened = broker.reopenUnconfirmed("s1");
    expect(reopened).toHaveLength(1);
    expect(reopened[0]).toMatchObject({ requestId, kind: "permission", title: "Ready to code?", plan: PLAN, planChoices: ["approve_auto", "approve_manual", "revise"], state: "terminal" });
    expect(reopened[0]).not.toHaveProperty("typable");
    expect(events.at(-1)).toMatchObject({ type: "activity", activity: { requestId, state: "terminal" } });
    expect(broker.waitsAtTerminal("s1")).toBe(true);
    expect(broker.handedOff("s1", requestId)).not.toBeNull();
    expect(broker.reopenUnconfirmed("s1")).toEqual([]);
  });

  it("comes back after a revise as well", () => {
    const { broker, requestId } = planAsked();
    broker.decide("s1", requestId, "revise", "use green tea");
    expect(broker.reopenUnconfirmed("s1")).toMatchObject([{ requestId, state: "terminal" }]);
  });

  it("stays while more requests of its chat settle than the history holds (#524)", () => {
    const { broker, requestId } = planAsked();
    broker.decide("s1", requestId, "approve_manual");
    for (let index = 0; index <= HISTORY_LIMIT; index += 1) {
      const other = broker.ask({ sessionId: "s1", toolName: "Bash", toolInput: { command: `echo ${String(index)}` }, cwd: "/work" });
      broker.decide("s1", other.requestId, "allow");
    }
    expect(broker.activities("s1")).toHaveLength(HISTORY_LIMIT);
    expect(broker.reopenUnconfirmed("s1")).toMatchObject([{ requestId, state: "terminal", planChoices: ["approve_auto", "approve_manual", "revise"] }]);
  });

  it("is confirmed by its tool result in the transcript", () => {
    const { broker, requestId } = planAsked();
    broker.decide("s1", requestId, "approve_manual");
    broker.toolFinished("s1", { ...call, input: { plan: "another plan" } });
    broker.toolFinished("s1", call);
    expect(broker.reopenUnconfirmed("s1")).toEqual([]);
    // Confirmed and done with: its transcript row is the record now, the broker holds nothing of it (#305).
    expect(broker.activities("s1")).toEqual([]);
  });

  it("is confirmed when the session leaves its wait or ends", () => {
    const { broker, requestId } = planAsked();
    broker.decide("s1", requestId, "approve_manual");
    broker.cancelSession("s1");
    expect(broker.reopenUnconfirmed("s1")).toEqual([]);
  });

  it("never comes back in a chat the daemon runs itself (no dialog at the computer), nor for any other permission", () => {
    const owned = planAsked("none");
    owned.broker.decide("s1", owned.requestId, "approve_manual");
    expect(owned.broker.reopenUnconfirmed("s1")).toEqual([]);
    const { broker } = setupBroker(60_000);
    const bash = broker.ask({ sessionId: "s1", toolName: "Bash", toolInput: { command: "ls" }, cwd: "/work" });
    broker.decide("s1", bash.requestId, "allow");
    expect(broker.reopenUnconfirmed("s1")).toEqual([]);
  });
});
