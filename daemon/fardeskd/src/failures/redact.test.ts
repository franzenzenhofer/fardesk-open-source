// The failure redaction against the shared list of made-up secrets (the app's cleaner and the bug report scrubber run the same list).
import { describe, expect, it } from "vitest";
import { secretSamples } from "../../test/support/secretSamples.js";
import { REDACTED, redact } from "./redact.js";

describe("the failure redaction removes every shared secret sample", () => {
  it.each(secretSamples())("$name", ({ text, pieces }) => {
    const cleaned = redact(text, []);
    expect(cleaned).toContain(REDACTED);
    for (const piece of pieces) expect(cleaned).not.toContain(piece);
    expect(cleaned).toMatch(/^refused: .* at the start$/u);
  });
});
