// The Coordinator's row of a chat (#260): a wait at the computer the owner dismissed says so, so the Coordinator does not
// count it among the chats that need him; every other row has no such key.
import { describe, expect, it } from "vitest";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import type { SessionSummary } from "../contract/schema.js";
import { sessionRow } from "./backend.js";

function fixture(name: string): SessionSummary {
  const session = sessionSummaryFixtures[name];
  if (session === undefined) throw new Error(`no session fixture ${name}`);
  return session;
}

describe("a coordinator row", () => {
  it("says dismissed only for a wait at the computer the owner dismissed", () => {
    expect(sessionRow("Studio", fixture("waitingTerminalDismissed"))).toMatchObject({ status: "waiting", waitingFor: "terminal", dismissed: true });
    expect(sessionRow("Studio", fixture("waitingTerminal"))).not.toHaveProperty("dismissed");
    expect(sessionRow("Studio", fixture("working"))).not.toHaveProperty("dismissed");
  });
});
