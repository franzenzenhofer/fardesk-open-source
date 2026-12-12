// The waits at the computer the owner dismissed (#260): kept in a state file, bounded, pruned once a wait ends.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { MAX_DISMISSALS, createAttentionDismissals } from "./attentionDismissals.js";

const fileIn = (): string => join(makeTempDir(), "attention-dismissed.json");

describe("attention dismissals", () => {
  it("holds one dismissed wait per chat, for exactly that wait, also after a restart", () => {
    const path = fileIn();
    const store = createAttentionDismissals(path);
    expect(store.isDismissed("s1", "w1")).toBe(false);
    store.dismiss("s1", "w1");
    expect(store.isDismissed("s1", "w1")).toBe(true);
    expect(store.isDismissed("s1", "w2")).toBe(false);
    expect(store.isDismissed("s2", "w1")).toBe(false);
    const again = createAttentionDismissals(path);
    expect(again.isDismissed("s1", "w1")).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ dismissed: [{ sessionId: "s1", attentionId: "w1" }] });
  });

  it("forgets a dismissal once its wait is over: the chat waits for something else, nothing, or is gone; keeps it for a chat that exists unread", () => {
    const path = fileIn();
    const store = createAttentionDismissals(path);
    store.dismiss("same", "w1");
    store.dismiss("newer", "w1");
    store.dismiss("over", "w1");
    store.dismiss("gone", "w1");
    store.dismiss("unread", "w1");
    store.keepCurrent(new Map([["same", "w1"], ["newer", "w2"], ["over", undefined]]), new Set(["same", "newer", "over", "unread"]));
    expect(store.isDismissed("same", "w1")).toBe(true);
    expect(store.isDismissed("newer", "w1")).toBe(false);
    expect(store.isDismissed("over", "w1")).toBe(false);
    expect(store.isDismissed("gone", "w1")).toBe(false);
    expect(store.isDismissed("unread", "w1")).toBe(true);
    expect(createAttentionDismissals(path).isDismissed("newer", "w1")).toBe(false);
  });

  it("does not write the file when nothing changed", () => {
    const path = fileIn();
    const store = createAttentionDismissals(path);
    store.dismiss("s1", "w1");
    writeFileSync(path, JSON.stringify({ dismissed: [{ sessionId: "s1", attentionId: "w1" }] }));
    const before = readFileSync(path, "utf8");
    store.keepCurrent(new Map([["s1", "w1"]]), new Set(["s1"]));
    store.dismiss("s1", "w1");
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("keeps at most the newest MAX_DISMISSALS", () => {
    const store = createAttentionDismissals(fileIn());
    for (let index = 0; index <= MAX_DISMISSALS; index += 1) store.dismiss(`s${index}`, "w");
    expect(store.isDismissed("s0", "w")).toBe(false);
    expect(store.isDismissed("s1", "w")).toBe(true);
    expect(store.isDismissed(`s${MAX_DISMISSALS}`, "w")).toBe(true);
  });

  it("refuses a corrupt file loudly instead of forgetting what was dismissed", () => {
    const path = fileIn();
    writeFileSync(path, JSON.stringify({ dismissed: "everything" }));
    expect(() => createAttentionDismissals(path)).toThrow(/corrupt/);
  });
});
