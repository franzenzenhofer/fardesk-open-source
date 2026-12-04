// What a machine reports about its own condition: Tailscale, the last self-update, hooks and unreadable sessions.
import { z } from "zod";
import { SHA256_HEX_PATTERN } from "./hash.js";

const isoTimestamp = z.iso.datetime();

/** What Tailscale does on this computer, read live: the reason a machine cannot be reached by its phone. */
export const tailscaleStateSchema = z.enum(["running", "stopped", "needs-login", "not-installed", "unknown"]);

export const updateStateSchema = z.enum(["idle", "running", "failed", "done"]);
/**
 * The last self-update of this machine. `version` = the version of that update's package, `message` = why it failed (last
 * installer log line) and `at` = when the state last changed; all null while `idle`. `packageSha256` = SHA-256 of this
 * machine's own installed release package (what `GET /v1/update/package` serves), null when the install has none.
 */
export const updateStatusSchema = z.object({
  state: updateStateSchema,
  message: z.string().nullable(),
  version: z.string().nullable(),
  packageSha256: z.string().regex(SHA256_HEX_PATTERN).nullable(),
  at: isoTimestamp.nullable(),
});

/** What keeps this machine from showing or reaching its sessions. homesWithoutHooks: Claude homes (by name) whose approvals cannot reach the phone. unreadableSessions: live sessions whose registry file could not be read. */
export const machineHealthSchema = z.object({ homesWithoutHooks: z.array(z.string().min(1)), unreadableSessions: z.number().int().nonnegative() });
