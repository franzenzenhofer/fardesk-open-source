// Decides what to push: pending permission/question requests, finished turns (Stop hook), ended sessions.
import type { Activity, NotificationType, SessionStatus, SessionSummary } from "../contract/schema.js";
import type { PushContent } from "../config/config.js";
import type { Bus } from "../core/bus.js";
import { ASKED_BY } from "../permissions/coldGate.js";
import { FardeskError } from "../core/errors.js";
import { keepNewest } from "../core/keepNewest.js";
import type { Logger } from "../core/log.js";
import { truncate } from "../feed/text.js";
import { isDeadTokenError } from "./apns.js";
import { createAttentionWatch } from "./attentionWatch.js";
import type { AttentionWatch, AttentionWatchDeps } from "./attentionWatch.js";
import type { ApnsCategory, ApnsClient, ApnsNotification } from "./apns.js";
import type { Device, DeviceStore } from "./deviceStore.js";
import { relayDeliveries, wantsType } from "./relayDelivery.js";
import type { Delivery, RelayChannel } from "./relayDelivery.js";

export const DONE_BODY_MAX_CHARS = 160;
const ENDED_STATUS: SessionStatus = "ended";
const ENDED_FALLBACK_BODY = "Session ended";
const DONE_FALLBACK_BODY = "Finished";
/** How an "ended" push starts when the session did not end at rest. */
export const ENDED_WHILE_LEAD: Record<NonNullable<SessionSummary["endedWhile"]>, string> = { working: "Stopped while working", waiting: "Stopped while waiting for you" };

export type SessionLabel = { title: string; summary: string };
export type StopReport = { sessionId: string; lastAssistantMessage: string | null };

export type NotifierDeps = {
  bus: Bus;
  /** Direct mode: this machine's own APNs client; null in relay mode and when push is off. */
  apns: Pick<ApnsClient, "send"> | null;
  devices: DeviceStore;
  /** Relay mode: the phones that get their pushes through the relay, end-to-end encrypted. Absent: no relay pushes. */
  relay?: RelayChannel | undefined;
  describe(sessionId: string): SessionLabel;
  isMuted(sessionId: string): boolean;
  /** The id the phones know this chat by, when it is not the session's own (the Coordinator's chat, coordinator/chatId.ts). */
  chatId?: (sessionId: string) => string;
  notificationsEnabled: readonly NotificationType[];
  machineName: string;
  /** What people call this machine (a rename); the push text uses it, `data.machine` keeps `machineName`. */
  displayName?: () => string | null;
  /** "generic": the push says only that a session on this machine needs you or is done; "full" adds titles, summaries and assistant text. */
  content: PushContent;
  log: Logger;
  /** True while the user paused notifications; nothing is pushed then. */
  isPaused?: () => boolean;
  /**
   * True when this daemon knows the session (its transcript is in a watched Claude home). Hooks also
   * fire for Claude processes that are not this machine's sessions, e.g. test runs with their own
   * Claude home: on 2026-11-16 that was nearly all of 282 push attempts in an hour on one Mac.
   */
  isKnown?: (sessionId: string) => boolean;
  /** True when the session is working again, so a pending "done" push is stale. */
  isWorking?: (sessionId: string) => boolean;
  /** How many background jobs the session still runs after its turn: "done" waits until they finished (#111). */
  backgroundJobs?: (sessionId: string) => number;
  /** Quiet period after a Stop before "done" is pushed; a newer Stop restarts it. */
  doneDelayMs?: number;
  /** True while the request still waits at the computer: the hand-off push is only for a dialog that really is open. */
  stillWaiting?: (sessionId: string, requestId: string) => boolean;
  /** Pushes for sessions that sit stuck without a request the phone could answer (a wait at the computer, a stall); absent: none. */
  attention?: Pick<AttentionWatchDeps, "terminalWaitAfterMs" | "current" | "alreadyToldWaiting">;
};

export const DEFAULT_DONE_DELAY_MS = 8000;

export const HAND_OFF_LEAD = "Still waiting at the computer";
export const REQUEST_BODY_MAX_CHARS = 160;

