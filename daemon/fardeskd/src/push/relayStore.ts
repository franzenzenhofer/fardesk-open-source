// The phones that get their pushes through the relay. One entry per relay registration (a phone makes one per computer);
// `deviceId` is the paired device (or the hub's master identity) that handed it over, so a revoke can find it.
import { z } from "zod";
import { pushRelayRequestSchema } from "../contract/schema.js";
import type { PushRelayRequest } from "../contract/schema.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";

export const RELAY_DEVICES_FILE = "push-relay.json";

const entrySchema = pushRelayRequestSchema.extend({ deviceId: z.string().min(1), registeredAt: z.iso.datetime() });
const fileSchema = z.strictObject({ devices: z.array(entrySchema) });

export type RelayDevice = z.infer<typeof entrySchema>;

export type RelayDeviceStore = {
  list(): RelayDevice[];
  /** Adds the registration, or replaces the one with the same relay id. */
  upsert(deviceId: string, request: PushRelayRequest): void;
  /** Removes the registrations for which `matches` is true and returns them. */
  removeWhere(matches: (device: RelayDevice) => boolean): RelayDevice[];
};

const read = (path: string): RelayDevice[] => readJsonState(path, fileSchema, "push relay devices", { devices: [] }).devices;

export function createRelayDeviceStore(path: string, now: () => Date): RelayDeviceStore {
  return {
    list: (): RelayDevice[] => read(path),
    upsert(deviceId, request): void {
      const entry: RelayDevice = { ...request, deviceId, registeredAt: now().toISOString() };
      writeJsonState(path, { devices: [...read(path).filter((existing) => existing.relayId !== request.relayId), entry] });
    },
    removeWhere(matches): RelayDevice[] {
      const devices = read(path);
      const removed = devices.filter(matches);
      if (removed.length > 0) writeJsonState(path, { devices: devices.filter((entry) => !matches(entry)) });
      return removed;
    },
  };
}
