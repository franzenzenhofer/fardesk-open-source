// The hub forwards the message body unchanged, so the peer's own duplicate check sees the client's id.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hubConfig } from "../../test/support/hubRig.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { startInbox } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";

let peer: TestDaemon;
let hub: TestDaemon;
let inbox: InboxServer;

beforeEach(async () => {
  peer = await startTestDaemon({ name: "Peer A" });
  hub = await startTestDaemon(await hubConfig(peer.url));
  inbox = await startInbox(false, null);
});

afterEach(async () => {
  await hub.close();
  await peer.close();
  await inbox.close();
});

describe("message through the hub", () => {
  it("passes clientMessageId on to the peer, which drops the repeat", async () => {
    const { sessionId } = peer.home.addTranscript({ fixture: "02-interrupt-denied-bash-error" });
    peer.home.addRegistry({ fixture: "busy", sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "busy" } });
    await waitUntil(() => peer.services.sessions().some((session) => session.id === sessionId));
    const path = `/m/Peer%20A/v1/sessions/${sessionId}/message`;
    let first = await hub.call("POST", path, { text: "go on", clientMessageId: "hub-1" });
    for (let attempt = 0; attempt < 100 && first.status === 503; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      first = await hub.call("POST", path, { text: "go on", clientMessageId: "hub-1" });
    }
    expect(first.status).toBe(200);
    const repeat = await hub.call("POST", path, { text: "go on", clientMessageId: "hub-1" });
    expect(repeat.json).toEqual(first.json);
    expect(inbox.received).toEqual(["go on"]);
  });
});