export type Notifier = {
  done(report: StopReport): void;
  /** One more push, of the kind of the request that timed out (so a device that enabled only that kind gets it), and Claude Code fell back to its dialog at the computer. It names what the dialog asks. */
  handOff(sessionId: string, request: PendingRequest): void;
  ping(sessionId: string, title: string, body: string): Promise<number>;
  /** Like `ping`, but only to the devices that want "done" notifications, and refused when this computer has them off. */
  note(sessionId: string, title: string, body: string): Promise<number>;
  /** A notice about a chat of another machine (the hub tells of a message it kept and that machine refused): shown as written, tapped it opens that chat. */
  notice(notice: MachineNotice): Promise<number>;
  close(): void;
};

/** Words without chat content (they show the same in every push-content setting) about a chat on `machine`. */
export type MachineNotice = { machine: string; sessionId: string; title: string; body: string };

type Pending = Extract<Activity, { kind: "permission" | "question" | "dialog" }>;
export type PendingRequest = Pending;
type Outgoing = {
  type: NotificationType;
  category: ApnsCategory;
  sessionId: string;
  body: string;
  requestId: string | null;
  /** The category whose delivered notification this push replaces (same collapse id), when it is not its own. */
  replaces?: ApnsCategory;
  /** The quiet "handled" notice that withdraws an earlier request push (passive, same collapse id, `kind: "resolved"`). */
  resolved?: true;
  /** A notice about a chat of another machine (`MachineNotice`): its words show as they are, and it opens that machine. */
  about?: string;
};

const isPendingRequest = (activity: Activity): activity is Pending =>
  (activity.kind === "permission" || activity.kind === "question" || activity.kind === "dialog") && activity.state === "pending";

/** A request that no longer waits anywhere: answered, denied, or expired (a hand-off to the terminal, state "terminal", still waits). */
const isSettledRequest = (activity: Activity): activity is Pending =>
  (activity.kind === "permission" || activity.kind === "question" || activity.kind === "dialog") && activity.state !== "pending" && activity.state !== "terminal";

type SentRequests = Map<string, ApnsCategory>;
/** Far more requests than wait at one time on one machine: the bound only drops what will never settle. */
const MAX_SENT_REQUESTS = 1000;

export const RESOLVED_TITLE = "Answered";
export const RESOLVED_GENERIC_BODY = "A request was handled";
const DIALOG_BODY = "Claude Code needs your decision";
/** Fardesk's own cold question (#237): generic, no chat content. */
export const COLD_WAIT_BODY = "A message waits: the chat was idle, sending it reads the whole chat again. Choose how to go on";

/** A dialog is pushed as a question: the same notification category and type setting. */
const requestType = (kind: Pending["kind"]): NotificationType => (kind === "permission" ? "permission" : "question");
const requestCategory = (kind: Pending["kind"]): ApnsCategory => (kind === "permission" ? "PERMISSION" : "QUESTION");

/** What the request is about: the (first) question, or the tool with a short summary of its input. */
function requestBody(activity: Pending): string {
  if (activity.kind === "question") return truncate(activity.text, REQUEST_BODY_MAX_CHARS);
  if (activity.kind === "dialog") return activity.payload["askedBy"] === ASKED_BY ? COLD_WAIT_BODY : DIALOG_BODY;
  return activity.summary === "" ? activity.title : truncate(`${activity.tool}: ${activity.summary}`, REQUEST_BODY_MAX_CHARS);
}

/** True when APNs accepted the push; a dead token also removes the device. */
async function deliver(deps: NotifierDeps, apns: Pick<ApnsClient, "send">, device: Device, notification: ApnsNotification): Promise<boolean> {
  const { apnsToken: token, environment } = device;
  try {
    await apns.send(token, environment, notification);
    return true;
  } catch (error) {
    if (!isDeadTokenError(error)) {
      deps.log.warn("push_failed", { error: String(error) });
      return false;
    }
    deps.devices.remove(token);
    deps.log.info("push_device_removed", { reason: String(error) });
    return false;
  }
}

const GENERIC_TITLE = "Fardesk";
const GENERIC_WORDING: Record<NotificationType, string> = { permission: "needs you", question: "needs you", done: "is done", ended: "has ended" };

