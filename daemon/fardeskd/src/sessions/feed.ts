// What a client sees for one session: transcript activities (with a settled cold question that did not send a message of
// the app or sent it into another chat, at its time), then the broker's still-open requests (pending, or handed off to the terminal).
import type { Activity, ActivityDetail, ActivityPage } from "../contract/schema.js";
import type { Broker } from "../permissions/broker.js";
import { pageActivities } from "../feed/page.js";
import type { PageOptions } from "../feed/page.js";
import type { DetailLimits, SessionStore } from "./store.js";

const OPEN_STATES: readonly string[] = ["pending", "terminal"];

export type { DetailLimits };

type Request = Extract<Activity, { kind: "permission" | "question" | "dialog" }>;

/** What the keep rule reads of a request row: the member's own rows, and the rows the hub's cache holds of a member. */
export type RequestFacts = { kind: string; state: string; messages?: readonly { state: string; sessionId?: string | undefined }[] | undefined };

const isOpenRequest = (request: RequestFacts): boolean => OPEN_STATES.includes(request.state);

/**
 * A settled cold question that says a message of the app was not sent (#239), or went into another chat (#246: the new
 * conversation after "New conversation"). It stays in the page, at its own time, so an app that was away when the owner
 * answered still learns it (this chat's transcript never shows such a message). One that went to this same chat needs
 * no row: its transcript row shows it.
 */
const tellsElsewhere = (request: RequestFacts, sessionId: string): boolean =>
  request.kind === "dialog" && request.messages?.some((message) => message.state === "not_sent" || (message.state === "sent" && message.sessionId !== sessionId)) === true;

/** The one rule for which request rows a session's page shows: open ones, and settled ones the transcript cannot show. */
export const keepsRequest = (request: RequestFacts, sessionId: string): boolean => isOpenRequest(request) || tellsElsewhere(request, sessionId);

/** `extra` placed among `rows` (in time order) by its time, after the rows of the same time. */
function byTime(rows: Activity[], extra: Activity[]): Activity[] {
  for (const row of extra) {
    let at = rows.length;
    while (at > 0 && (rows[at - 1]?.ts ?? "") > row.ts) at -= 1;
    rows.splice(at, 0, row);
  }
  return rows;
}

export function sessionFeed(store: SessionStore, broker: Pick<Broker, "activities">, sessionId: string): readonly Activity[] {
  // The broker only ever holds permission, question and dialog activities, and all carry a `state`.
  const requests = broker.activities(sessionId) as Request[];
  const settled = requests.filter((activity) => !isOpenRequest(activity) && keepsRequest(activity, sessionId));
  const open = requests.filter(isOpenRequest);
  const rows = store.activities(sessionId);
  // No request row joins the chat: its own rows are the feed, so a page of a long chat copies only itself (#465).
  if (settled.length === 0 && open.length === 0) return rows;
  return [...byTime([...rows], settled), ...open];
}

export function pagedFeed(
  store: SessionStore,
  broker: Pick<Broker, "activities">,
  sessionId: string,
  options: PageOptions,
): ActivityPage {
  return pageActivities(sessionFeed(store, broker, sessionId), options);
}

/** The detail of one feed row: built by the agent that owns the session. */
export function createSessionDetail(store: SessionStore, limits: DetailLimits): (sessionId: string, activityId: string) => ActivityDetail {
  return (sessionId, activityId) => store.detail(sessionId, activityId, limits);
}
