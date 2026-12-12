import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { NO_LABEL, createLabelStore } from "./labelStore.js";

const IMAGE_A = "0123456789abcdef";
const IMAGE_B = "fedcba9876543210";

function expectConflict(action: () => unknown): void {
  expect(action).toThrow(expect.objectContaining({ code: "conflict" }) as Error);
}

const newPath = (): string => join(makeTempDir(), "state", "labels.json");
const onDisk = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

describe("label store", () => {
  it("answers no label for an unknown session", () => {
    expect(createLabelStore(newPath()).get("a")).toEqual(NO_LABEL);
  });

  it("applies a patch: only the keys present change", () => {
    const store = createLabelStore(newPath());
    expect(store.patch("a", { name: "  Release work  ", color: "#1AA1FB" })).toEqual({ name: "Release work", color: "#1AA1FB", pinned: false, image: null });
    expect(store.patch("a", { pinned: true })).toEqual({ name: "Release work", color: "#1AA1FB", pinned: true, image: null });
    expect(store.patch("a", { color: "#F965B5" })).toEqual({ name: "Release work", color: "#F965B5", pinned: true, image: null });
    expect(store.get("a")).toEqual({ name: "Release work", color: "#F965B5", pinned: true, image: null });
  });

  it("stores an empty name as null and clears keys with null", () => {
    const store = createLabelStore(newPath());
    store.patch("a", { name: "Named", color: "#0B9371" });
    expect(store.patch("a", { name: "   " })).toEqual({ name: null, color: "#0B9371", pinned: false, image: null });
    expect(store.patch("a", { color: null })).toEqual(NO_LABEL);
    expect(store.patch("a", { name: null })).toEqual(NO_LABEL);
  });

  it("removes the entry once name and colour are null and pinned is false", () => {
    const path = newPath();
    const store = createLabelStore(path);
    store.patch("a", { pinned: true });
    store.patch("b", { name: "Keep" });
    expect(onDisk(path)).toEqual({ labels: { a: { name: null, color: null, pinned: true, image: null }, b: { name: "Keep", color: null, pinned: false, image: null } } });
    store.patch("a", { pinned: false });
    expect(onDisk(path)).toEqual({ labels: { b: { name: "Keep", color: null, pinned: false, image: null } } });
  });

  it("keeps an image through name, colour and pin changes and clearing them", () => {
    const path = newPath();
    const store = createLabelStore(path);
    store.setImage("a", "0123456789abcdef", "user");
    store.patch("a", { name: "Named", color: "#1AA1FB", pinned: true });
    expect(store.get("a").image).toBe("0123456789abcdef");
    store.patch("a", { name: null, color: null, pinned: false });
    expect(onDisk(path)).toEqual({ labels: { a: { name: null, color: null, pinned: false, image: "0123456789abcdef" } } });
    store.setImage("a", null, "user");
    expect(onDisk(path)).toEqual({ labels: {} });
  });

  it("marks an automatic name and picture, and the user's own write removes the mark", () => {
    const store = createLabelStore(newPath());
    expect(store.patch("a", { name: "Export bug", by: "auto" })).toEqual({ ...NO_LABEL, name: "Export bug", nameSource: "auto" });
    expect(store.setImage("a", IMAGE_A, "auto")).toMatchObject({ image: IMAGE_A, imageSource: "auto" });
    expect(store.patch("a", { name: "Export bug, round two", by: "auto" }).name).toBe("Export bug, round two");
    expect(store.patch("a", { name: "My name" })).toEqual({ ...NO_LABEL, name: "My name", image: IMAGE_A, imageSource: "auto" });
    expect(store.setImage("a", IMAGE_B, "user")).toEqual({ ...NO_LABEL, name: "My name", image: IMAGE_B });
  });

  it("keeps an emoji word-game pair, keeps it through other changes, and clears it with null", () => {
    const path = newPath();
    const store = createLabelStore(path);
    expect(store.patch("a", { emoji: { main: "🦈", companion: "🐕" }, by: "auto" }).emoji).toEqual({ main: "🦈", companion: "🐕" });
    expect(store.patch("a", { name: "Shark", color: "#0B9371" }).emoji).toEqual({ main: "🦈", companion: "🐕" });
    expect(createLabelStore(path).get("a").emoji).toEqual({ main: "🦈", companion: "🐕" });
    store.patch("a", { name: null, color: null });
    expect(store.patch("a", { emoji: null }).emoji).toBeUndefined();
    expect(store.get("a")).toEqual(NO_LABEL);
  });

  it("refuses an automatic emoji pair over a picture the user chose, unless the user asked for it", () => {
    const store = createLabelStore(newPath());
    store.setImage("a", IMAGE_A, "user");
    expectConflict(() => store.patch("a", { emoji: { main: "🐘", companion: "👖" }, by: "auto" }));
    expect(store.patch("a", { emoji: { main: "🐘", companion: "👖" }, by: "auto-on-request" }).emoji).toEqual({ main: "🐘", companion: "👖" });
  });

  it("drops the photo when a pair is set: one picture choice, so the requested pair is what the app shows (#319)", () => {
    const store = createLabelStore(newPath());
    store.setImage("a", IMAGE_A, "user");
    const pair = { main: "🐘", companion: "👖" };
    expect(store.patch("a", { emoji: pair, by: "auto-on-request" })).toEqual({ ...NO_LABEL, emoji: pair });
    store.setImage("b", IMAGE_A, "auto");
    expect(store.patch("b", { emoji: pair, by: "auto" })).toEqual({ ...NO_LABEL, imageSource: "auto", emoji: pair });
  });

  it("checks the right to write a picture without changing the label (#318)", () => {
    const path = newPath();
    const store = createLabelStore(path);
    store.setImage("a", IMAGE_A, "user");
    expectConflict(() => { store.checkImageWrite("a", "auto"); });
    store.checkImageWrite("a", "auto-on-request");
    store.checkImageWrite("a", "user");
    store.checkImageWrite("unlabelled", "auto");
    expect(createLabelStore(path).get("a")).toEqual({ ...NO_LABEL, image: IMAGE_A });
  });

  it("never lets an automatic write replace or clear an emoji pair the user set, also without an image", () => {
    const path = newPath();
    const store = createLabelStore(path);
    const pair = { main: "🦈", companion: "🐕" };
    store.patch("a", { emoji: pair });
    expect(store.get("a")).toEqual({ ...NO_LABEL, emoji: pair });
    expectConflict(() => store.patch("a", { emoji: { main: "🐘", companion: "👖" }, by: "auto" }));
    expectConflict(() => store.patch("a", { emoji: null, by: "auto" }));
    expectConflict(() => store.setImage("a", IMAGE_A, "auto"));
    expect(store.get("a").emoji).toEqual(pair);
  });

  it("treats a pair stored before pairs had a source as the user's, and an automatic pair as replaceable", () => {
    const path = newPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ labels: { old: { name: null, color: null, pinned: false, image: null, emoji: { main: "🦈", companion: "🐕" } } } }));
    const store = createLabelStore(path);
    expectConflict(() => store.patch("old", { emoji: { main: "🐘", companion: "👖" }, by: "auto" }));
    const next = { main: "🐘", companion: "👖" };
    expect(store.patch("fresh", { emoji: { main: "🦈", companion: "🐕" }, by: "auto" })).toMatchObject({ imageSource: "auto" });
    expect(store.patch("fresh", { emoji: next, by: "auto" }).emoji).toEqual(next);
    expect(store.patch("fresh", { emoji: { main: "🦈", companion: "🐕" } })).not.toHaveProperty("imageSource");
    expectConflict(() => store.patch("fresh", { emoji: next, by: "auto" }));
  });

  it("refuses an automatic write onto a name or picture the user chose, and changes nothing", () => {
    const path = newPath();
    const store = createLabelStore(path);
    store.patch("a", { name: "My name" });
    store.setImage("a", IMAGE_A, "user");
    const before = onDisk(path);
    expectConflict(() => store.patch("a", { name: "Auto name", by: "auto" }));
    expectConflict(() => store.patch("a", { name: "", by: "auto" }));
    expectConflict(() => store.setImage("a", IMAGE_B, "auto"));
    expectConflict(() => store.setImage("a", null, "auto"));
    expect(onDisk(path)).toEqual(before);
  });

  it("a label stored before sources existed counts as the user's", () => {
    const path = newPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ labels: { a: { name: "Old name", color: null, pinned: false, image: IMAGE_A } } }));
    const store = createLabelStore(path);
    expectConflict(() => store.patch("a", { name: "Auto name", by: "auto" }));
    expectConflict(() => store.setImage("a", IMAGE_B, "auto"));
  });

  it("replaces the user's choice when the user asked for it, and the result is the user's choice too", () => {
    const store = createLabelStore(newPath());
    store.patch("a", { name: "My name" });
    store.setImage("a", IMAGE_A, "user");
    // No "auto" mark: an app that draws its own default pictures shows only a picture that is not marked automatic.
    const named = store.patch("a", { name: "Asked-for name", by: "auto-on-request" });
    expect(named).toMatchObject({ name: "Asked-for name" });
    expect(named.nameSource).toBeUndefined();
    const pictured = store.setImage("a", IMAGE_B, "auto-on-request");
    expect(pictured).toMatchObject({ image: IMAGE_B });
    expect(pictured.imageSource).toBeUndefined();
    expectConflict(() => store.patch("a", { name: "Auto name", by: "auto" }));
    expectConflict(() => store.setImage("a", IMAGE_A, "auto"));
  });

  it("a picture or name asked for over an automatic one loses the automatic mark", () => {
    const store = createLabelStore(newPath());
    store.patch("a", { name: "Auto", by: "auto" });
    store.setImage("a", IMAGE_A, "auto");
    expect(store.setImage("a", IMAGE_B, "auto-on-request").imageSource).toBeUndefined();
    expect(store.patch("a", { name: "Asked", by: "auto-on-request" }).nameSource).toBeUndefined();
    expect(store.patch("b", { emoji: { main: "🐘", companion: "👖" }, by: "auto-on-request" }).imageSource).toBeUndefined();
  });

  it("an automatic write leaves colour and pin as they are, and a cleared value hands the part back", () => {
    const store = createLabelStore(newPath());
    store.patch("a", { color: "#1AA1FB", pinned: true });
    expect(store.patch("a", { name: "Auto", by: "auto" })).toEqual({ name: "Auto", color: "#1AA1FB", pinned: true, image: null, nameSource: "auto" });
    expect(store.patch("a", { name: null })).toEqual({ name: null, color: "#1AA1FB", pinned: true, image: null });
    expect(store.patch("a", { name: "Auto again", by: "auto" }).nameSource).toBe("auto");
  });

  it("reads a label stored before chat images existed as image null", () => {
    const path = newPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ labels: { a: { name: "Old", color: null, pinned: false } } }));
    expect(createLabelStore(path).get("a")).toEqual({ name: "Old", color: null, pinned: false, image: null });
  });

  it("survives a reload", () => {
    const path = newPath();
    createLabelStore(path).patch("a", { name: "Persisted", color: "#8F36C5", pinned: true });
    expect(createLabelStore(path).get("a")).toEqual({ name: "Persisted", color: "#8F36C5", pinned: true, image: null });
  });

  it("fails loudly on a corrupt file", () => {
    const path = newPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ labels: { a: { name: null, color: "#ff0000", pinned: true } } }));
    expect(() => createLabelStore(path)).toThrow(/label store/);
  });
});
