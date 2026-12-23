// What a hub and its stand-ins tell each other. Only daemons read it; what the app reads is in contract/hub.ts.
import { z } from "zod";
import { chatReportSchema } from "../coordinator/chatPart.js";

/** Any paired phone may ask a stand-in to take over; the other two paths are the hub's (auth/masterRoutes.ts). */
export const TAKE_OVER_PATH = "/v1/stand-in/take-over";

/** How the stand-in reaches one computer. `url` null: the hub itself, whose address every member has in its own config. */
const linkSchema = z.object({ name: z.string().min(1), url: z.string().min(1).nullable(), token: z.string().min(1) });
/** What the hub's Coordinator may do: on a stand-in it may do no more. */
const limitsSchema = z.object({ fullTools: z.boolean(), mayApprove: z.boolean() });
/**
 * `standIns`: every stand-in of the hub, best first; a computer that is not among them is none any more. `computers`: every
 * other computer of the hub, the hub too; a link to one that is not among them is dropped. `links`: the new keys.
 */
export const appointmentSchema = z.object({ hub: z.string().min(1), standIns: z.array(z.string().min(1)), computers: z.array(z.string().min(1)), links: z.array(linkSchema), limits: limitsSchema });
export type StandInLink = z.infer<typeof linkSchema>;
export type Appointment = z.infer<typeof appointmentSchema>;

/** What the stand-in has: of the chat, and the computers it holds a key for. */
export const standInReportSchema = chatReportSchema.extend({ keysFor: z.array(z.string()) });
export type StandInReport = z.infer<typeof standInReportSchema>;
