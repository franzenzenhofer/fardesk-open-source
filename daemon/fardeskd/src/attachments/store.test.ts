import { existsSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createLogger } from "../core/log.js";
import { PICTURE_INDEX_FILE } from "./pictureIndex.js";
import { createAttachmentStore, INDEX_FILE, MAX_ATTACHMENT_BYTES, mediaInfo, safeName } from "./store.js";

const jpg = mediaInfo("image/jpeg").extension;

describe("safeName keeps one extension per file", () => {
  it.each([
    ["picture-1.jpeg", "picture-1.jpg"],
    ["PHOTO.JPEG", "PHOTO.jpg"],
    ["a.jpe", "a.jpg"],
    ["shot.JPG", "shot.JPG"],
    ["picture-1.jpg", "picture-1.jpg"],
  ])("a JPEG named %s is stored as %s", (name, expected) => {
    expect(safeName(name, jpg)).toBe(expected);
  });

  it("appends the extension when the name's own extension names another type", () => {
    expect(safeName("notes.txt", jpg)).toBe("notes.txt.jpg");
    expect(safeName("picture", jpg)).toBe("picture.jpg");
  });

  it("replaces an alias of the other accepted types too", () => {
    expect(safeName("voice.mp4", mediaInfo("audio/mp4").extension)).toBe("voice.m4a");
    expect(safeName("voice.m4a", mediaInfo("audio/m4a").extension)).toBe("voice.m4a");
    expect(safeName("memo.wave", mediaInfo("audio/wav").extension)).toBe("memo.wav");
    expect(safeName("scan.heif", mediaInfo("image/heic").extension)).toBe("scan.heic");
    expect(safeName("chart.png", mediaInfo("image/png").extension)).toBe("chart.png");
  });

  it("keeps the name of a file whose type has no extension of its own", () => {
    expect(safeName("report.pdf", mediaInfo("application/pdf").extension)).toBe("report.pdf");
    expect(safeName(null, jpg)).toBe("attachment.jpg");
  });
});

describe("where an attachment is stored", () => {
  it("says in the log why it went to the state folder instead of the chat's folder", () => {
    const stateDir = makeTempDir("fd-att-state-");
    const cwd = makeTempDir("fd-att-cwd-");
    const outside = makeTempDir("fd-att-outside-");
    mkdirSync(join(outside, "attachments"));
    symlinkSync(outside, join(cwd, ".fardesk"));
    const lines: string[] = [];
    const log = createLogger((line) => lines.push(line), () => new Date("2026-12-10T08:00:00.000Z"));
    const stored = createAttachmentStore({ stateDir, log }).save({ sessionId: "s1", cwd, mediaType: "text/plain", filename: "note.txt", bytes: new Uint8Array([104, 105]) });
    expect(stored.path.startsWith(join(stateDir, "attachments", "s1"))).toBe(true);
    expect(lines).toEqual([expect.stringContaining('"msg":"attachment_stored_in_state_folder"') as string]);
    expect(lines[0]).toContain("symbolic link");
  });
});

describe("an upload whose state cannot be written", () => {
  const png = { sessionId: "s1", mediaType: "image/png", filename: "shot.png", bytes: new Uint8Array([1, 2, 3]) };

  it("still returns the stored file when only the picture facts cannot be written (DSV-5)", () => {
    const stateDir = makeTempDir("fd-att-state-");
    const cwd = makeTempDir("fd-att-cwd-");
    // A folder where the picture index file belongs: every write of that index fails.
    mkdirSync(join(stateDir, PICTURE_INDEX_FILE, "blocked"), { recursive: true });
    const lines: string[] = [];
    const store = createAttachmentStore({ stateDir, log: createLogger((line) => lines.push(line), () => new Date()) });
    const stored = store.save({ ...png, cwd });
    expect(existsSync(stored.path)).toBe(true);
    expect(lines).toEqual([expect.stringContaining('"msg":"attachment_picture_facts_not_kept"') as string]);
    expect(store.resolve("s1", [stored.attachmentId])).toEqual([{ ...stored, sessionId: "s1" }]);
  });

  it("leaves no file and uses no quota when the attachment index cannot be written (DSV-5)", () => {
    const stateDir = makeTempDir("fd-att-state-");
    const cwd = makeTempDir("fd-att-cwd-");
    const store = createAttachmentStore({ stateDir, sessionQuotaBytes: 3 });
    mkdirSync(join(stateDir, INDEX_FILE, "blocked"), { recursive: true });
    expect(() => store.save({ ...png, cwd })).toThrow();
    expect(readdirSync(join(cwd, ".fardesk", "attachments"))).toEqual([]);
    expect(() => store.save({ ...png, cwd })).not.toThrow(/limit/);
  });
});

// The app and the CLI check the same four values before they upload (Swift: AttachmentSizeTests, #417).
describe("the size of an upload", () => {
  it("refuses 0 and MAX_ATTACHMENT_BYTES + 1 bytes and takes 1 and exactly MAX_ATTACHMENT_BYTES", () => {
    const store = createAttachmentStore({ stateDir: makeTempDir("fd-att-state-") });
    const save = (size: number): unknown => store.save({ sessionId: "s1", cwd: makeTempDir("fd-att-cwd-"), mediaType: "application/pdf", filename: "a.pdf", bytes: new Uint8Array(size) });
    expect(MAX_ATTACHMENT_BYTES).toBe(20_000_000);
    expect(() => save(0)).toThrow("attachment is empty");
    expect(() => save(MAX_ATTACHMENT_BYTES + 1)).toThrow("larger than 20 MB");
    expect(save(1)).toMatchObject({ bytes: 1 });
    expect(save(MAX_ATTACHMENT_BYTES)).toMatchObject({ bytes: MAX_ATTACHMENT_BYTES });
  });
});
