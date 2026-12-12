// What the answers typed into a terminal share: the words every refusal ends with, and the requests still open.
import type { Activity } from "../../../contract/schema.js";
import type { Broker } from "../../../permissions/broker.js";

/** The end of every refusal to type: the request still waits at the computer and can be answered there. */
export const AT_COMPUTER = "answer it at the computer";

const OPEN_REQUEST_STATES: readonly string[] = ["pending", "terminal"];

/** The session's requests that still wait for an answer, on the phone or at the computer. */
export function openRequests(broker: Pick<Broker, "activities">, sessionId: string): Activity[] {
  return broker.activities(sessionId).filter((activity) => "state" in activity && OPEN_REQUEST_STATES.includes(activity.state));
}
