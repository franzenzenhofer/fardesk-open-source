// POST /v1/notify: a note from an agent on this computer to the paired phones, which opens the chat it is about
// (`fardeskd notify`). Master token only, so no paired device can send words to the other phones, also not through a hub:
// an older hub does not know this route and forwards a phone's request with the master token and the phone's id. What the
// person chose stays: a muted chat and paused notifications refuse the note and say so, instead of dropping it silently.
import { MASTER_ROUTE, requireMasterCaller } from "../auth/masterRoutes.js";
import { FardeskError } from "../core/errors.js";
import { createNoteLimiter, noteRequestSchema } from "../push/note.js";
import type { NoteAnswer } from "../push/note.js";
import type { Services } from "../service/types.js";
import type { App } from "./context.js";
import { parseBody } from "./validate.js";

function requireOpenEars(services: Services, sessionId: string): void {
  const chat = services.sessions().find((session) => session.id === sessionId);
  if (chat === undefined) throw new FardeskError("not_found", "Fardesk does not show this chat on the phone, so a note about it could not be opened (test and automation runs are left out)");
  if (chat.muted) throw new FardeskError("conflict", "this chat is muted on the phone, so no note is sent");
  const { pausedUntil } = services.notificationState();
  if (pausedUntil !== null) throw new FardeskError("conflict", `notifications are paused until ${pausedUntil}, so no note is sent`);
}

export function registerNotifyRoute(app: App, services: Services, now: () => number = Date.now): void {
  const limiter = createNoteLimiter(now);
  app.post("/v1/notify", async (c) => {
    requireMasterCaller(MASTER_ROUTE.notify, c.get("actingDevice") ?? c.get("deviceId"), "send a note to the phones");
    const { sessionId, title, body } = await parseBody(c, noteRequestSchema);
    requireOpenEars(services, sessionId);
    limiter.take(sessionId);
    const devices = await services.sendNote(sessionId, title, body);
    return c.json({ devices, textShown: services.pushShowsText() } satisfies NoteAnswer);
  });
}
