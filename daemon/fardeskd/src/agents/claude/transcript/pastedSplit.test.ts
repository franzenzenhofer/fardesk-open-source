// #266: a long message that Claude Code split into a paste chunk and typed keys reads back as the text that was typed.
import { describe, expect, it } from "vitest";
import { parseFixture, user } from "../../../../test/support/transcriptLines.js";
import type { UserLine } from "./lineTypes.js";
import { mapActivities } from "./mapper.js";
import { userRowOf } from "./userText.js";

function userLine(content: unknown): UserLine {
  const line = user(1, content);
  if (line.type !== "user") throw new Error("expected a user line");
  return line;
}

describe("a long message Claude Code split into a paste and typed keys (fixture 33)", () => {
  const rows = mapActivities(parseFixture("33-long-message-split-paste"), { cwd: "/Users/dev/project" });
  const own = rows.flatMap((row) => (row.kind === "user" ? [row.text] : []));

  it("shows both copies as the text that was typed, joined where the paste chunk ended", () => {
    expect(own).toHaveLength(4);
    const [, queued, , typed] = own;
    expect(queued).toBe(typed);
    expect(queued).toContain("we see actually what the time series shows");
    expect(queued).not.toMatch(/\n|pasted_content/);
    expect(queued).toHaveLength(1507);
  });

  it("drops only the wrapper's own line breaks, never the writer's", () => {
    const tag = (inner: string): string => `<pasted_content id="a1">\n${inner}\n</pasted_content id="a1">`;
    expect(userRowOf(userLine(`\n\n${tag("we see ac")}\n\ntually`))?.text).toBe("we see actually");
    expect(userRowOf(userLine(`intro\n\n${tag("middle")}\n\nend`))?.text).toBe("intromiddleend");
    expect(userRowOf(userLine(`one\n${tag("two\n\nthree")}\nfour`))?.text).toBe("one\ntwo\n\nthree\nfour");
    expect(userRowOf(userLine(`${tag("a")}\n\n${tag("b")}`))?.text).toBe("ab");
  });
});
