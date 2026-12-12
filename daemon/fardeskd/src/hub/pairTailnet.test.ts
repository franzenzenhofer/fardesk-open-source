// Pairing through a hub: the peer only ever sees the hub's own address, so the hub does not forward a pairing redeem at
// all (F06). The hub listens on every interface and the test calls
// it through this computer's own network address, so the caller is not loopback and the fake tailscale is asked.
import { afterEach, beforeEach, expect, it } from "vitest";
import { openPairWindow, redeem } from "../../test/support/auth.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntilAsync } from "../../test/support/env.js";
import { OWNER, TAILNET, describeOnNetwork, redeemFromNetwork, startNetworkRig } from "../../test/support/networkNode.js";
import type { NetworkRig } from "../../test/support/networkNode.js";
import { loginResultSchema } from "../contract/schema.js";

const PEER_PATH = "/m/Peer%20A/v1/auth/pair";

let peer: TestDaemon;
let hub: NetworkRig;

beforeEach(async () => {
  peer = await startTestDaemon({ name: "Peer A" });
  hub = await startNetworkRig({
    name: "hub-box",
    hub: { enabled: true, probeMs: 200 },
    peers: [{ name: "Peer A", url: peer.url }],
    coordinator: { peerTokens: { "Peer A": TEST_TOKEN } },
  });
  // A hub that never reached the peer fails here with its own words, not later on a wrong status.
  await waitUntilAsync(async () => (await hub.daemon.call("GET", "/m/Peer%20A/v1/machine")).status === 200);
});

afterEach(async () => {
  await hub.daemon.close();
  await peer.close();
});

async function pairThroughHubFromNetwork(code: string): Promise<{ status: number; json: unknown }> {
  return redeemFromNetwork(hub, code, "Test iPhone", PEER_PATH);
}

describeOnNetwork("pairing through the hub from another address (F06)", () => {
  it("is refused for a device of another tailnet user, and the peer never sees the request", async () => {
    hub.tailscale.setDevice(hub.address, { name: `laptop.${TAILNET}.`, login: "guest@example.com" });
    const code = await openPairWindow(peer);
    expect((await pairThroughHubFromNetwork(code)).status).toBe(401);
    // The code was not touched: it still pairs directly on the peer.
    expect((await redeem(peer, code)).status).toBe(200);
  });

  it("is refused for a device of the same tailnet user too: the peer would bind the token to the hub's node", async () => {
    hub.tailscale.setDevice(hub.address, { name: `phone.${TAILNET}.`, login: OWNER });
    const code = await openPairWindow(peer);
    expect((await pairThroughHubFromNetwork(code)).status).toBe(401);
    expect(loginResultSchema.parse((await redeem(peer, code)).json).token).not.toBe(TEST_TOKEN);
  });
});
