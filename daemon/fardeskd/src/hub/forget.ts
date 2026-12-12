// A revoke (or logout) on the hub reaches every member: each one forgets the relay registrations and APNs tokens that
// device handed over through the hub (SEC-03). A member that is offline or fails is kept pending and told when it is back;
// one that refuses is logged. Never fatal for the revoke. What the hub still keeps from such a device for an away member is dropped.
import type { RetiredDevice } from "../auth/service.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { deviceDeliveryKey } from "./devices.js";
import type { FanOut } from "./fanOut.js";
import type { Hub } from "./hub.js";

export const FORGET_PATH = "/v1/push/forget";
const NOT_FORWARDED = "hub_revoke_not_forwarded";
const KEPT_DROPPED = "hub_kept_messages_of_retired_device_dropped";
const KEPT_NOT_DROPPED = "hub_kept_messages_of_retired_device_not_dropped";

/**
 * Tells every member of `fanOut` that these devices are gone. A registration of one of them that still waits for a member
 * is dropped first, so it cannot reach the member after the forget; one already on its way goes before the forget.
 */
export async function forgetDevices(fanOut: FanOut, retired: RetiredDevice[], log: Logger): Promise<void> {
  if (retired.length === 0) return;
  const deviceIds = retired.map((device) => device.id);
  const apnsTokens = retired.flatMap((device) => (device.apnsToken === null ? [] : [device.apnsToken]));
  const body = JSON.stringify({ deviceIds, apnsTokens });
  for (const deviceId of deviceIds) fanOut.withdraw(deviceDeliveryKey(deviceId));
  await fanOut.toMembers({ key: `forget:${deviceIds.join(",")}`, label: NOT_FORWARDED, path: FORGET_PATH, headers: { "content-type": "application/json" }, body }, log);
}

/**
 * A message the hub keeps for an away member from a device that is now gone is never handed over (DHP-4): it is dropped
 * before anything else. A failed write is logged, not thrown: the revoke itself stands.
 */
function dropKeptMessages(hub: Hub, retired: RetiredDevice[], log: Logger): void {
  try {
    const dropped = hub.held.dropDevices(retired.map((device) => device.id));
    if (dropped > 0) log.info(KEPT_DROPPED, { count: dropped });
  } catch (error) {
    log.error(KEPT_NOT_DROPPED, { reason: String(error) });
  }
}

/** Drops what the hub keeps from these devices and tells every member that they are gone. */
export async function forgetOnPeers(hub: Hub, retired: RetiredDevice[], log: Logger = createLogger(stderrSink, () => new Date())): Promise<void> {
  if (retired.length > 0) dropKeptMessages(hub, retired, log);
  await forgetDevices(hub.fanOut, retired, log);
}
