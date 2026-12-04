import { describe, expect, it } from "vitest";
import { startIdentity } from "./flows.js";

const REQUEST = { cwd: "/tmp", prompt: "hi", worktree: false, model: null };
const RESUMED = "d48642cf-fea4-4fd5-926f-82ed74524b6b";

describe("startIdentity", () => {
  it("gives a new chat a fixed session id", () => {
    const { extra, knownId } = startIdentity(REQUEST, {});
    expect(extra.sessionId).toBe(knownId);
    expect(extra.resume).toBeUndefined();
  });

  it("keeps an id the request asks for", () => {
    expect(startIdentity({ ...REQUEST, sessionId: RESUMED }, {}).knownId).toBe(RESUMED);
  });

  // Claude Code exits with "--session-id with --continue or --resume also needs --fork-session" (coordinator, 2026-11-27).
  it("never sends a session id next to resume", () => {
    const { extra, knownId } = startIdentity(REQUEST, { resume: RESUMED, title: "Coordinator" });
    expect(extra.sessionId).toBeUndefined();
    expect(extra.resume).toBe(RESUMED);
    expect(knownId).toBe(RESUMED);
  });
});
