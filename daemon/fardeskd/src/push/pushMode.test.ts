import { describe, expect, it } from "vitest";
import { configSchema } from "../config/config.js";
import { resolvePushMode } from "./pushMode.js";

const push = (mode?: "direct" | "relay" | "off"): Parameters<typeof resolvePushMode>[0] => configSchema.parse({ name: "m", token: "t".repeat(32), push: mode === undefined ? {} : { mode } }).push;

describe("push mode", () => {
  it("keeps a machine with its own APNs key on direct pushes and moves a fresh install to the relay", () => {
    expect(resolvePushMode(push(), true)).toBe("direct");
    expect(resolvePushMode(push(), false)).toBe("relay");
  });

  it("obeys an explicit mode whatever the key", () => {
    for (const mode of ["direct", "relay", "off"] as const) {
      expect(resolvePushMode(push(mode), true)).toBe(mode);
      expect(resolvePushMode(push(mode), false)).toBe(mode);
    }
  });

  it("refuses a mode the config does not know", () => {
    expect(() => configSchema.parse({ name: "m", token: "t".repeat(32), push: { mode: "carrier-pigeon" } })).toThrow();
  });
});
