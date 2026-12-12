// The notifier's memories per session do not outlive the session: an ended session leaves no entry (#391).
import { describe, expect, it } from "vitest";
import { session } from "../../test/support/notifierRig.js";
import type { SessionStatus, SessionSummary } from "../contract/schema.js";
import { createAttentionWatch } from "./attentionWatch.js";
import { justEnded } from "./notifier.js";

describe("justEnded", () => {
  it("says when a known session ended, and keeps no entry for it", () => {
    const last = new Map<string, SessionStatus>();
    expect(justEnded(last, session("working"))).toBe(false);
    expect(last.size).toBe(1);
    expect(justEnded(last, session("ended"))).toBe(true);
    expect(last.size).toBe(0);
    expect(justEnded(last, session("ended"))).toBe(false);
    expect(last.size).toBe(0);
  });

  it("says nothing for a session first seen as ended", () => {
    const last = new Map<string, SessionStatus>();
    expect(justEnded(last, session("ended", "s2"))).toBe(false);
    expect(last.size).toBe(0);
  });
});

describe("the attention watch", () => {
  it("keeps nothing of a session that stalled and ended while it still counted as stalled", () => {
    const told: string[] = [];
    const watch = createAttentionWatch({ terminalWaitAfterMs: 60_000, current: () => undefined, alreadyToldWaiting: () => false, now: Date.now, tell: (sessionId) => { told.push(sessionId); } });
    const stalled: SessionSummary = { ...session("working"), stalledSince: new Date(Date.now() - 600_000).toISOString() };
    watch.onSession(session("working"));
    watch.onSession(stalled);
    expect(told).toEqual(["s1"]);
    expect(watch.tracked()).toBeGreaterThan(0);
    watch.onSession({ ...session("ended"), stalledSince: stalled.stalledSince });
    expect(watch.tracked()).toBe(0);
    watch.close();
  });

  it("keeps nothing of a session that waited at the computer and then ended", () => {
    const watch = createAttentionWatch({ terminalWaitAfterMs: 60_000, current: () => undefined, alreadyToldWaiting: () => false, now: Date.now, tell: () => undefined });
    watch.onSession({ ...session("waiting"), waitingFor: "terminal" });
    expect(watch.tracked()).toBe(1);
    watch.onSession(session("ended"));
    expect(watch.tracked()).toBe(0);
    watch.close();
  });
});
