// The time units every module needs, named once (a copy per file had drifted into six places).
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
/** The usual deadline of one request to another machine of the fleet. */
export const PEER_REQUEST_TIMEOUT_MS = 15 * MS_PER_SECOND;
