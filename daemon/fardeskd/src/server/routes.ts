// Every route of the HTTP API (docs/DAEMON.md). Handlers validate, call the facade, return the contract body.
import { z } from "zod";
import type { DeviceRequest } from "../contract/schema.js";
import {
  answerRequestSchema,
  chatRequestSchema,
  dialogAnswerRequestSchema,
  setModelRequestSchema,
  coordinatorRequestSchema,
  deviceRequestSchema,
  dismissAttentionRequestSchema,
  messageRequestSchema,
  killRequestSchema,
  labelRequestSchema,
  muteRequestSchema,
  newSessionRequestSchema,
  permissionRequestSchema,
  screenDialogAnswerRequestSchema,
} from "../contract/schema.js";
import { MASTER_ROUTE, requireMasterCaller } from "../auth/masterRoutes.js";
import { registerStandInRoutes } from "../standIn/routes.js";
import { dropUnknownNotifications } from "../contract/notificationType.js";
import { failureIssueRequestSchema } from "../failures/record.js";
import { DEFAULT_FOLDER_LIMIT, MAX_FOLDER_LIMIT } from "../folders/search.js";
import type { Logger } from "../core/log.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";
import type { ActionResult, Services } from "../service/types.js";
import type { MessageSettle } from "../agents/types.js";
import { FardeskError } from "../core/errors.js";
import { createMessageDedupe, type MessageDedupe } from "./messageDedupe.js";
import type { App } from "./context.js";
import { registerAuthRoutes } from "./authRoutes.js";
import { registerImageRoutes } from "./imageRoutes.js";
import { registerIntakeRoutes } from "./intakeRoutes.js";
import { registerUpdateRoutes } from "./updateRoutes.js";
import { registerMachineNameRoute } from "./machineNameRoute.js";
import { registerNotifyRoute } from "./notifyRoute.js";
import { registerPushRelayRoutes } from "./pushRelayRoutes.js";
import { parseBody, parseOptionalBody, parseWith } from "./validate.js";

/** Extra work a hub does after a route ran. deviceRegistered: a phone registered its APNs token here. */
export type RouteHooks = {
  deviceRegistered?: (request: DeviceRequest, deviceId: string) => Promise<void>;
  /** Throws `conflict` when another machine of the hub already has this display name. */
  checkMachineName?: (name: string) => void;
  /** What this machine can do as a hub, added to the features of `GET /v1/machine` (only on a hub). */
  hubFeatures?: readonly string[];
};

const OK = { ok: true } as const;
/** The Coordinator is one conversation per machine: its prompt ids share one dedupe slot. */
const COORDINATOR_DEDUPE_KEY = "coordinator";
// Query strings are read tolerantly like the bodies (VERSIONING.md): a key a newer app adds is dropped, not refused (#307).
// A larger limit is cut to the page maximum by the service, not refused, so an older app keeps working.
const activityQuerySchema = z.object({
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().optional(),
});

const folderSearchQuerySchema = z.object({
  q: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(MAX_FOLDER_LIMIT).default(DEFAULT_FOLDER_LIMIT),
});

const sessionListQuerySchema = z.object({ scope: z.enum(["visible", "all"]).default("visible") });

function readRoutes(app: App, services: Services, hooks: RouteHooks): void {
  app.get("/v1/machine", (c) => {
    const machine = services.machine();
    return c.json(hooks.hubFeatures === undefined ? machine : { ...machine, features: [...machine.features, ...hooks.hubFeatures] });
  });
  app.post("/v1/machine/ghostty/probe", async (c) => c.json({ ghosttyAutomation: await services.ghosttyProbe() }));
  app.get("/v1/sessions", (c) => {
    const query = parseWith(sessionListQuerySchema, c.req.query(), "query");
    return c.json(query.scope === "all" ? services.allSessions() : services.sessions());
  });
  app.get("/v1/sessions/hidden", (c) => c.json({ sessions: services.hiddenSessions() }));
  app.get("/v1/folders/recent", (c) => c.json(services.recentFolders()));
  app.get("/v1/folders/search", (c) => {
    const query = parseWith(folderSearchQuerySchema, c.req.query(), "query");
    return c.json(services.searchFolders(query.q, query.limit));
  });
  // Feature "failure-records": one record of this computer, for the Coordinator's read_failure; 404 for an id it does not keep.
  app.get("/v1/failures/:id", (c) => c.json(services.failure(c.req.param("id"))));
  app.get("/v1/sessions/:id/activity", (c) => {
    const query = parseWith(activityQuerySchema, c.req.query(), "query");
    return c.json(services.activity(c.req.param("id"), query));
  });
  app.get("/v1/sessions/:id/activity/:aid/detail", (c) => c.json(services.detail(c.req.param("id"), c.req.param("aid"))));
}

