import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import type { StoredAttachment } from "../../../attachments/store.js";
import { MAX_IMAGE_BLOCK_BYTES, composeText, imageBlocks } from "./compose.js";

function stored(path: string, mediaType: string, bytes: number): StoredAttachment {
  return { sessionId: "s1", attachmentId: path, path, mediaType, bytes };
}

describe("composeText", () => {
  it("is the text alone without attachments and gains one line per file with its path", () => {
    expect(composeText("hi", [])).toBe("hi");
    expect(composeText("hi", [stored("/a/pic.png", "image/png", 3), stored("/a/note.m4a", "audio/mp4", 4)])).toBe("hi\nAttached image: /a/pic.png\nAttached audio: /a/note.m4a");
  });
});

describe("imageBlocks", () => {
  it("sends pictures up to the size limit as base64 and leaves every other file to its path", () => {
    const dir = makeTempDir("fd-compose-");
    const picture = join(dir, "pic.png");
    writeFileSync(picture, Buffer.from("png-bytes"));
    const blocks = imageBlocks([stored(picture, "image/png", 9), stored(join(dir, "huge.png"), "image/png", MAX_IMAGE_BLOCK_BYTES + 1), stored(join(dir, "note.m4a"), "audio/mp4", 4)]);
    expect(blocks).toEqual([{ mediaType: "image/png", data: Buffer.from("png-bytes").toString("base64") }]);
  });
});
