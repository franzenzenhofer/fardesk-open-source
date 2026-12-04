import { z } from "zod";
import { deviceRequestSchema } from "../contract/schema.js";
import type { DeviceRequest } from "../contract/schema.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";

/** `deviceId` is the paired device that registered the token (also through the hub), so a revoke or logout can find it (SEC-03, SEC-13). */
const deviceSchema = deviceRequestSchema.extend({ registeredAt: z.iso.datetime(), deviceId: z.string().min(1).optional() });
const storeFileSchema = z.strictObject({ devices: z.array(deviceSchema) });

export type Device = z.infer<typeof deviceSchema>;

export type DeviceStore = {
  list(): Device[];
  /** Adds the token, or replaces the entry with the same token; `deviceId` names the paired device that handed it over. */
  upsert(device: DeviceRequest, deviceId?: string): void;
  remove(apnsToken: string): void;
  /** Removes every token that this paired device registered, and every token in `apnsTokens`. */
  removeFor(deviceIds: string[], apnsTokens?: string[]): void;
};

const readDevices = (path: string): Device[] => readJsonState(path, storeFileSchema, "device store", { devices: [] }).devices;

export function createDeviceStore(path: string, now: () => Date): DeviceStore {
  return {
    list: (): Device[] => readDevices(path),
    upsert(device, deviceId): void {
      const entry: Device = { ...device, registeredAt: now().toISOString(), ...(deviceId === undefined ? {} : { deviceId }) };
      const devices = readDevices(path);
      const index = devices.findIndex((existing) => existing.apnsToken === device.apnsToken);
      if (index === -1) devices.push(entry);
      else devices[index] = entry;
      writeJsonState(path, { devices });
    },
    remove(apnsToken): void {
      const devices = readDevices(path);
      writeJsonState(path, { devices: devices.filter((existing) => existing.apnsToken !== apnsToken) });
    },
    removeFor(deviceIds, apnsTokens = []): void {
      const devices = readDevices(path);
      const kept = devices.filter((entry) => !apnsTokens.includes(entry.apnsToken) && !(entry.deviceId !== undefined && deviceIds.includes(entry.deviceId)));
      if (kept.length !== devices.length) writeJsonState(path, { devices: kept });
    },
  };
}