/** What the push shows: the real texts with `full`, else only the machine name and the kind of event. */
function visibleText(deps: NotifierDeps, outgoing: Outgoing, title: string, content: PushContent): { title: string; body: string } {
  if (outgoing.about !== undefined) return { title, body: outgoing.body };
  if (outgoing.resolved === true) {
    return content === "full" ? { title: RESOLVED_TITLE, body: title } : { title: GENERIC_TITLE, body: RESOLVED_GENERIC_BODY };
  }
  if (content === "full") return { title, body: outgoing.body };
  return { title: GENERIC_TITLE, body: `A session on ${deps.displayName?.() ?? deps.machineName} ${GENERIC_WORDING[outgoing.type]}` };
}

const chatOf = (deps: NotifierDeps, { sessionId }: Outgoing): string => deps.chatId?.(sessionId) ?? sessionId;

function buildNotification(deps: NotifierDeps, outgoing: Outgoing, title: string, content: PushContent = deps.content): ApnsNotification {
  const sessionId = chatOf(deps, outgoing);
  const data: Record<string, string> = { sessionId, machine: outgoing.about ?? deps.machineName };
  if (outgoing.requestId !== null) data["requestId"] = outgoing.requestId;
  if (outgoing.resolved === true) data["kind"] = "resolved";
  return { ...visibleText(deps, outgoing, title, content), category: outgoing.category, threadId: sessionId, data };
}

/** Direct pushes to the registered devices that want `type` (all of them when null); a dead token also removes the device. */
function directDeliveries(deps: NotifierDeps, apns: Pick<ApnsClient, "send">, type: NotificationType | null, notification: ApnsNotification): Delivery[] {
  return deps.devices
    .list()
    .filter((device) => wantsType(device, type))
    .map((device) => async (): Promise<boolean> => deliver(deps, apns, device, notification));
}

/**
 * Every delivery of one push: direct with the machine's own key, and through the relay. The relay text is end-to-end encrypted, so it
 * always carries the real texts (`full`): neither Apple nor the relay can read it, which is what `content: "generic"` protects against.
 */
function deliveriesFor(deps: NotifierDeps, outgoing: Outgoing, audience: Audience): Delivery[] {
  const { type, title, collapseId } = audience;
  const extra = collapseId === undefined ? {} : { collapseId };
  const direct = deps.apns === null ? [] : directDeliveries(deps, deps.apns, type, { ...buildNotification(deps, outgoing, title), ...extra });
  const relayed = deps.relay === undefined ? [] : relayDeliveries(deps.relay, deps.log, type, { ...buildNotification(deps, outgoing, title, "full"), ...extra });
  return [...direct, ...relayed];
}

/** Who gets one push: the devices that want `type` (every device when null), with the session title shown and an optional collapse id. */
type Audience = { type: NotificationType | null; title: string; collapseId?: string };

/** Why this push must not go out (logged), or null to send it. A withdrawal always goes out: the stale request must not stay. */
function skipReason(deps: NotifierDeps, outgoing: Outgoing): string | null {
  if (outgoing.resolved === true) return null;
  if (deps.isPaused?.() === true) return "paused";
  if (deps.isKnown !== undefined && !deps.isKnown(outgoing.sessionId)) return "unknown session";
  return null;
}

/** True when the push was handed to APNs for the registered devices (not skipped, not switched off). */
function push(deps: NotifierDeps, outgoing: Outgoing): boolean {
  const withdrawal = outgoing.resolved === true;
  if ((deps.apns === null && deps.relay === undefined) || !deps.notificationsEnabled.includes(outgoing.type) || (!withdrawal && deps.isMuted(outgoing.sessionId))) return false;
  const reason = skipReason(deps, outgoing);
  if (reason !== null) {
    deps.log.info("push_skipped", { reason, type: outgoing.type, sessionId: outgoing.sessionId });
    return false;
  }
  // One notification per session and kind: a newer one replaces the older one on the device.
  const collapseId = `${chatOf(deps, outgoing)}:${outgoing.replaces ?? outgoing.category}`;
  const deliveries = deliveriesFor(deps, outgoing, { type: outgoing.type, title: deps.describe(outgoing.sessionId).title, collapseId });
  void Promise.all(deliveries.map(async (run) => run())).then((results) => {
    deps.log.info("push_sent", { type: outgoing.type, sessionId: outgoing.sessionId, devices: results.filter(Boolean).length });
  });
  return true;
}

