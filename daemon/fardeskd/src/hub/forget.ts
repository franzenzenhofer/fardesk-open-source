// A revoke (or logout) on the hub reaches every member: each one forgets the relay registrations and APNs tokens that
// device handed over through the hub (SEC-03). A member that is offline or fails is kept pending and told when it is back;
// one that refuses is logged. Never fatal for the revoke.
import type { RetiredDevice } from "../auth/service.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import type { Hub } from "./hub.js";

export const FORGET_PATH = "/v1/push/forget";
const NOT_FORWARDED = "hub_revoke_not_forwarded";

/** Tells every member that these devices are gone. */
export async function forgetOnPeers(hub: Hub, retired: RetiredDevice[], log: Logger = createLogger(stderrSink, () => new Date())): Promise<void> {
  if (retired.length === 0) return;
  const deviceIds = retired.map((device) => device.id);
  const apnsTokens = retired.flatMap((device) => (device.apnsToken === null ? [] : [device.apnsToken]));
  const body = JSON.stringify({ deviceIds, apnsTokens });
  await hub.fanOut.toMembers({ key: `forget:${deviceIds.join(",")}`, label: NOT_FORWARDED, path: FORGET_PATH, headers: { "content-type": "application/json" }, body }, log);
}
