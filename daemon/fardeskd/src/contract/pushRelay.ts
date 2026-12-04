// What a push relay registration looks like on the wire, and how a machine sends its pushes.
import { z } from "zod";
import { notificationTypeSchema } from "./notificationType.js";
import { relayUrlProblem } from "./relayUrl.js";

/** How this machine sends pushes: its own APNs key ("direct"), end-to-end encrypted through the Fardesk push relay ("relay"), or not at all ("off"). */
export const pushModeSchema = z.enum(["direct", "relay", "off"]);

/** The relay carries encrypted pushes and the send secret: https on a public DNS name, port 443 (SEC-10, see relayUrl.ts). */
const relayUrlSchema = z.url({ protocol: /^https?$/ }).superRefine((value, ctx) => {
  const problem = relayUrlProblem(value);
  if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
});

/**
 * `POST /v1/push/relay` (feature "push-relay", daemon in relay mode): what this daemon needs to push to the caller's phone through the
 * relay. `key` is the 256-bit key the app made for this computer (base64url): the relay never gets it. The same `relayId` replaces its earlier registration.
 */
export const pushRelayRequestSchema = z.object({
  relayUrl: relayUrlSchema,
  relayId: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  sendSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  notifications: z.array(notificationTypeSchema),
});
