import { describe, expect, it } from "vitest";
import { unlessOwned } from "./unlessOwned.js";

describe("unlessOwned", () => {
  it("passes the call on for a chat Fardesk does not run and swallows it for one it does, arguments and all", () => {
    const seen: unknown[][] = [];
    const guarded = unlessOwned({ isOwned: (sessionId) => sessionId === "mine" }, (sessionId: string, extra: number) => { seen.push([sessionId, extra]); });
    guarded("mine", 1);
    guarded("theirs", 2);
    expect(seen).toEqual([["theirs", 2]]);
  });
});
