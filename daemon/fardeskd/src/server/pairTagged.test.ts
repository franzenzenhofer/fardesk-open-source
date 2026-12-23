// #584: a tagged computer has no Tailscale login of its own. While `pairing` names nobody, no device can pair with it, so it
// opens no window and shows no code: it says which setting admits a person.
import { afterEach, expect, it } from "vitest";
import { TEST_TOKEN } from "../../test/support/daemon.js";
import { OWNER, SELF_STABLE_ID, TAILNET, callFromNetwork, describeOnNetwork, phoneNode, redeemFromNetwork, startNetworkRig } from "../../test/support/networkNode.js";
import type { NetworkRig } from "../../test/support/networkNode.js";
import { SELF_ADDRESS } from "../../test/support/fakeTailscale.js";
import { readAudit } from "../audit/store.js";
import { pairCodeResultSchema } from "../contract/schema.js";

const OPEN = "/v1/auth/pair-code";
let rig: NetworkRig | null = null;

afterEach(async () => {
  await rig?.daemon.close();
  rig = null;
});

/** This computer as Tailscale shows it, at both of its addresses: the caller of the tests is this computer itself. */
function showSelf({ tailscale, address }: NetworkRig, tags?: string[]): void {
  const self = { name: `studio.${TAILNET}.`, login: OWNER, stableId: SELF_STABLE_ID, ...(tags === undefined ? {} : { tags }) };
  tailscale.setDevice(SELF_ADDRESS, self);
  tailscale.setDevice(address, self);
}

async function start(overrides: Record<string, unknown>, tags?: string[]): Promise<NetworkRig> {
  rig = await startNetworkRig(overrides);
  showSelf(rig, tags);
  return rig;
}

const openings = ({ daemon }: NetworkRig): number => readAudit(daemon.config.stateDir, null).filter(({ event }) => event === "pairing_opened").length;

describeOnNetwork("a pairing window on a tagged computer", () => {
  it("is not opened while nobody can pair, and the answer names the computer and the setting", async () => {
    const started = await start({}, ["tag:server"]);
    const answer = await callFromNetwork(started, "POST", OPEN, TEST_TOKEN);
    expect(answer.status).toBe(403);
    expect(answer.json).toMatchObject({ error: { code: "forbidden", message: expect.stringMatching(/test-mac.*tagged.*pairing\.allowedUsers/) as string } });
    expect(openings(started)).toBe(0);
  });

  it("opens once a login is allowed, and that person's phone pairs", async () => {
    const started = await start({ pairing: { allowedUsers: [OWNER] } }, ["tag:server"]);
    const answer = await callFromNetwork(started, "POST", OPEN, TEST_TOKEN);
    expect(answer.status).toBe(200);
    started.tailscale.setDevice(started.address, phoneNode("node-phone-1"));
    expect((await redeemFromNetwork(started, pairCodeResultSchema.parse(answer.json).code)).status).toBe(200);
  });

  it("opens once a tag is allowed", async () => {
    const started = await start({ pairing: { allowedTags: ["tag:ci"] } }, ["tag:server"]);
    expect((await callFromNetwork(started, "POST", OPEN, TEST_TOKEN)).status).toBe(200);
  });

  it("opens on a computer with a login of its own, also right after its tag was taken away", async () => {
    const started = await start({}, ["tag:server"]);
    expect((await callFromNetwork(started, "POST", OPEN, TEST_TOKEN)).status).toBe(403);
    showSelf(started);
    expect((await callFromNetwork(started, "POST", OPEN, TEST_TOKEN)).status).toBe(200);
  });
});
