import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../../../test/support/daemon.js";
import type { TestDaemon } from "../../../../test/support/daemon.js";
import { waitUntil } from "../../../../test/support/env.js";
import { startInbox } from "../../../../test/support/inboxServer.js";
import type { InboxServer } from "../../../../test/support/inboxServer.js";
import { seedSession } from "../../../../test/support/terminalRig.js";

// So slow that only the poll after a delivery can explain a status that is already current.
const SLOW_REGISTRY_POLL_MS = 5_000;

let daemon: TestDaemon;
let inbox: InboxServer;

beforeEach(async () => {
  inbox = await startInbox(true, null);
  daemon = await startTestDaemon({ intervals: { registryPollMs: SLOW_REGISTRY_POLL_MS } });
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
});

describe("a delivered message", () => {
  it("shows the session as working in the same response cycle, long before the next registry tick", async () => {
    const { id } = await seedSession(daemon, inbox);
    await waitUntil(() => daemon.services.sessions().find((session) => session.id === id)?.status === "idle");
    daemon.home.addRegistry({ fixture: "busy", sessionId: id, pid: daemon.services.sessions().find((session) => session.id === id)?.pid ?? 0, overrides: { messagingSocketPath: inbox.socketPath } });
    expect(daemon.services.sessions().find((session) => session.id === id)?.status).toBe("idle");
    const response = await daemon.call("POST", `/v1/sessions/${id}/message`, { text: "hello" });
    expect(response.status).toBe(200);
    expect(daemon.services.sessions().find((session) => session.id === id)?.status).toBe("working");
  });
});
