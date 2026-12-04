// Which routes need more than the hub's usual size cap and deadline when they pass through it. One table, built from
// named route parts, so a renamed or added route cannot be left behind (the download route `attachment` was: it kept the
// 16 MB / 30 s defaults while the upload `attachments` had the large limits).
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
