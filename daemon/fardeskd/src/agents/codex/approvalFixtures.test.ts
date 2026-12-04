// The contract fixtures of what Codex asks (`permissionCodexCommand`, `permissionCodexFileChange`, `questionCodex`) are
// exactly the rows the adapter builds from the recorded exchanges: the app's decode tests of those fixtures are then
// tests of what the phone really gets.
import { describe, expect, it } from "vitest";
import { createReplay, recording } from "../../../test/support/appServerReplay.js";
import { waitUntil } from "../../../test/support/env.js";
import { agentRequestActivityFixtures } from "../../contract/fixturesActivity.js";
import { activitySchema } from "../../contract/schema.js";
import { createBus } from "../../core/bus.js";
import { createLogger } from "../../core/log.js";
import { createBroker } from "../../permissions/broker.js";
import { startServerTurn } from "./serverTurn.js";

const CASES = [
  ["escalate", "permissionCodexCommand"],
  ["file-change", "permissionCodexFileChange"],
  ["question", "questionCodex"],
] as const;

describe("the contract fixtures of a Codex request", () => {
  it.each(CASES)("the %s recording gives the %s row", async (name, fixtureName) => {
    const fixture = activitySchema.parse(agentRequestActivityFixtures[fixtureName]);
    const requestId = "requestId" in fixture ? fixture.requestId : "";
    const broker = createBroker({ timeoutMs: 60_000, bus: createBus(), now: () => new Date(fixture.ts), newId: () => requestId, allowBypass: false });
    const job = { command: "codex", cwd: "/Users/dev/work/demo", env: {}, prompt: "made-up prompt", sessionId: null, model: null, sandbox: "read-only" };
    const turn = startServerTurn({ spawn: createReplay(recording(name)).spawn, requests: broker, log: createLogger(() => undefined, () => new Date()) }, job);
    const id = await turn.thread();
    await waitUntil(() => broker.pendingKind(id) !== null);
    expect(broker.activities(id)).toEqual([fixture]);
    await turn.stop(100);
  });
});
