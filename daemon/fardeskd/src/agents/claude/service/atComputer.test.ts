import { describe, expect, it } from "vitest";
import { ask, bash, setupBroker } from "../../../../test/support/brokerSetup.js";
import { openRequests } from "./atComputer.js";

const SHORT_TIMEOUT_MS = 30;
const QUESTION_INPUT = { questions: [{ question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }] }] };

describe("openRequests", () => {
  it("lists the requests that wait on the phone or at the computer, not the answered ones", async () => {
    const { broker } = setupBroker(SHORT_TIMEOUT_MS);
    const handedOff = broker.ask(ask(QUESTION_INPUT));
    await handedOff.answer;
    const answered = broker.ask(bash("ls"));
    broker.decide("s1", answered.requestId, "allow");
    await answered.answer;
    const pending = broker.ask(bash("pwd"));
    const open = openRequests(broker, "s1").map((activity) => ("requestId" in activity && "state" in activity ? [activity.requestId, activity.state] : [activity.id]));
    expect(open).toEqual([[handedOff.requestId, "terminal"], [pending.requestId, "pending"]]);
    expect(openRequests(broker, "s2")).toEqual([]);
    broker.decide("s1", pending.requestId, "deny");
    await pending.answer;
  });
});