const NO_DEVICE = "no device is registered on this machine for push";
const NOBODY_WANTS_NOTES = "no phone takes this note: none is registered with this computer, or notifications for finished chats are off on it";

/** Pushes a "done" notification with a chosen title to every registered device (`wanted`: only to those that want that kind) and counts the ones that accepted it. */
async function ping(deps: NotifierDeps, { sessionId, title, body, machine }: Omit<MachineNotice, "machine"> & { machine?: string }, wanted: NotificationType | null = null): Promise<number> {
  if (deps.apns === null && deps.relay === undefined) throw new FardeskError("unsupported", "push is not configured on this machine (mode off, or direct without config.apns)");
  const outgoing: Outgoing = { type: "done", category: "DONE", sessionId, body, requestId: null, ...(machine === undefined ? {} : { about: machine }) };
  const deliveries = deliveriesFor(deps, outgoing, { type: wanted, title });
  if (deliveries.length === 0) throw new FardeskError("conflict", wanted === null ? NO_DEVICE : NOBODY_WANTS_NOTES);
  const results = await Promise.all(deliveries.map(async (run) => run()));
  return results.filter(Boolean).length;
}

async function note(deps: NotifierDeps, notice: Omit<MachineNotice, "machine">): Promise<number> {
  if (!deps.notificationsEnabled.includes("done")) throw new FardeskError("conflict", "notifications for finished chats are switched off on this computer (notifications in the config), so no note is sent");
  return ping(deps, notice, "done");
}

/**
 * True when a session this notifier saw in another state has just ended. An ended session leaves no entry: seen again as
 * ended it counts as unknown, which pushes nothing either, and a session that works again is remembered anew.
 */
export function justEnded(lastStatus: Map<string, SessionStatus>, session: SessionSummary): boolean {
  const previous = lastStatus.get(session.id);
  if (session.status !== ENDED_STATUS) {
    lastStatus.set(session.id, session.status);
    return false;
  }
  lastStatus.delete(session.id);
  return previous !== undefined;
}

function onSession(deps: NotifierDeps, lastStatus: Map<string, SessionStatus>, session: SessionSummary): void {
  if (!justEnded(lastStatus, session)) return;
  const summary = session.summary === "" ? ENDED_FALLBACK_BODY : session.summary;
  const body = session.endedWhile === undefined ? summary : `${ENDED_WHILE_LEAD[session.endedWhile]}: ${summary}`;
  push(deps, { type: "ended", category: "ENDED", sessionId: session.id, body, requestId: null });
}

function onRequest(deps: NotifierDeps, sent: SentRequests, sessionId: string, activity: Pending): void {
  const category = requestCategory(activity.kind);
  if (push(deps, { type: requestType(activity.kind), category, sessionId, body: requestBody(activity), requestId: activity.requestId })) {
    sent.set(activity.requestId, category);
    // A request that never settles (its session deleted, the daemon restarted before it was answered) stays: the oldest go.
    keepNewest(sent, MAX_SENT_REQUESTS);
  }
}

/** The request is answered, denied or expired: a quiet notice with the request's collapse id replaces its pushes on the devices. */
function onSettled(deps: NotifierDeps, sent: SentRequests, sessionId: string, activity: Pending): void {
  const category = sent.get(activity.requestId);
  if (category === undefined) return;
  sent.delete(activity.requestId);
  push(deps, { type: requestType(activity.kind), category: "RESOLVED", sessionId, body: "", requestId: activity.requestId, replaces: category, resolved: true });
}

function onDone(deps: NotifierDeps, { sessionId, lastAssistantMessage }: StopReport): void {
  const text = (lastAssistantMessage ?? "").trim();
  const summary = deps.describe(sessionId).summary;
  const body = text === "" ? summary || DONE_FALLBACK_BODY : truncate(text, DONE_BODY_MAX_CHARS);
  push(deps, { type: "done", category: "DONE", sessionId, body, requestId: null });
}

type DoneQuiet = { schedule(report: StopReport): void; onSession(session: SessionSummary): void; close(): void };
type DoneHold = { hold(report: StopReport): void; drop(sessionId: string): void; onSession(session: SessionSummary): void; clear(): void };

