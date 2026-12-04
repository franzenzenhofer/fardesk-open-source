import { describe, expect, it } from "vitest";
import { parseElapsed, startedBefore } from "./processIdentity.js";

describe("parseElapsed", () => {
  it("reads the three shapes of ps etime as seconds", () => {
    expect(parseElapsed("  05:10\n")).toBe(310);
    expect(parseElapsed("1:05:10")).toBe(3910);
    expect(parseElapsed("2-01:00:00")).toBe(2 * 86_400 + 3600);
  });

  it("answers null for anything else", () => {
    expect(parseElapsed("")).toBeNull();
    expect(parseElapsed("ps: error")).toBeNull();
  });
});

describe("startedBefore (real ps)", () => {
  it("holds for this very process against an entry written now, and not against one written long before it started", async () => {
    expect(await startedBefore(process.pid, Date.now())).toBe(true);
    expect(await startedBefore(process.pid, Date.now() - 365 * 86_400_000)).toBe(false);
  });

  it("counts a pid that ps cannot read as not the same process", async () => {
    expect(await startedBefore(2_147_483_000, Date.now())).toBe(false);
  });
});
