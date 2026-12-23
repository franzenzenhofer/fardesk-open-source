// The Hono app: bearer auth for everything but pairing, the audit log, the routes, one error handler, JSON 404.
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { errorFields } from "../core/errorFields.js";
import { FardeskError, HTTP_STATUS } from "../core/errors.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { HubWiring } from "../hub/hub.js";
import { hubRouteHooks } from "../hub/devices.js";
import { forgetOnPeers } from "../hub/forget.js";
import { registerHubRoutes } from "../hub/routes.js";
import { registerMemberNetworkRoute } from "../hub/memberNetwork.js";
import { registerMemberPairRoutes } from "../hub/memberPair.js";
import { keysForPhone } from "../hub/standIns.js";
import { registerUpdateAllRoute } from "../hub/updateRoute.js";
import type { Logger } from "../core/log.js";
import type { Services } from "../service/types.js";
import { requireCaller } from "./auth.js";
import { auditMiddleware } from "./auditMiddleware.js";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { ACTING_DEVICE_HEADER, clientIp, isMemberPath, isPublicAuthPath } from "./context.js";
import type { App, AppEnv } from "./context.js";
import { UploadBrokeOff } from "./boundedBody.js";
import { errorBody, errorBodyOf } from "./errorBody.js";
import { asksTailscaleAfresh } from "./freshRoutes.js";
import { recordFailedRequest } from "./failureRecord.js";
import { registerRoutes } from "./routes.js";

function wireHub(app: App, services: Services, { hub, config }: HubWiring, logger: Logger): void {
  services.auth.onRetired((retired) => { void forgetOnPeers(hub, retired, logger); });
  app.post("/v1/hub/stand-in-keys", async (c) => c.json(await keysForPhone({ config, hub, services, log: logger }, c.get("deviceId"))));
  registerMemberPairRoutes(app, services, config, logger);
  registerMemberNetworkRoute(app, hub, config, logger);
  registerUpdateAllRoute(app, services, config);
}

export function createApp(services: Services, log?: Logger, hub?: HubWiring | null): App {
  const logger = log ?? createLogger(stderrSink, () => new Date());
  const app = new Hono<AppEnv>();
  app.use("*", auditMiddleware(services.audit));
  app.use("*", async (c, next) => {
    if ((c.req.method === "POST" && isPublicAuthPath(c.req.path)) || isMemberPath(c.req.path)) return next();
    const deviceId = await requireCaller(services.auth, c.req.header("authorization"), clientIp(c), asksTailscaleAfresh(c.req.method, c.req.path));
    c.set("deviceId", deviceId);
    const acting = c.req.header(ACTING_DEVICE_HEADER);
    if (deviceId === MASTER_DEVICE_ID && acting !== undefined && acting !== "") c.set("actingDevice", acting);
    return next();
  });
  registerRoutes(app, services, hub === undefined || hub === null ? {} : hubRouteHooks(hub.hub), logger);
  registerHubRoutes(app, { current: () => hub ?? services.standIn.wiring(), standsBy: () => services.standIn.keysFor().length > 0 }, logger);
  if (hub !== undefined && hub !== null) wireHub(app, services, hub, logger);
  app.notFound((c) => c.json(errorBody("not_found", `no route ${c.req.method} ${c.req.path}`), 404));
  app.onError((error, c) => {
    // An upload the sender cut off is the link, not a bug: one line with how far it came and how long it took (#231).
    if (error instanceof UploadBrokeOff) logger.warn("upload_broke_off", { path: c.req.path, received: error.received, declared: error.declared, ms: error.ms, ...errorFields(error.cause) });
    const known = error instanceof FardeskError;
    const answer = known ? { code: error.code, message: error.message } : { code: "internal" as const, message: "internal error" };
    const status = HTTP_STATUS[answer.code];
    // A failure the owner sees gets a record on this computer, and the answer names it (feature "failure-records", #218).
    const failureId = recordFailedRequest(services, c, error, { ...answer, status });
    // The message, code and cause too: "Error" alone could not tell an upload cut off by a weak link from a bug (#231).
    if (!known) logger.error("request_failed", { path: c.req.path, ...errorFields(error), failureId });
    return c.json(errorBodyOf(error, answer, failureId), status as ContentfulStatusCode);
  });
  return app;
}