/** "done" held while the session's background jobs still run (#111: the AI still works, it is not done yet): sent when
 * the last job finished, dropped when the session works again first. */
function createDoneHold(deps: NotifierDeps): DoneHold {
  const held = new Map<string, StopReport>();
  return {
    hold: (report): void => { held.set(report.sessionId, report); },
    drop: (sessionId): void => { held.delete(sessionId); },
    onSession(session): void {
      const report = held.get(session.id);
      if (report === undefined || (session.status !== "working" && session.background > 0)) return;
      held.delete(session.id);
      if (session.status === "working") deps.log.info("push_skipped", { reason: "working again", type: "done", sessionId: session.id });
      else onDone(deps, report);
    },
    clear: (): void => { held.clear(); },
  };
}

/** Delays "done" per session: a newer Stop restarts the wait, a session working again drops it, and one whose
 * background jobs still run hands it to the hold. */
function createDoneQuiet(deps: NotifierDeps): DoneQuiet {
  const delay = deps.doneDelayMs ?? DEFAULT_DONE_DELAY_MS;
  const timers = new Map<string, NodeJS.Timeout>();
  const hold = createDoneHold(deps);
  const fire = (report: StopReport): void => {
    timers.delete(report.sessionId);
    if (deps.isWorking?.(report.sessionId) === true) {
      deps.log.info("push_skipped", { reason: "working again", type: "done", sessionId: report.sessionId });
    } else if ((deps.backgroundJobs?.(report.sessionId) ?? 0) > 0) {
      hold.hold(report);
    } else {
      onDone(deps, report);
    }
  };
  return {
    schedule(report): void {
      clearTimeout(timers.get(report.sessionId));
      hold.drop(report.sessionId);
      timers.set(report.sessionId, setTimeout(() => { fire(report); }, delay));
    },
    onSession: (session): void => { hold.onSession(session); },
    close(): void {
      hold.clear();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}

/** The watch for sessions that sit stuck. A stuck session "needs you" like a question does, so it goes to the devices that take questions. */
function createStuckWatch(deps: NotifierDeps): AttentionWatch | null {
  if (deps.attention === undefined) return null;
  const tell = (sessionId: string, body: string): void => {
    push(deps, { type: "question", category: "TERMINAL", sessionId, body, requestId: null });
  };
  return createAttentionWatch({ ...deps.attention, now: Date.now, tell });
}

function handOff(deps: NotifierDeps, sessionId: string, request: PendingRequest): void {
  if (deps.stillWaiting?.(sessionId, request.requestId) === false) {
    deps.log.info("push_skipped", { reason: "nothing waits", type: request.kind, sessionId });
    return;
  }
  // Same collapse id as the request push: the device swaps the stale Allow/Deny notification for this one.
  const body = `${HAND_OFF_LEAD}: ${requestBody(request)}`;
  push(deps, { type: requestType(request.kind), category: "TERMINAL", sessionId, body, requestId: null, replaces: requestCategory(request.kind) });
}

export function createNotifier(deps: NotifierDeps): Notifier {
  const lastStatus = new Map<string, SessionStatus>();
  const quiet = createDoneQuiet(deps);
  const sent: SentRequests = new Map();
  const attention = createStuckWatch(deps);
  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type === "session") {
      onSession(deps, lastStatus, event.session);
      quiet.onSession(event.session);
      attention?.onSession(event.session);
    }
    if (event.type !== "activity") return;
    if (isPendingRequest(event.activity)) onRequest(deps, sent, event.sessionId, event.activity);
    else if (isSettledRequest(event.activity)) onSettled(deps, sent, event.sessionId, event.activity);
  });
  return {
    done: (report): void => {
      quiet.schedule(report);
    },
    handOff: (sessionId, request): void => { handOff(deps, sessionId, request); },
    ping: async (sessionId, title, body) => ping(deps, { sessionId, title, body }),
    note: async (sessionId, title, body) => note(deps, { sessionId, title, body }),
    notice: async (notice) => ping(deps, notice),
    close: (): void => {
      unsubscribe();
      quiet.close();
      attention?.close();
    },
  };
}
