// Which routes need more than the hub's usual size cap and deadline when they pass through it. One table, built from
// named route parts, so a renamed or added route cannot be left behind (the download route `attachment` was: it kept the
// 16 MB / 30 s defaults while the upload `attachments` had the large limits).
import { MS_PER_SECOND } from "../core/time.js";
import { MACHINE_UPDATE_PATH, UPDATE_PACKAGE_PATH } from "../update/lifeline.js";

export const ATTACHMENT_UPLOAD_SEGMENT = "attachments";
export const ATTACHMENT_DOWNLOAD_SEGMENT = "attachment";
export const IMAGE_SEGMENT = "image";
export const TERMINAL_SEGMENT = "terminal";
const NAME_SEGMENT = "name";

const SESSION_ROUTE = /^\/v1\/sessions\/[^/]+\/([^/]+)$/;

/** True for `/v1/sessions/<id>/<segment>`. */
export function isSessionRoute(path: string, segment: string): boolean {
  return SESSION_ROUTE.exec(path)?.[1] === segment;
}

const lastSegment = (path: string): string => path.split("/").at(-1) ?? "";

/** The answer of these routes can be a picture, a file or the release package: they keep their own, larger limits. */
const BIG_ANSWER_SEGMENTS = [ATTACHMENT_UPLOAD_SEGMENT, ATTACHMENT_DOWNLOAD_SEGMENT, IMAGE_SEGMENT];
export const isBigAnswer = (path: string): boolean => path === UPDATE_PACKAGE_PATH || BIG_ANSWER_SEGMENTS.some((segment) => isSessionRoute(path, segment));

/** Actions that wait for a model, a terminal, a restart or a large transfer: they get the long deadline. */
const LONG_ACTION_SEGMENTS = new Set(["new", "resume", "takeover", "fork", "clear", NAME_SEGMENT, TERMINAL_SEGMENT, ...BIG_ANSWER_SEGMENTS]);
const LONG_ACTION_PATHS = new Set([MACHINE_UPDATE_PATH, UPDATE_PACKAGE_PATH]);
export const isLongAction = (path: string): boolean => LONG_ACTION_PATHS.has(path) || LONG_ACTION_SEGMENTS.has(lastSegment(path));

// The hub gives up on a member before the app gives up on the hub, so the app reads the hub's plain reason and not its
// own timeout (#264). The app waits 15 s for a short call, 30 s for a message, 120 s and more for the long ones.
const SHORT_TIMEOUT_MS = 12 * MS_PER_SECOND;
const MESSAGE_TIMEOUT_MS = 27 * MS_PER_SECOND;
const LONG_TIMEOUT_MS = 120 * MS_PER_SECOND;
// /compact waits up to 180 s for the compact boundary, plus a resume of an ended session first.
const COMPACT_TIMEOUT_MS = 240 * MS_PER_SECOND;
const MESSAGE_SEGMENT = "message";
const COMPACT_SEGMENT = "compact";

/** A look at a member counted away (up to 8 s) comes out of the same window: the app waits from its own start. */
const within = (deadlineMs: number, spentMs: number): number =>
  Math.max(MS_PER_SECOND, deadlineMs - Math.floor(spentMs / MS_PER_SECOND) * MS_PER_SECOND);

/** How long the hub waits for the member's answer to `path`, `spentMs` after the request reached the hub. */
export function forwardTimeoutMs(path: string, spentMs: number): number {
  if (isSessionRoute(path, COMPACT_SEGMENT)) return COMPACT_TIMEOUT_MS;
  if (isLongAction(path)) return LONG_TIMEOUT_MS;
  return within(isSessionRoute(path, MESSAGE_SEGMENT) ? MESSAGE_TIMEOUT_MS : SHORT_TIMEOUT_MS, spentMs);
}
