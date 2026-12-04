// The hub's view of every machine and the update of the whole fleet. Re-exported by contract/schema.ts.
import { z } from "zod";
import { machineDisplayNameSchema } from "./machineName.js";
import { isoTimestamp, machineDistroSchema, machineOsSchema } from "./states.js";

/** Why a machine is not fully online (STATES.md M2-M7): slow = answered late while the connection stands, not-reachable = no answer at all, not-on-tailscale = no answer and the hub's own Tailscale view shows the computer offline (asleep, off, or Tailscale stopped there), daemon-not-running = connection refused, refused = the token was refused, unknown = anything else. */
export const hubReasonSchema = z.enum(["slow", "not-reachable", "not-on-tailscale", "daemon-not-running", "refused", "unknown"]);
/** Hub view of one machine, as the hub last saw it. The hub itself is always first. */
export const hubMachineSchema = z.object({
  name: z.string().min(1),
  online: z.boolean(),
  /** The hub's own entry is always online with `hub: true`. */
  hub: z.boolean(),
  lastSeen: isoTimestamp.nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  /** Why the machine is offline, in a sentence a non-specialist understands (null when online). */
  problem: z.string().nullable(),
  /** The technical cause behind `problem` (error code, HTTP status), for support; null when online. */
  detail: z.string().nullable(),
  /** The kind of problem, for the reason sheet (feature "machine-reason"); omitted while the machine is fully online. */
  reason: hubReasonSchema.optional(),
  sessions: z.number().int().nonnegative(),
  /** Chats that need the owner: waiting, without a wait at the computer he dismissed (feature "dismiss-attention"). */
  waiting: z.number().int().nonnegative(),
  working: z.number().int().nonnegative(),
  /** The machine's operating system; omitted while the hub has not heard from the peer yet. */
  os: machineOsSchema.optional(),
  /** The machine's Linux distribution, as the machine reports it (feature "os-distro"); omitted when unknown. */
  distro: machineDistroSchema.optional(),
  /** The machine's display name, when it has one (see `Machine.displayName`). */
  displayName: machineDisplayNameSchema.optional(),
});
export const hubStateSchema = z.object({ hub: z.string().min(1), checkedAt: isoTimestamp, machines: z.array(hubMachineSchema) });
/** `POST /v1/machine/update` answers at once; the install runs in the background and `machine.update` tells the rest. */
export const machineUpdateResultSchema = z.object({ ok: z.literal(true), state: z.literal("running") });
/** "started": the package was handed over and installs now; "current": already on the newest version; "failed": see `message`. */
export const updateAllMachineSchema = z.object({
  name: z.string().min(1),
  from: z.string().nullable(),
  result: z.enum(["started", "current", "failed"]),
  message: z.string().min(1),
});
/** `POST /v1/hub/update-all`: `source` = the machine whose package was used, `version` = the newest version in the fleet that a package proves (a holder that cannot prove its version is skipped and named in its row). */
export const updateAllResultSchema = z.object({ source: z.string().min(1), version: z.string().min(1), machines: z.array(updateAllMachineSchema) });
