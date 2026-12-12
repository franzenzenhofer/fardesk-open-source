// Pairing, device tokens and the devices of a machine. Re-exported by contract/schema.ts.
import { z } from "zod";
import { NAME_MAX_LENGTH } from "./label.js";
import { machineSchema } from "./machine.js";
import { isoTimestamp } from "./states.js";
import { CONTRACT_VERSION } from "./version.js";

/** What the QR code and the fardesk://pair link carry: a one-time code (valid 2 minutes), never the master token. */
export const pairingPayloadSchema = z.object({
  v: z.literal(CONTRACT_VERSION),
  name: z.string().min(1),
  url: z.url({ protocol: /^http$/ }),
  code: z.string().min(32),
  /** True when this machine is a hub: the app then shows every machine the hub knows. */
  hub: z.boolean(),
});

/** `POST /v1/auth/pair` (no bearer): the code from the pairing link in exchange for a device token. */
export const pairRequestSchema = z.object({ code: z.string().min(32), deviceName: z.string().min(1).max(NAME_MAX_LENGTH) });
/**
 * The answer of `POST /v1/auth/pair-code` (bearer), which opens the pairing window: a fresh single-use code for a pairing
 * link. `link`: the fardesk://pair link for this code, for the address the caller reached this daemon on (feature "pair-other-device"; absent before 4.11).
 */
export const pairCodeResultSchema = z.object({ code: z.string().min(32), expiresAt: isoTimestamp, link: z.string().startsWith("fardesk://pair?d=").optional() });
export const peerSchema = z.object({ name: z.string().min(1), url: z.url({ protocol: /^http$/ }) });
export const loginResultSchema = z.object({
  token: z.string().min(32),
  deviceId: z.string().min(1),
  machine: machineSchema,
  peers: z.array(peerSchema),
});
export const logoutRequestSchema = z.object({ apnsToken: z.string().min(1).nullable() });
export const authDeviceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: isoTimestamp,
  lastSeenAt: isoTimestamp.nullable(),
  lastIp: z.string().min(1).nullable(),
  revoked: z.boolean(),
  current: z.boolean(),
  /** Who opened the pairing window this device paired through: `master` (the machine itself) or a device id. Absent for a device paired before 4.27.0 (unknown) and from an older daemon. */
  pairedBy: z.string().min(1).optional(),
});
export const authDeviceListSchema = z.object({ devices: z.array(authDeviceSchema) });
// device: an id or a device name; null revokes every device.
export const revokeRequestSchema = z.object({ device: z.string().min(1).nullable() });
/** `revoked` counts every device that went; `chained` how many of them went only because a revoked device had opened their pairing window (absent from an older daemon). */
export const revokeResultSchema = z.object({ revoked: z.number().int().nonnegative(), chained: z.number().int().nonnegative().optional() });
export const WIPE_COMMAND = "wipe";
