// POST /v1/push/relay: a paired phone hands this daemon its relay registration and the key for the end-to-end encrypted pushes.
// DELETE /v1/push/relay/:relayId: the phone ends that registration (it turned the relay off, or forgot this computer).
// POST /v1/push/forget: the hub tells a member that devices were revoked (master only; the hub fans a revoke out): their
// registrations go, and the keys the hub ordered here for them (auth/nodeKeys.ts).
import { z } from "zod";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { MASTER_ROUTE, requireMasterCaller } from "../auth/masterRoutes.js";
import { dropUnknownNotifications } from "../contract/notificationType.js";
import { pushRelayRequestSchema } from "../contract/schema.js";
import type { Services } from "../service/types.js";
import type { App } from "./context.js";
import { parseBody } from "./validate.js";

export const forgetPushRequestSchema = z.object({ deviceIds: z.array(z.string().min(1)).max(500), apnsTokens: z.array(z.string().min(1)).max(500) });

export function registerPushRelayRoutes(app: App, services: Services): void {
  app.post("/v1/push/relay", async (c) => {
    services.registerPushRelay(c.get("actingDevice") ?? c.get("deviceId"), await parseBody(c, pushRelayRequestSchema, dropUnknownNotifications));
    return c.json({ ok: true });
  });
  app.delete("/v1/push/relay/:relayId", async (c) => {
    const acting = c.get("actingDevice");
    const caller = acting ?? c.get("deviceId");
    await services.forgetPushRelay(c.req.param("relayId"), caller === MASTER_DEVICE_ID ? undefined : caller);
    return c.json({ ok: true });
  });
  app.post("/v1/push/forget", async (c) => {
    requireMasterCaller(MASTER_ROUTE.pushForget, c.get("deviceId"), "forget the push registrations of devices");
    const { deviceIds, apnsTokens } = await parseBody(c, forgetPushRequestSchema);
    services.auth.dropNodeKeys(deviceIds);
    await services.forgetPushOf(deviceIds, apnsTokens);
    return c.json({ ok: true });
  });
}
