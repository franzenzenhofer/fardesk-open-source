// The error body every failed request answers with. Re-exported by contract/schema.ts.
import { z } from "zod";

export const errorCodeSchema = z.enum([
  "unauthorized",
  "not_found",
  "invalid_request",
  "conflict",
  "unsupported",
  "internal",
  "token_revoked",
  "rate_limited",
  /** The caller is known but not allowed here: a device of another tailnet user tried to pair (HTTP 403). */
  "forbidden",
  /** The hub knows the target machine is not reachable right now (HTTP 503). */
  "machine_offline",
  /** Tailscale on this computer does not answer, so nobody can be identified (HTTP 503). */
  "tailscale_unavailable",
  /** A device token came from another Tailscale node than the one it was paired from: pair again (HTTP 401). */
  "device_moved",
  /** The master token came from a node that is neither this computer nor its hub (HTTP 401). */
  "master_token_wrong_node",
]);
/**
 * `failureId` (feature "failure-records"): the failure record the computer wrote for this failure (GET /v1/failures/:id); absent when it wrote none or is older.
 * `lastAnswered`: only on a hub's `machine_offline`: when the computer last answered the hub (ISO time); absent when it has
 * not answered since the hub started (the message says so) and from an older hub. The app shows it in the phone's time zone.
 */
export const errorResponseSchema = z.object({
  error: z.object({ code: errorCodeSchema, message: z.string().min(1), failureId: z.string().min(1).optional(), lastAnswered: z.string().min(1).optional() }),
});
