import { describe, expect, it } from "vitest";
import { ENDED_ID, LIVE_ID, quietStoreDeps, storeRig } from "../../test/support/storeDeps.js";
import { createSessionStore } from "./store.js";

const { tracker, open } = storeRig();

describe("sessions of two Claude homes (#61)", () => {
  it("names the home of every session, live or ended, by its configured name and never by its path", () => {
    const work = tracker.newHome();
    const other = tracker.newHome();
    work.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    work.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
    other.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
    const claudeHomes = [{ path: work.dir, name: "work" }, { path: other.dir, name: "other" }];
    const store = createSessionStore(quietStoreDeps(work.dir, { claudeHomes }));
    open.push(store);
    expect(new Map(store.list().map((session) => [session.id, session.home]))).toEqual(new Map([[LIVE_ID, "work"], [ENDED_ID, "other"]]));
    expect(JSON.stringify(store.list())).not.toContain(work.dir);
    expect(store.get(ENDED_ID).home).toBe(other.dir);
  });

  it("follows a home that is renamed in the shared list", () => {
    const work = tracker.newHome();
    work.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
    const claudeHomes = [{ path: work.dir, name: "work" }];
    const store = createSessionStore(quietStoreDeps(work.dir, { claudeHomes }));
    open.push(store);
    claudeHomes.splice(0, 1, { path: work.dir, name: "renamed" });
    store.refresh();
    expect(store.list().map((session) => session.home)).toEqual(["renamed"]);
  });
});
