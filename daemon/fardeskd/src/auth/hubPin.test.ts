// The hub pin on a real file: a missing file pins nothing, a damaged one refuses every node and says so in the log.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createLogger } from "../core/log.js";
import { HUB_PIN_FILE, UNREADABLE_PIN, createHubPin } from "./hubPin.js";

const HUB = "100.64.0.1";

function pinIn(stateDir: string): { pinned: () => ReturnType<ReturnType<typeof createHubPin>["pinned"]>; lines: string[] } {
  const lines: string[] = [];
  const pin = createHubPin(stateDir, () => Date.now(), createLogger((line) => lines.push(line), () => new Date()));
  return { pinned: () => pin.pinned(HUB), lines };
}

describe("hub pin", () => {
  it("pins nothing and logs nothing when the file is missing", () => {
    const { pinned, lines } = pinIn(makeTempDir("fdp-"));
    expect(pinned()).toBeNull();
    expect(lines).toEqual([]);
  });

  it("refuses every node when the file is damaged and names the file once in the log", () => {
    const stateDir = makeTempDir("fdp-");
    writeFileSync(join(stateDir, HUB_PIN_FILE), "{ not json");
    const { pinned, lines } = pinIn(stateDir);
    expect(pinned()).toBe(UNREADABLE_PIN);
    expect(pinned()).toBe(UNREADABLE_PIN);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("hub_pin_unreadable");
    expect(lines[0]).toContain(join(stateDir, HUB_PIN_FILE));
  });
});
