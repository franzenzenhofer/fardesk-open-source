import { describe, expect, it } from "vitest";
import { mediaInfo, safeName } from "./store.js";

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
