// The hub's fan-out to members, against a real HTTP member and the real peer monitor: what an offline member missed is
// kept in the state file and sent when the member turns online; a member that refuses for good gets it once.
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir, sleep, waitUntil } from "../../test/support/env.js";
import { fakeMember, watchMember } from "../../test/support/fakeMember.js";
import { createLogger } from "../core/log.js";
import { createFanOut, KEPT_DELIVERED } from "./fanOut.js";
import { forgetDevices } from "./forget.js";
import { PEER_BACK } from "./presence.js";
import type { FanOut } from "./fanOut.js";
import type { PeerMonitor } from "./monitor.js";
import { MAX_PENDING_PER_MEMBER, createPendingDeliveries } from "./pendingDeliveries.js";
import type { Delivery } from "./pendingDeliveries.js";

const MEMBER = "Member";
const closeAfter: FanOut[] = [];

afterEach(() => {
  for (const fan of closeAfter.splice(0)) fan.close();
});
const REGISTER: Delivery = { key: "device:phone", label: "hub_device_not_forwarded", path: "/v1/devices", headers: { "content-type": "application/json", "x-test": "phone" }, body: "{\"name\":\"Phone\"}" };
const FORGET: Delivery = { key: "forget:phone", label: "hub_revoke_not_forwarded", path: "/v1/push/forget", headers: { "content-type": "application/json" }, body: "{\"deviceIds\":[\"phone\"],\"apnsTokens\":[]}" };

/** The device REGISTER and FORGET are about. */
const PHONE = { id: "phone", apnsToken: null };
const silent = createLogger(() => undefined, (): Date => new Date());
/** The retry while the member answers, short for the tests. */
const RETRY_MS = 50;

/** The hub side as createHub wires it: a monitor whose online turn replays what is kept, over the given state file. */
function hubSide(url: string, file: string, lines: string[]): { fan: FanOut; monitor: PeerMonitor } {
  const log = createLogger((line) => { lines.push(line); }, (): Date => new Date());
  const holder: { fan: FanOut | null } = { fan: null };
  const monitor = watchMember(MEMBER, url, log, () => { void holder.fan?.replay(MEMBER); });
  const fan = createFanOut({ members: () => [MEMBER], peer: () => monitor, pending: createPendingDeliveries(file), log, retryMs: RETRY_MS });
  closeAfter.push(fan);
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

  it("tries a kept delivery again while the member stays online, and counts 408 and 429 as try later", async () => {
    const file = join(makeTempDir(), "hub-pending.json");
    const target = await fakeMember({ status: 200, answers: [{ status: 500 }, { status: 429 }, { status: 408 }] });
    const side = hubSide(target.url, file, []);
    await waitUntil(() => side.monitor.status().online);
    await side.fan.toMembers(FORGET);
    await waitUntil(() => target.received.length === 4);
    expect(target.received.map((entry) => entry.status)).toEqual([500, 429, 408, 200]);
    await waitUntil(() => createPendingDeliveries(file).list(MEMBER).length === 0);
  });

  it("keeps a newer delivery with the same key while the older one is still on its way to the member", async () => {
    const file = join(makeTempDir(), "hub-pending.json");
    const target = await fakeMember({ status: 200, away: true, answers: [{ status: 200, delayMs: 1000 }, { status: 503 }] });
    const side = hubSide(target.url, file, []);
    await side.fan.toMembers(REGISTER);
    await target.listen();
    await waitUntil(() => target.received.length === 1);
    const newer = { ...REGISTER, body: "{\"name\":\"Phone 2\"}" };
    await side.fan.toMembers(newer);
    await waitUntil(() => target.received.some((entry) => entry.body === newer.body && entry.status === 200));
    await waitUntil(() => createPendingDeliveries(file).list(MEMBER).length === 0);
  });

  it("stays up when the sent delivery cannot be taken off the file, and takes it off once writes work (#512)", async () => {
    const folder = makeTempDir();
    const file = join(folder, "hub-pending.json");
    createPendingDeliveries(file).add(MEMBER, FORGET);
    const target = await fakeMember({ status: 200 });
    const lines: string[] = [];
    const log = createLogger((line) => { lines.push(line); }, (): Date => new Date());
    const monitor = watchMember(MEMBER, target.url);
    await waitUntil(() => monitor.status().online);
    const fan = createFanOut({ members: () => [MEMBER], peer: () => monitor, pending: createPendingDeliveries(file), log, retryMs: RETRY_MS });
    closeAfter.push(fan);
    chmodSync(folder, 0o500);
    try {
      await fan.replay(MEMBER);
      expect(createPendingDeliveries(file).list(MEMBER)).toHaveLength(1);
      expect(lines.join("")).toContain("hub_pending_not_recorded");
    } finally {
      chmodSync(folder, 0o700);
    }
    await waitUntil(() => createPendingDeliveries(file).list(MEMBER).length === 0);
  });

  it("sends a revoke only after the registration that is on its way got its answer", async () => {
    const target = await fakeMember({ status: 200, delayMs: 1000 });
    const side = hubSide(target.url, join(makeTempDir(), "hub-pending.json"), []);
    await waitUntil(() => side.monitor.status().online);
    const registering = side.fan.toMembers(REGISTER);
    await waitUntil(() => target.received.length === 1);
    const forgetting = forgetDevices(side.fan, [PHONE], silent);
    await sleep(300);
    expect(target.received).toHaveLength(1);
    await Promise.all([registering, forgetting]);
    await waitUntil(() => target.received.length === 2);
    expect(target.received.map((entry) => entry.path)).toEqual(["/v1/devices", "/v1/push/forget"]);
  });

  it("drops a kept registration of a device that is revoked before its member is back", async () => {
    const file = join(makeTempDir(), "hub-pending.json");
    const target = await fakeMember({ status: 200, away: true });
    const side = hubSide(target.url, file, []);
    await side.fan.toMembers(REGISTER);
    await forgetDevices(side.fan, [PHONE], silent);
    await target.listen();
    await waitUntil(() => createPendingDeliveries(file).list(MEMBER).length === 0);
    expect(target.received.map((entry) => entry.path)).toEqual(["/v1/push/forget"]);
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