/** The message was answered `queued`; later the watch says it arrived or was lost. A lost one gets a failure record the app can report or fix from. */
function queuedSettler(from: { services: Pick<Services, "recordFailure">; dedupe: MessageDedupe; log: Logger; sessionId: string; text: string; clientMessageId: string }): MessageSettle {
  const { services, dedupe, log, sessionId, text, clientMessageId } = from;
  return (fate, reason): void => {
    const message = `the message did not reach the chat: ${reason}`;
    const failureId = fate !== "lost" ? null : services.recordFailure({
      method: "POST", path: `/v1/sessions/${sessionId}/message`, status: 501, code: "unsupported", message,
      error: new FardeskError("unsupported", message), body: { text, clientMessageId }, secrets: [], authenticated: true,
    });
    log.info("queued_message_fate", { sessionId, fate, reason });
    dedupe.settle(sessionId, clientMessageId, fate, { reason, failureId });
  };
}

function commandRoutes(app: App, services: Services, log: Logger): void {
  const dedupe = createMessageDedupe();
  app.post("/v1/sessions/:id/message", async (c) => {
    const request = await parseBody(c, messageRequestSchema);
    const sessionId = c.req.param("id");
    // The device behind the request (through the hub: the acting device): a held message goes with it when it is revoked (L-6).
    const sender = c.get("actingDevice") ?? c.get("deviceId");
    const settle = request.clientMessageId === undefined ? undefined : queuedSettler({ services, dedupe, log, sessionId, text: request.text, clientMessageId: request.clientMessageId });
    const deliver = (): Promise<MessageOutcome> => services.message(sessionId, request.text, request.attachments, { clientMessageId: request.clientMessageId, sender, settle });
    const outcome = request.clientMessageId === undefined
      ? await deliver()
      : await dedupe.once(sessionId, request.clientMessageId, deliver, () => { log.info("message_duplicate_dropped", { sessionId }); });
    return c.json(outcome === "queued" ? { ...OK, queued: true } : OK);
  });
  // Feature "queued-watch" (#446): what became of a message answered `queued`.
  app.get("/v1/sessions/:id/messages/:clientMessageId", (c) => {
    const state = dedupe.stateOf(c.req.param("id"), c.req.param("clientMessageId"));
    if (state === null) throw new FardeskError("not_found", "this computer does not remember that message");
    return c.json({ ...OK, ...state });
  });
  app.post("/v1/sessions/:id/stop", async (c) => {
    await services.stop(c.req.param("id"));
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/kill", async (c) => {
    const closed = await services.kill(c.req.param("id"), (await parseOptionalBody(c, killRequestSchema, { closeTab: false })).closeTab);
    return c.json({ ...OK, closed });
  });
}

