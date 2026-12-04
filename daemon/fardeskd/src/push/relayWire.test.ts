import { describe, expect, it } from "vitest";
import { MAX_CIPHERTEXT_CHARS, RELAY_KEY_CHARS } from "./relayCrypto.js";

// The tie to the relay's numbers is checked on the private side (the relay's check:wire script reads this daemon's sources).
describe("relay wire constants of the daemon", () => {
  it("keeps the numbers the relay script compares against", () => {
    expect([MAX_CIPHERTEXT_CHARS, RELAY_KEY_CHARS]).toEqual([2800, 43]);
  });
});
