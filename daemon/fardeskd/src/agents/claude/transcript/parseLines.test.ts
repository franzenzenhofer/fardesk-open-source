import { describe, expect, it } from "vitest";
import { titleLine } from "../../../../test/support/transcriptLines.js";
import { createParseStats } from "./lineSchema.js";
import { parseLines } from "./parseLines.js";

const RAW = [titleLine("a"), JSON.stringify({ type: "attachment" }), "", "not json", titleLine("b")];

describe("parseLines", () => {
  it("keeps the lines the feed needs, in order, and counts the dropped ones", () => {
    const stats = createParseStats();
    const lines = parseLines(RAW, stats);
    expect(lines.map((line) => (line.type === "title" ? line.title : line.type))).toEqual(["a", "b"]);
    expect(stats).toEqual({ parsed: 2, blank: 1, invalid: 1, skipped: 1 });
  });

  it("adds up over calls that share one count, and works without one", () => {
    const stats = createParseStats();
    parseLines(RAW.slice(0, 2), stats);
    parseLines(RAW.slice(2), stats);
    expect(stats).toEqual({ parsed: 2, blank: 1, invalid: 1, skipped: 1 });
    expect(parseLines(RAW)).toHaveLength(2);
  });
});
