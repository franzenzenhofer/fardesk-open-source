import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { pngOf } from "../../test/support/pictures.js";
import type { Activity, StreamEvent } from "../contract/schema.js";
import { createBus } from "../core/bus.js";
import { attachedLine, picturePaths } from "./attachedLines.js";
import { createPictureIndex, PICTURE_INDEX_FILE } from "./pictureIndex.js";
import { createAttachmentStore } from "./store.js";
import { picturesBus, withPictures, type PictureLookup } from "./userPictures.js";

const FACTS = { width: 40, height: 30, blur: "YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw" };
const lookup: PictureLookup = (sessionId, path) => (sessionId === "s1" && path === "/p/a.png" ? FACTS : null);
const user = (text: string): Activity => ({ id: "u1", ts: "2026-11-30T10:00:00.000Z", kind: "user", text });

describe("picturePaths", () => {
  it("reads the absolute path of every attached picture line and nothing else", () => {
    const text = ["look", attachedLine("image", "/p/a.png"), attachedLine("audio", "/p/b.m4a"), attachedLine("image", "relative.png"), attachedLine("image", "/p/c.jpg")].join("\n");
    expect(picturePaths(text)).toEqual(["/p/a.png", "/p/c.jpg"]);
  });
});

describe("withPictures", () => {
  it("adds the measured pictures a user row names, in order, and only those", () => {
    const row = user(`look\n${attachedLine("image", "/p/a.png")}\n${attachedLine("image", "/p/gone.png")}`);
    expect(withPictures(row, "s1", lookup)).toEqual({ ...row, pictures: [{ path: "/p/a.png", ...FACTS }] });
  });

  it("leaves a row alone when it names no measured picture, or is no user row", () => {
    const plain = user("hello");
    expect(withPictures(plain, "s1", lookup)).toBe(plain);
    expect(withPictures(user(attachedLine("image", "/p/a.png")), "other", lookup)).not.toHaveProperty("pictures");
    const answer: Activity = { id: "a1", ts: "2026-11-30T10:00:00.000Z", kind: "assistant", text: attachedLine("image", "/p/a.png") };
    expect(withPictures(answer, "s1", lookup)).toBe(answer);
  });
});

describe("picturesBus", () => {
  it("hands activity events on with their pictures and every other event as it was", () => {
    const bus = createBus();
    const seen: StreamEvent[] = [];
    const unsubscribe = picturesBus(bus, lookup).subscribe((event) => seen.push(event));
    const ping: StreamEvent = { type: "ping", ts: "2026-11-30T10:00:00.000Z" };
    picturesBus(bus, lookup).publish({ type: "activity", sessionId: "s1", activity: user(attachedLine("image", "/p/a.png")) });
    bus.publish(ping);
    unsubscribe();
    bus.publish(ping);
    expect(seen).toEqual([{ type: "activity", sessionId: "s1", activity: { ...user(attachedLine("image", "/p/a.png")), pictures: [{ path: "/p/a.png", ...FACTS }] } }, ping]);
  });
});

describe("the attachment store's pictures", () => {
  const save = (stateDir: string, cwd: string, mediaType: string, bytes: Uint8Array): string =>
    createAttachmentStore({ stateDir }).save({ sessionId: "s1", cwd, mediaType, filename: "pic", bytes }).path;

  it("measures a picture once when it is stored and answers from the index after a restart", () => {
    const stateDir = makeTempDir("fd-pictures-");
    const path = save(stateDir, makeTempDir("fd-cwd-"), "image/png", pngOf(30, 20, [10, 200, 10, 255]));
    writeFileSync(path, "changed on disk");
    const again = createAttachmentStore({ stateDir });
    expect(again.picture("s1", path)).toMatchObject({ width: 30, height: 20 });
    expect(again.picture("s2", path)).toBeNull();
    expect(again.picture("s1", "/nowhere.png")).toBeNull();
  });

  it("measures pictures stored before soon after the first ask, one at a time, and keeps the answer, also when there is none", async () => {
    const stateDir = makeTempDir("fd-pictures-");
    const cwd = makeTempDir("fd-cwd-");
    const picture = save(stateDir, cwd, "image/png", pngOf(12, 8, [10, 10, 200, 255]));
    const second = save(stateDir, cwd, "image/png", pngOf(6, 9, [10, 10, 200, 255]));
    const gone = save(stateDir, cwd, "image/jpeg", pngOf(12, 8, [10, 10, 200, 255]));
    const sound = save(stateDir, cwd, "audio/m4a", new Uint8Array([1, 2, 3]));
    writeFileSync(join(stateDir, PICTURE_INDEX_FILE), JSON.stringify({ pictures: {} }));
    unlinkSync(gone);
    const store = createAttachmentStore({ stateDir });
    expect(store.picture("s1", picture)).toBeNull();
    expect(store.picture("s1", picture)).toBeNull();
    expect(store.picture("s1", second)).toBeNull();
    expect(store.picture("s1", gone)).toBeNull();
    expect(store.picture("s1", sound)).toBeNull();
    await vi.waitFor(() => { expect(store.picture("s1", second)).toMatchObject({ width: 6, height: 9 }); });
    expect(store.picture("s1", picture)).toMatchObject({ width: 12, height: 8 });
    const kept = (): unknown[] => Object.values((JSON.parse(readFileSync(join(stateDir, PICTURE_INDEX_FILE), "utf8")) as { pictures: Record<string, unknown> }).pictures);
    await vi.waitFor(() => { expect(kept()).toHaveLength(3); });
    expect(kept().filter((facts) => facts === null)).toHaveLength(1);
    writeFileSync(picture, "changed on disk");
    expect(createAttachmentStore({ stateDir }).picture("s1", picture)).toMatchObject({ width: 12, height: 8 });
  });

  it("starts an unreadable picture index afresh instead of failing", () => {
    const stateDir = makeTempDir("fd-pictures-");
    writeFileSync(join(stateDir, PICTURE_INDEX_FILE), "{ not json");
    expect(createPictureIndex(stateDir).get("any")).toBeUndefined();
  });
});
