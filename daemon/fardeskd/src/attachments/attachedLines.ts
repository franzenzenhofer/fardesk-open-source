// The line the daemon adds to a message for each attached file, and the pictures read back out of a message's text.
import type { AttachmentKind } from "./store.js";

export const attachedLine = (kind: AttachmentKind, path: string): string => `Attached ${kind}: ${path}`;

const PICTURE_PREFIX = attachedLine("image", "");

/** The paths of the pictures a message names, in order: every `Attached image: /abs/path` line. */
export function picturePaths(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => line.startsWith(PICTURE_PREFIX))
    .map((line) => line.slice(PICTURE_PREFIX.length).trim())
    .filter((path) => path.startsWith("/"));
}
