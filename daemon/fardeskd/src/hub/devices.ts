// A phone in hub mode registers its APNs token at the hub only; every peer pushes for its own sessions, so the hub passes it on.
import type { DeviceRequest } from "../contract/schema.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { ACTING_DEVICE_HEADER } from "../server/context.js";
import type { RouteHooks } from "../server/routes.js";
import type { Hub } from "./hub.js";
import { assertNameFree } from "../service/machineNames.js";
import { HUB_FEATURES } from "../contract/features.js";

export const DEVICES_PATH = "/v1/devices";
const NOT_FORWARDED = "hub_device_not_forwarded";

/** The key a device's registration is kept under for a member that cannot take it now (one per device: a newer one replaces it). */
export const deviceDeliveryKey = (deviceId: string): string => `device:${deviceId}`;

/** Registers the device on every linked peer, all at once. A peer that cannot take it now is logged and gets it when it is back; it never fails the hub's own registration. */
export async function registerOnPeers(hub: Hub, request: DeviceRequest, deviceId: string, log: Logger): Promise<void> {
  const headers = { "content-type": "application/json", [ACTING_DEVICE_HEADER]: deviceId };
  await hub.fanOut.toMembers({ key: deviceDeliveryKey(deviceId), label: NOT_FORWARDED, path: DEVICES_PATH, headers, body: JSON.stringify(request) }, log);
}

export function hubRouteHooks(hub: Hub): RouteHooks {
  const log = createLogger(stderrSink, () => new Date());
  return { deviceRegistered: async (request, deviceId) => registerOnPeers(hub, request, deviceId, log), checkMachineName: (name): void => { assertNameFree(name, hub.name, hub.state().machines); }, hubFeatures: HUB_FEATURES };
}