/** What the user decides about a session on the phone: mute, dismiss a wait, hide, name and colour. */
function preferenceRoutes(app: App, services: Services): void {
  app.post("/v1/sessions/:id/mute", async (c) => {
    services.mute(c.req.param("id"), (await parseBody(c, muteRequestSchema)).muted);
    return c.json(OK);
  });
  // Feature "dismiss-attention" (#260): only the daemon's own state changes, nothing reaches the computer.
  app.post("/v1/sessions/:id/attention/dismiss", async (c) => {
    services.dismissAttention(c.req.param("id"), (await parseBody(c, dismissAttentionRequestSchema)).attentionId);
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/hide", (c) => {
    services.hide(c.req.param("id"), true);
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/unhide", (c) => {
    services.hide(c.req.param("id"), false);
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/name", async (c) => c.json({ ok: true, name: await services.generateName(c.req.param("id")) }));
  app.post("/v1/sessions/:id/label", async (c) => {
    services.label(c.req.param("id"), await parseBody(c, labelRequestSchema));
    return c.json(OK);
  });
}

function decisionRoutes(app: App, services: Services, hooks: RouteHooks): void {
  app.post("/v1/sessions/:id/permission/:rid", async (c) => {
    const { decision, message } = await parseBody(c, permissionRequestSchema);
    await services.decide(c.req.param("id"), c.req.param("rid"), decision, message);
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/answer/:qid", async (c) => {
    const { option, answers, notes } = await parseBody(c, answerRequestSchema);
    await services.answer(c.req.param("id"), c.req.param("qid"), option, { answers, notes });
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/questions/:qid/chat", async (c) => {
    const { message } = await parseOptionalBody(c, chatRequestSchema, {});
    await services.chat(c.req.param("id"), c.req.param("qid"), message);
    return c.json(OK);
  });
  app.post("/v1/sessions/:id/dialog/:rid", async (c) => {
    await services.answerDialog(c.req.param("id"), c.req.param("rid"), (await parseBody(c, dialogAnswerRequestSchema)).answer);
    return c.json(OK);
  });
  app.post("/v1/devices", async (c) => {
    const request = await parseBody(c, deviceRequestSchema, dropUnknownNotifications);
    const owner = c.get("actingDevice") ?? c.get("deviceId");
    services.registerDevice(request, owner);
    services.auth.attachPush(c.get("deviceId"), request);
    await hooks.deviceRegistered?.(request, owner);
    return c.json(OK);
  });
}

/** Feature "screen-dialogs" (#255): a dialog no request describes, read from the chat's terminal, and a choice typed into it. */
function screenDialogRoutes(app: App, services: Services): void {
  app.get("/v1/sessions/:id/screen-dialog", async (c) => c.json(await services.screenDialog(c.req.param("id"))));
  app.post("/v1/sessions/:id/screen-dialog", async (c) => {
    const { id, digit } = await parseBody(c, screenDialogAnswerRequestSchema);
    await services.answerScreenDialog(c.req.param("id"), id, digit);
    return c.json(OK);
  });
}

/** The app asks the Coordinator again when the answer was lost (#325): the same `clientMessageId` runs the prompt once. */
function coordinatorRoutes(app: App, services: Services, log: Logger): void {
  const dedupe = createMessageDedupe<ActionResult>();
  app.get("/v1/coordinator", (c) => c.json(services.coordinatorState()));
  app.get("/v1/coordinator/memory", (c) => c.json(services.coordinatorMemory()));
  app.delete("/v1/coordinator/memory/:note", (c) => {
    services.forgetCoordinatorNote(c.req.param("note"));
    return c.json(OK);
  });
  app.delete("/v1/coordinator/memory", async (c) => {
    await services.forgetCoordinator();
    return c.json(OK);
  });
  app.post("/v1/coordinator", async (c) => {
    const { prompt, clientMessageId } = await parseBody(c, coordinatorRequestSchema);
    const ask = (): Promise<ActionResult> => services.coordinator(prompt);
    const result = clientMessageId === undefined
      ? await ask()
      : await dedupe.once(COORDINATOR_DEDUPE_KEY, clientMessageId, ask, () => { log.info("coordinator_duplicate_dropped"); });
    return c.json(result);
  });
}

function sessionActionRoutes(app: App, services: Services): void {
  app.post("/v1/sessions/new", async (c) => c.json(await services.newSession(await parseBody(c, newSessionRequestSchema))));
  app.post("/v1/sessions/:id/resume", async (c) => c.json(await services.resume(c.req.param("id"))));
  app.post("/v1/sessions/:id/terminal", async (c) => c.json(await services.openInTerminal(c.req.param("id"))));
  app.post("/v1/sessions/:id/takeover", async (c) => c.json(await services.takeover(c.req.param("id"))));
  app.post("/v1/sessions/:id/fork", async (c) => c.json(await services.fork(c.req.param("id"))));
  app.post("/v1/sessions/:id/clear", async (c) => c.json(await services.clear(c.req.param("id"))));
  app.post("/v1/sessions/:id/compact", async (c) => c.json(await services.compact(c.req.param("id"))));
  app.post("/v1/sessions/:id/model", async (c) => c.json(await services.setModel(c.req.param("id"), (await parseBody(c, setModelRequestSchema)).model)));
}

export function registerRoutes(app: App, services: Services, hooks: RouteHooks, log: Logger): void {
  readRoutes(app, services, hooks);
  commandRoutes(app, services, log);
  preferenceRoutes(app, services);
  decisionRoutes(app, services, hooks);
  screenDialogRoutes(app, services);
  sessionActionRoutes(app, services);
  coordinatorRoutes(app, services, log);
  registerIntakeRoutes(app, services);
  registerImageRoutes(app, services);
  registerUpdateRoutes(app, services);
  registerMachineNameRoute(app, services, hooks);
  registerPushRelayRoutes(app, services);
  registerNotifyRoute(app, services);
  registerAuthRoutes(app, services);
  registerStandInRoutes(app, services);
  app.post("/v1/machine/hooks/repair", (c) => c.json(services.repairHooks()));
  // Feature "bug-reports": the Coordinator notes the issue a record was reported in, so it is not reported twice.
  app.post("/v1/failures/:id/issue", async (c) => {
    services.noteFailureIssue(c.req.param("id"), (await parseBody(c, failureIssueRequestSchema)).issue);
    return c.json(OK);
  });
  app.post("/v1/homes/reload", (c) => {
    requireMasterCaller(MASTER_ROUTE.homesReload, c.get("deviceId"), "reload the Claude homes");
    return c.json(services.reloadHomes());
  });
}
