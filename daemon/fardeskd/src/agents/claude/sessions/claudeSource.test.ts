// The Claude source on its own, without the store: facts, feed, detail, records and the change events.
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../../../test/support/claudeHome.js";
import { ENDED_ID, LIVE_ID, quietStoreDeps } from "../../../../test/support/storeDeps.js";
import type { SessionSource } from "../../types.js";
import { createClaudeSessionSource } from "./claudeSource.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

function rig(overrides: Parameters<typeof quietStoreDeps>[1] = {}): { home: ClaudeHome; source: SessionSource; changed: string[] } {
  const home = createClaudeHome();
  home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
  home.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
  home.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
  const changed: string[] = [];
  const source = createClaudeSessionSource(quietStoreDeps(home.dir, overrides), { changed: (id) => changed.push(id) });
  closers.push(() => { home.dispose(); source.close(); });
  source.refresh(false);
  return { home, source, changed };
}

describe("the Claude session source", () => {
  it("lists the live and the ended chat as facts without the overlays of the core, and finds them", () => {
    const { source } = rig();
    expect(source.list().map((facts) => facts.id).toSorted()).toEqual([ENDED_ID, LIVE_ID].toSorted());
    expect(source.find(LIVE_ID)).toMatchObject({ id: LIVE_ID, status: "idle", capabilities: expect.arrayContaining(["list", "read"]) as string[] });
    expect(source.find(LIVE_ID)).not.toHaveProperty("agent");
    expect(source.find(LIVE_ID)).not.toHaveProperty("label");
    expect(source.find("nope")).toBeUndefined();
    expect(source.unreadable()).toBe(0);
    expect(source.present?.().toSorted()).toEqual([ENDED_ID, LIVE_ID].toSorted());
  });

  it("answers the feed, the rows, the detail and the record of a session, and not_found for an unknown one", () => {
    const { source } = rig();
    for (const id of [LIVE_ID, ENDED_ID]) {
      expect(source.activities(id).length).toBeGreaterThan(0);
      expect(source.lines?.(id).length).toBeGreaterThan(0);
      expect(source.record?.(id)).toMatchObject({ transcriptPath: expect.stringContaining(id) as string });
    }
    expect(source.record?.(LIVE_ID)?.process?.pid).toBeGreaterThan(0);
    expect(source.record?.(ENDED_ID)?.process).toBeNull();
    expect(() => source.activities("nope")).toThrow("no session nope");
    expect(() => source.detail?.("nope", "x", { maxOutputLines: 5, maxDiffLines: 5 })).toThrow("no session nope");
    expect(() => source.detail?.(LIVE_ID, "no-such-row", { maxOutputLines: 5, maxDiffLines: 5 })).toThrow("No activity no-such-row");
    expect(source.record?.("nope")).toBeUndefined();
  });

  it("builds the facts of a session again on recompute, and ignores a session it does not know", () => {
    const { source } = rig();
    expect(() => { source.recompute?.(LIVE_ID); source.recompute?.("nope"); }).not.toThrow();
    expect(source.find(LIVE_ID)?.status).toBe("idle");
  });

  it("hands the sessions that left their waiting state to the core only after it has published", () => {
    const left: string[] = [];
    const { home, source } = rig({ onLeftWaiting: (id) => left.push(id) });
    const { pid } = home.addRegistry({ fixture: "busy", sessionId: LIVE_ID, overrides: { status: "waiting" } });
    source.refresh(true);
    home.removeRegistry(pid);
    source.refresh(true);
    source.refresh(true);
    expect(left).toEqual([]);
    source.afterPublish?.();
    expect(left).toEqual([LIVE_ID]);
    source.afterPublish?.();
    expect(left).toEqual([LIVE_ID]);
  });
});
