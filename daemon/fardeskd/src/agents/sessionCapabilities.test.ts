import { describe, expect, it } from "vitest";
import { claudeSessionCapabilities } from "./claude/sessionCapabilities.js";
import { claudeDescriptor } from "./claude/descriptor.js";

describe("claudeSessionCapabilities", () => {
  it("is the whole agent minus start for a terminal chat that works, with a tmux pane to stop it", () => {
    const caps = claudeSessionCapabilities({ status: "working", replyMode: "composer", canStop: true });
    expect(caps).toEqual(claudeDescriptor.capabilities.filter((capability) => capability !== "start" && capability !== "resume" && capability !== "takeover"));
  });

  it("offers take over, not the reply field, for a chat that runs in its terminal", () => {
    const caps = claudeSessionCapabilities({ status: "idle", replyMode: "takeover", canStop: false });
    expect(caps).toContain("takeover");
    for (const gone of ["message", "attach", "interrupt", "resume"]) expect(caps).not.toContain(gone);
  });

  it("offers resume, and no clear, compact or end, for a chat that ended", () => {
    const caps = claudeSessionCapabilities({ status: "ended", replyMode: "resume", canStop: false });
    expect(caps).toContain("resume");
    for (const gone of ["message", "interrupt", "end", "clear", "compact", "takeover"]) expect(caps).not.toContain(gone);
    expect(caps).toEqual(expect.arrayContaining(["fork", "open-terminal", "name", "read"]));
  });
});
