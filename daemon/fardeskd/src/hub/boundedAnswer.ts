// A member's answer is read into the hub's memory with a cap (SEC-15): a member that answers with gigabytes gets a 502.
// The reader itself is shared with every other fleet call (core/boundedRead.ts, L-4).
import { MAX_ATTACHMENT_BYTES } from "../attachments/store.js";
import { MAX_ANSWER_BYTES } from "../core/boundedRead.js";
import { MAX_IMAGE_BYTES } from "../service/imageStore.js";
import { MAX_UPDATE_PACKAGE_BYTES } from "../update/updater.js";
import { isBigAnswer } from "./transferRoutes.js";

export { MAX_ANSWER_BYTES, readBoundedAnswer } from "../core/boundedRead.js";

/** Pictures, attachments (up and down) and the release package keep their own, larger limits (transferRoutes.ts). */
export const answerLimitFor = (path: string): number =>
  isBigAnswer(path.split("?")[0] ?? path) ? Math.max(MAX_ANSWER_BYTES, MAX_ATTACHMENT_BYTES, MAX_IMAGE_BYTES, MAX_UPDATE_PACKAGE_BYTES) : MAX_ANSWER_BYTES;
