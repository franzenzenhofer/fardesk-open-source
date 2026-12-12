// The relay side of one daemon: which paired phones get their pushes through the relay, and the end of such a registration.
import type { PushRelayRequest } from "../contract/schema.js";
import type { Logger } from "../core/log.js";
import { createRelayClient } from "./relayClient.js";
import type { RelayClient } from "./relayClient.js";
import type { RelayChannel } from "./relayDelivery.js";
import { createRelayDeviceStore } from "./relayStore.js";
import type { RelayDevice } from "./relayStore.js";

export type RelayPush = {
  channel: RelayChannel;
  /** Registers the relay registration of this paired device (the same relay id replaces the earlier entry). */
  register(deviceId: string, request: PushRelayRequest): void;
  /** Forgets the registration with this relay id and unregisters it at the relay. Resolves when the relay answered or failed. With `ownerDeviceId` only that device's own registration goes (SEC-13). */
  forgetRelay(relayId: string, ownerDeviceId?: string): Promise<void>;
  /** Forgets every registration this paired device handed over (revoke, logout) and unregisters them at the relay. */
  forgetDevice(deviceId: string): Promise<void>;
};

export type RelayPushOptions = { path: string; now: () => Date; log: Logger; client?: RelayClient };

export function createRelayPush(options: RelayPushOptions): RelayPush {
  const client = options.client ?? createRelayClient();
  const devices = createRelayDeviceStore(options.path, options.now);
  const forgetWhere = async (matches: (device: RelayDevice) => boolean): Promise<void> => {
    await Promise.all(
      devices.removeWhere(matches).map(async (entry) => {
        try {
          await client.unregister(entry);
        } catch (error) {
          options.log.warn("push_relay_unregister_failed", { error: String(error) });
        }
      }),
    );
  };
  return {
    channel: { devices, client },
    register: (deviceId, request): void => { devices.upsert(deviceId, request); },
    forgetRelay: async (relayId, ownerDeviceId) => forgetWhere((entry) => entry.relayId === relayId && (ownerDeviceId === undefined || entry.deviceId === ownerDeviceId)),
    forgetDevice: async (deviceId) => forgetWhere((entry) => entry.deviceId === deviceId),
  };
}
