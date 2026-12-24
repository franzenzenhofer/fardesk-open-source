// The hub config every hub test starts from: one linked peer, one that never answers, one without a token.
import { TEST_TOKEN } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { waitUntil } from "./env.js";
import { freePort } from "./ports.js";

export async function hubConfig(peerUrl: string): Promise<Record<string, unknown>> {
  const dead = await freePort();
  return {
    name: "hub-box",
    hub: { enabled: true, probeMs: 200 },
    peers: [{ name: "Peer A", url: peerUrl }, { name: "dead", url: `http://127.0.0.1:${dead}` }, { name: "unlinked", url: peerUrl }],
    coordinator: { peerTokens: { "Peer A": TEST_TOKEN, dead: TEST_TOKEN } },
  };
}

/** One idle session on a peer, once the peer lists it. */
export async function addIdleSession(peer: TestDaemon): Promise<string> {
  const { sessionId } = peer.home.addTranscript({ fixture: "01-simple-session" });
  peer.home.addRegistry({ fixture: "idle", sessionId });
  await waitUntil(() => peer.services.sessions().some((session) => session.id === sessionId));
  return sessionId;
}
