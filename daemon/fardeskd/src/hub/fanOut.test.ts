// The hub's fan-out to members, against a real HTTP member and the real peer monitor: what an offline member missed is
// kept in the state file and sent when the member turns online; a member that refuses for good gets it once.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { fakeMember, watchMember } from "../../test/support/fakeMember.js";
import { createLogger } from "../core/log.js";
import { createFanOut, KEPT_DELIVERED } from "./fanOut.js";
import { PEER_BACK } from "./presence.js";
import type { FanOut } from "./fanOut.js";
import type { PeerMonitor } from "./monitor.js";
import { MAX_PENDING_PER_MEMBER, createPendingDeliveries } from "./pendingDeliveries.js";
import type { Delivery } from "./pendingDeliveries.js";

const MEMBER = "Member";
const REGISTER: Delivery = { key: "device:phone", label: "hub_device_not_forwarded", path: "/v1/devices", headers: { "content-type": "application/json", "x-test": "phone" }, body: "{\"name\":\"Phone\"}" };
const FORGET: Delivery = { key: "forget:phone", label: "hub_revoke_not_forwarded", path: "/v1/push/forget", headers: { "content-type": "application/json" }, body: "{\"deviceIds\":[\"phone\"],\"apnsTokens\":[]}" };

/** The hub side as createHub wires it: a monitor whose online turn replays what is kept, over the given state file. */
function hubSide(url: string, file: string, lines: string[]): { fan: FanOut; monitor: PeerMonitor } {
  const log = createLogger((line) => { lines.push(line); }, (): Date => new Date());
  const holder: { fan: FanOut | null } = { fan: null };
  const monitor = watchMember(MEMBER, url, log, () => { void holder.fan?.replay(MEMBER); });
  const fan = createFanOut({ members: () => [MEMBER], peer: () => monitor, pending: createPendingDeliveries(file), log });
  holder.fan = fan;
  return { fan, monitor };
}

describe("fan-out to members", () => {
  it("keeps what an offline member missed, over a hub restart, and sends it oldest first when the member is back", async () => {
    const file = join(makeTempDir(), "hub-pending.json");
    const lines: string[] = [];
    const target = await fakeMember({ status: 200, away: true });
    const before = hubSide(target.url, file, lines);
    await before.fan.toMembers(REGISTER);
    await before.fan.toMembers(FORGET);
    expect(target.received).toEqual([]);
    const notForwarded = lines.map((line) => JSON.parse(line) as { level: string; msg: string }).filter((line) => line.msg === "hub_device_not_forwarded");
    expect(notForwarded).toEqual([expect.objectContaining({ level: "info", reason: "offline, kept for later" })]);
    before.monitor.close();
    const after = hubSide(target.url, file, lines);
    expect(after.monitor.status().online).toBe(false);
    await target.listen();
    await waitUntil(() => target.received.length === 2);
    expect(target.received.map((entry) => entry.path)).toEqual(["/v1/devices", "/v1/push/forget"]);
    expect(target.received[0]).toMatchObject({ body: REGISTER.body, header: "phone" });
    await waitUntil(() => createPendingDeliveries(file).list(MEMBER).length === 0);
    await waitUntil(() => lines.filter((line) => line.includes(KEPT_DELIVERED)).length === 2);
    expect(lines.join("")).toContain(PEER_BACK);
  });

  it("sends to an online member at once, and drops a delivery the member refuses for good after logging it", async () => {
    const file = join(makeTempDir(), "hub-pending.json");
    const lines: string[] = [];
    const target = await fakeMember({ status: 404 });
    const side = hubSide(target.url, file, lines);
    await waitUntil(() => side.monitor.status().online);
    await side.fan.toMembers(FORGET);
    expect(target.received).toHaveLength(1);
    expect(lines.join("")).toContain("HTTP 404");
    expect(createPendingDeliveries(file).list(MEMBER)).toEqual([]);
  });
});

describe("pending deliveries", () => {
  it("replaces a delivery with the same key, and gives way to the newest when a member stays away", () => {
    const file = join(makeTempDir(), "pending.json");
    const pending = createPendingDeliveries(file);
    pending.add(MEMBER, { ...REGISTER, body: "old" });
    pending.add(MEMBER, { ...REGISTER, body: "new" });
    expect(createPendingDeliveries(file).list(MEMBER).map((entry) => entry.body)).toEqual(["new"]);
    for (let index = 0; index < MAX_PENDING_PER_MEMBER; index += 1) pending.add(MEMBER, { ...FORGET, key: `forget:${index}` });
    const kept = createPendingDeliveries(file).list(MEMBER);
    expect(kept).toHaveLength(MAX_PENDING_PER_MEMBER);
    expect(kept.some((entry) => entry.key === REGISTER.key)).toBe(false);
  });
});
