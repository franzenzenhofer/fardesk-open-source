import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createMachineLabelStore, normalizeDisplayName } from "./machineLabelStore.js";

const newPath = (): string => join(makeTempDir(), "state", "machine-label.json");

describe("machine label store", () => {
  it("starts without a display name and keeps a trimmed one across a restart", () => {
    const path = newPath();
    const store = createMachineLabelStore(path);
    expect(store.displayName()).toBeNull();
    expect(store.set("  Office Mac ")).toBe("Office Mac");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ displayName: "Office Mac" });
    expect(createMachineLabelStore(path).displayName()).toBe("Office Mac");
  });

  it("clears the name with null or an empty text", () => {
    const store = createMachineLabelStore(newPath());
    store.set("Office Mac");
    expect(store.set("   ")).toBeNull();
    expect(store.displayName()).toBeNull();
    store.set("Again");
    expect(store.set(null)).toBeNull();
  });

  it("refuses a name longer than 40 characters", () => {
    expect(() => normalizeDisplayName("x".repeat(41))).toThrow(expect.objectContaining({ code: "invalid_request" }) as Error);
    expect(normalizeDisplayName("x".repeat(40))).toHaveLength(40);
  });

  it("fails loudly on a corrupt file", () => {
    const path = newPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{"displayName": 5}');
    expect(() => createMachineLabelStore(path)).toThrow(/machine label .* is corrupt/);
  });
});
