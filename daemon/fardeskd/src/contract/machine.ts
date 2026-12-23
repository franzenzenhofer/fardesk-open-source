// The machine a daemon describes (`GET /v1/machine`, the stream's hello). Re-exported by contract/schema.ts.
import { z } from "zod";
import { agentInfoSchema } from "./agent.js";
import { machineDisplayNameSchema } from "./machineName.js";
import { machineHealthSchema, tailscaleStateSchema, updateStatusSchema } from "./machineStatus.js";
import { pushModeSchema } from "./pushRelay.js";
import { ghosttyAutomationSchema, machineDistroSchema, machineOsSchema } from "./states.js";
import { CONTRACT_VERSION } from "./version.js";

/** How busy the machine is: the load of the last minute for each processor core (1 = all of them busy), and the free space of the disk its chats work on. */
export const machineLoadSchema = z.object({ perCore: z.number().nonnegative(), diskFreeGB: z.number().nonnegative() });

export const machineSchema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  name: z.string().min(1),
  hostname: z.string().min(1),
  os: machineOsSchema,
  /** The Linux distribution (feature "os-distro"); absent on macOS, where /etc/os-release has no ID, and from an older daemon. */
  distro: machineDistroSchema.optional(),
  version: z.string().min(1),
  claudeVersion: z.string().nullable(),
  sessionsCount: z.number().int().nonnegative(),
  models: z.array(z.string().min(1)),
  ghosttyAutomation: ghosttyAutomationSchema,
  /** False when `owned.allowBypass` is off: sessions started here cannot run in bypassPermissions. */
  allowBypass: z.boolean(),
  /** True where the Coordinator runs: the hub, or a computer without a hub. False on a member (its hub runs it) and where `coordinator.enabled` is false: `POST /v1/coordinator` answers `unsupported`. */
  coordinatorEnabled: z.boolean(),
  /** The names of this machine's Claude homes (accounts), in config order; the first is the default home of new sessions. */
  homes: z.array(z.string().min(1)),
  tailscale: z.object({ state: tailscaleStateSchema }),
  /** What this daemon can do (src/contract/features.ts). An app decides by these names, never by version numbers. */
  features: z.array(z.string().min(1)),
  update: updateStatusSchema,
  /** Absent from a daemon before 4.5.0. */
  health: machineHealthSchema.optional(),
  /** What people call this machine (feature "machine-display-name"); `name` stays its identity. Absent = shown as `name`. */
  displayName: machineDisplayNameSchema.optional(),
  /** How this machine sends pushes (feature "push-relay"). Absent from a daemon without the feature: the app then assumes "direct". */
  pushMode: pushModeSchema.optional(),
  /** The coding agents of this machine (feature "agent-capabilities"); absent from an older daemon: the app then assumes Claude, and Codex where sessions say so. */
  agents: z.array(agentInfoSchema).optional(),
  /** Absent from an older daemon. */
  load: machineLoadSchema.optional(),
});
