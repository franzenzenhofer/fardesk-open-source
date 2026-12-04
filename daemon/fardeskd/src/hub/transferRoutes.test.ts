// The hub's big-answer and long-action tables: upload and download of an attachment, the picture, the terminal and the
// update lifeline all get the large limits and the long deadline (the download route and `terminal` were left out).
import { describe, expect, it } from "vitest";
import { MACHINE_UPDATE_PATH, UPDATE_PACKAGE_PATH } from "../update/lifeline.js";
import { MAX_ANSWER_BYTES, answerLimitFor } from "./boundedAnswer.js";
import { isBigAnswer, isLongAction } from "./transferRoutes.js";

describe("routes that move files through the hub", () => {
  it("give the download of an attachment the same large answer limit as the upload", () => {
    const upload = "/v1/sessions/s1/attachments";
    const download = "/v1/sessions/s1/attachment?path=%2Ftmp%2Fa.png";
    expect(isBigAnswer(upload)).toBe(true);
    expect(isBigAnswer(download.split("?")[0] ?? download)).toBe(true);
    expect(answerLimitFor(download)).toBe(answerLimitFor(upload));
    expect(answerLimitFor(download)).toBeGreaterThan(MAX_ANSWER_BYTES);
  });

  it("wait long for attachments up and down, the picture, the terminal, a model call and the update lifeline", () => {
    for (const path of ["/v1/sessions/s1/attachments", "/v1/sessions/s1/attachment", "/v1/sessions/s1/image", "/v1/sessions/s1/terminal", "/v1/sessions/s1/name", "/v1/sessions/new", MACHINE_UPDATE_PATH, UPDATE_PACKAGE_PATH]) {
      expect(isLongAction(path), path).toBe(true);
    }
    for (const path of ["/v1/sessions/s1/message", "/v1/sessions/s1/activity", "/v1/machine"]) expect(isLongAction(path), path).toBe(false);
  });
});
