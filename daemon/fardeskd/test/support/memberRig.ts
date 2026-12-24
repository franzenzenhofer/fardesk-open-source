// A member and its hub, two real daemons on loopback that name each other's address: what `fardeskd network` runs on.
import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { freePort } from "./ports.js";

export const MEMBER_TOKEN = "m".repeat(48);
const TAILNET_HUB = "100.64.0.1";

export type MemberRig = { member: TestDaemon; hub: TestDaemon; close(): Promise<void> };
/** `hubPeerToken`: the token the hub holds for the member (default: the right one). `memberHubUrl`: where the member looks for the hub (default: the hub). */
export type MemberRigOptions = { hubPeerToken?: string; memberHubUrl?: string };

/** Both ports are chosen first, because each daemon's config names the other one's address. */
export async function startMemberRig(options: MemberRigOptions = {}): Promise<MemberRig> {
  const [memberPort, hubPort] = [await freePort(), await freePort()];
  const member = await startTestDaemon({
    bind: { address: "127.0.0.1", port: memberPort }, name: "Laptop", token: MEMBER_TOKEN,
    hubAddress: TAILNET_HUB, hubUrl: options.memberHubUrl ?? `http://127.0.0.1:${hubPort}`,
  });
  const hub = await startTestDaemon({
    bind: { address: "127.0.0.1", port: hubPort }, name: "Studio",
    hub: { enabled: true, probeMs: 200 },
    peers: [{ name: "Laptop", url: member.url }, { name: "Box", url: `http://127.0.0.1:${await freePort()}` }],
    coordinator: { peerTokens: { Laptop: options.hubPeerToken ?? MEMBER_TOKEN, Box: "b".repeat(48) } },
  });
  return { member, hub, close: async (): Promise<void> => { await hub.close(); await member.close(); } };
}
