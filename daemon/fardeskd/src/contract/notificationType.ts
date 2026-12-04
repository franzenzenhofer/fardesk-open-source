import { z } from "zod";

export const notificationTypeSchema = z.enum(["done", "permission", "question", "ended"]);

/**
 * A request body from a newer app may list a notification type this daemon does not know (additions only inside a major):
 * the unknown ones are dropped, the known ones kept, and the registration goes through. Anything else passes unchanged.
 */
export function dropUnknownNotifications(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return body;
  const listed = (body as { notifications?: unknown }).notifications;
  if (!Array.isArray(listed)) return body;
  return { ...body, notifications: listed.filter((type) => notificationTypeSchema.safeParse(type).success) };
}
