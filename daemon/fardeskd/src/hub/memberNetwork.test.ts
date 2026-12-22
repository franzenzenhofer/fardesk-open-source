// A member asks its hub which computers there are: read only, with the admission of the pairing window (memberPair.test.ts).
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { MEMBER_TOKEN, startMemberRig } from "../../test/support/memberRig.js";
import type { MemberRig, MemberRigOptions } from "../../test/support/memberRig.js";
import { hubNetworkSchema, MEMBER_NETWORK_PATH } from "./networkShape.js";

let rig: MemberRig | null = null;
let alone: TestDaemon | null = null;

afterEach(async () => {
  await rig?.close();
  await alone?.close();
  rig = null;
  alone = null;
});

async function start(options: MemberRigOptions = {}): Promise<MemberRig> {
  rig = await startMemberRig(options);
  return rig;
}

describe("GET /v1/hub/member-network", () => {
  it("answers a member with every computer, the hub first, each with its tailnet address and no token or link", async () => {
    const { hub, member } = await start();
    await waitUntil(() => hub.config.peers.length === 2);
    const ask = async (): Promise<unknown> => (await hub.call("GET", MEMBER_NETWORK_PATH, undefined, MEMBER_TOKEN)).json;
    let network = hubNetworkSchema.parse(await ask());
    await waitUntil(async () => {
      network = hubNetworkSchema.parse(await ask());
      return network.machines.some((machine) => machine.name === "Laptop" && machine.online);
    });
    expect(network.hub).toBe("Studio");
    expect(network.machines.map(({ name, hub: isHub, address }) => ({ name, isHub, address }))).toEqual([
      { name: "Studio", isHub: true, address: "127.0.0.1" },
      { name: "Laptop", isHub: false, address: "127.0.0.1" },
      { name: "Box", isHub: false, address: "127.0.0.1" },
    ]);
    expect(network.machines.find((machine) => machine.name === "Box")).toMatchObject({ online: false });
    const raw = JSON.stringify(await ask());
    for (const secret of [MEMBER_TOKEN, hub.config.token, member.url]) expect(raw).not.toContain(secret);
  });

  it("refuses a token the hub does not hold for that computer, and a request without one, in one wording", async () => {
    const { hub } = await start({ hubPeerToken: "w".repeat(48) });
    for (const token of [MEMBER_TOKEN, null]) {
      const answer = await hub.call("GET", MEMBER_NETWORK_PATH, undefined, token);
      expect(answer.status).toBe(403);
      expect(JSON.stringify(answer.json)).toContain("is not a member of this hub");
    }
  });

  it("does not exist on a computer that is no hub", async () => {
    alone = await startTestDaemon();
    expect((await alone.call("GET", MEMBER_NETWORK_PATH)).status).toBe(404);
  });
});
