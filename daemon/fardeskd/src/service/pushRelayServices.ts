import { FardeskError } from "../core/errors.js";
import type { SendersGone } from "./coldMessages.js";
import type { Core } from "./core.js";
import type { Services } from "./types.js";

/**
 * The relay registrations of the phones: accepted only while this machine pushes through the relay.
 * `gone`: told of the devices the hub says were revoked, so their messages held for the cold question are dropped (L-6). */
export function pushRelayServices({ relay, pushMode, devices }: Pick<Core, "relay" | "pushMode" | "devices">, gone?: Pick<SendersGone, "tell">): Pick<Services, "registerPushRelay" | "forgetPushRelay" | "forgetPushOf"> {
  return {
    registerPushRelay(deviceId, request): void {
      if (pushMode !== "relay") throw new FardeskError("conflict", `this machine pushes in mode "${pushMode}", not through the relay`);
      relay.register(deviceId, request);
    },
    async forgetPushRelay(relayId, callerDeviceId): Promise<void> {
      const entry = relay.channel.devices.list().find((candidate) => candidate.relayId === relayId);
      if (callerDeviceId !== undefined && entry !== undefined && entry.deviceId !== callerDeviceId) {
        throw new FardeskError("forbidden", "this relay registration belongs to another device");
      }
      await relay.forgetRelay(relayId, callerDeviceId);
    },
    async forgetPushOf(deviceIds, apnsTokens): Promise<void> {
      devices.removeFor(deviceIds, apnsTokens);
      gone?.tell(deviceIds);
      await Promise.all(deviceIds.map(async (deviceId) => relay.forgetDevice(deviceId)));
    },
  };
}
