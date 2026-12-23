// The routes of a stand-in (standIn/post.ts). Whatever the hub sends means that the hub is back: a stand-in that is at work
// stops first.
import type { Context } from "hono";
import { MASTER_ROUTE, requireMasterCaller } from "../auth/masterRoutes.js";
import { nodeKeyRequestSchema } from "../auth/nodeKeys.js";
import { chatPartSchema } from "../coordinator/chatPart.js";
import type { App, AppEnv } from "../server/context.js";
import { parseBody } from "../server/validate.js";
import type { Services } from "../service/types.js";
import { appointmentSchema, TAKE_OVER_PATH } from "./shape.js";
import type { StandInReport } from "./shape.js";

const OK = { ok: true } as const;

/** A hub from before 4.49 does not know these routes and forwards a phone's call with its own right and the phone's id: that is the phone calling. */
const callerOf = (c: Context<AppEnv>): string => c.get("actingDevice") ?? c.get("deviceId");

export function registerStandInRoutes(app: App, { auth, shift, standIn }: Services): void {
  app.post(MASTER_ROUTE.nodeKey, async (c) => {
    requireMasterCaller(MASTER_ROUTE.nodeKey, callerOf(c), "order a key for another computer or phone");
    return c.json(auth.issueNodeKey(await parseBody(c, nodeKeyRequestSchema)));
  });
  app.post(MASTER_ROUTE.standIn, async (c) => {
    requireMasterCaller(MASTER_ROUTE.standIn, callerOf(c), "make a computer the stand-in of its hub");
    standIn.handBack();
    standIn.appoint(await parseBody(c, appointmentSchema));
    return c.json(OK);
  });
  app.get(MASTER_ROUTE.standInChat, (c) => {
    requireMasterCaller(MASTER_ROUTE.standInChat, callerOf(c), "take back what was said on a stand-in");
    standIn.handBack();
    return c.json({ ...shift.report(), keysFor: standIn.keysFor() } satisfies StandInReport);
  });
  app.post(MASTER_ROUTE.standInChat, async (c) => {
    requireMasterCaller(MASTER_ROUTE.standInChat, callerOf(c), "bring a stand-in what was said");
    standIn.handBack();
    await shift.take(await parseBody(c, chatPartSchema));
    return c.json(OK);
  });
  app.post(TAKE_OVER_PATH, async (c) => {
    await standIn.takeOver();
    return c.json(OK);
  });
}
