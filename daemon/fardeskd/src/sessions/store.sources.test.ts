// The store as a multiplexer (AA-5): sources of agents the core has never heard of are listed, decorated, published,
// routed to and isolated from each other, with no word of any concrete agent in the core.
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { factsOf } from "../../test/support/sessionFacts.js";
import { createAutoColourStore } from "../colour/autoColourStore.js";
import { quietStoreDeps } from "../../test/support/storeDeps.js";
import type { SessionFacts, SessionSource } from "../agents/types.js";
import type { StreamEvent } from "../contract/schema.js";
import { createLogger } from "../core/log.js";
import { createAttentionDismissals } from "../service/attentionDismissals.js";
import { NO_LABEL } from "../service/labelStore.js";
import { createSessionStore } from "./store.js";
import type { SessionStore, StoreDeps } from "./store.js";

const stores: SessionStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

type FakeSource = SessionSource & { facts: SessionFacts[]; calls: string[]; failRefresh: boolean };

/** A source with nothing but the required methods: what a new agent has to write first. */
function fakeSource(...facts: SessionFacts[]): FakeSource {
  const source: FakeSource = {
    facts,
    calls: [],
    failRefresh: false,
    refresh(full): void {
      source.calls.push(full ? "refresh:full" : "refresh");
      if (source.failRefresh) throw new Error("this source cannot be read");
    },
    list: () => source.facts,
    find: (id) => source.facts.find((candidate) => candidate.id === id),
    activities: () => [],
    unreadable: () => 2,
    close(): void { source.calls.push("close"); },
  };
  return source;
}

function build(sources: { agent: string; source: SessionSource }[], overrides: Partial<StoreDeps> = {}): { store: SessionStore; events: StreamEvent[]; deps: StoreDeps; logs: string[] } {
  const logs: string[] = [];
  const deps = quietStoreDeps("/no/such/home", { log: createLogger((line) => logs.push(line), () => new Date()), ...overrides });
  const events: StreamEvent[] = [];
  deps.bus.subscribe((event) => events.push(event));
  const store = createSessionStore(deps, sources);
  stores.push(store);
  return { store, events, deps, logs };
}

describe("a source of an agent the core does not know", () => {
  it("is listed with its agent id and the overlays of the core, found, and published once", () => {
    const label = { ...NO_LABEL, name: "Mine" };
    const source = fakeSource(factsOf("a1"));
    const { store, events } = build([{ agent: "future", source }], { labelOf: () => label, isMuted: () => true, autoColors: { get: () => "#3366FF", assign: () => undefined } });
    expect(store.list()).toMatchObject([{ id: "a1", agent: "future", label, muted: true, autoColor: "#3366FF", capabilities: ["list", "read"] }]);
    expect(store.find("a1")).toMatchObject({ agent: "future", transcriptPath: null, process: null, permissionMode: null, home: null });
    expect(store.find("nope")).toBeUndefined();
    expect(events.filter((event) => event.type === "session")).toHaveLength(1);
    store.poll();
    expect(events.filter((event) => event.type === "session")).toHaveLength(1);
  });

  it("answers lines, activities and detail by routing to its source, and not_found where it has none", () => {
    const { store } = build([{ agent: "future", source: fakeSource(factsOf("a1")) }]);
    expect(store.lines("a1")).toEqual([]);
    expect(store.activities("a1")).toEqual([]);
    expect(() => store.detail("a1", "x", { maxOutputLines: 1, maxDiffLines: 1 })).toThrow("No activity x");
    expect(() => store.detail("nope", "x", { maxOutputLines: 1, maxDiffLines: 1 })).toThrow("no session nope");
    expect(() => store.activities("nope")).toThrow("no session nope");
  });

  it("is refreshed in full by refresh and not in full by poll, and counts its unreadable sessions", () => {
    const source = fakeSource(factsOf("a1"));
    const { store } = build([{ agent: "future", source }]);
    store.refresh();
    store.poll();
    expect(source.calls).toEqual(["refresh", "refresh:full", "refresh"]);
    expect(store.unreadable()).toBe(2);
  });

  it("publishes a change it announces, and rebuilds through recompute before it publishes", () => {
    const source = fakeSource(factsOf("a1"));
    const rebuilt: string[] = [];
    source.recompute = (id): void => {
      rebuilt.push(id);
      source.facts = [factsOf(id, { title: "rebuilt" })];
    };
    const { store, events } = build([{ agent: "future", source }]);
    source.facts = [factsOf("a1", { title: "grown" })];
    store.changed("a1");
    expect(store.find("a1")?.summary.title).toBe("grown");
    store.recompute("a1");
    expect(rebuilt).toEqual(["a1"]);
    expect(store.find("a1")?.summary.title).toBe("rebuilt");
    expect(events.filter((event) => event.type === "session")).toHaveLength(3);
    store.changed("unknown");
    store.recompute("unknown");
    expect(events.filter((event) => event.type === "session")).toHaveLength(3);
  });

  it("keeps the facts of its own in the record, and runs afterPublish after the session events", () => {
    const source = fakeSource(factsOf("a1"));
    const order: string[] = [];
    source.record = (): ReturnType<NonNullable<SessionSource["record"]>> => ({ transcriptPath: "/x.jsonl", process: null, permissionMode: "plan", home: "/h" });
    source.lines = (): number[] => [1, 2];
    source.afterPublish = (): void => { order.push(`after:${order.filter((entry) => entry.startsWith("session")).length}`); };
    const { store, deps } = build([{ agent: "future", source }]);
    order.length = 0;
    deps.bus.subscribe((event) => { if (event.type === "session") order.push("session"); });
    source.facts = [factsOf("a1", { title: "newer" })];
    store.refresh();
    expect(order).toEqual(["session", "after:1"]);
    expect(store.get("a1")).toMatchObject({ transcriptPath: "/x.jsonl", permissionMode: "plan", home: "/h" });
    expect(store.lines("a1")).toEqual([1, 2]);
  });
});

describe("several sources", () => {
  it("merge into one list, newest first within a status, and offer the folders of all of them", () => {
    const first = fakeSource(factsOf("a1", { updatedAt: "2026-11-24T10:01:00.000Z" }));
    const second = fakeSource(factsOf("b1", { status: "working", updatedAt: "2026-11-24T10:00:00.000Z" }));
    const { store } = build([{ agent: "one", source: first }, { agent: "two", source: second }]);
    expect(store.list().map((session) => [session.id, session.agent])).toEqual([["b1", "two"], ["a1", "one"]]);
    expect(store.recentFolders().folders.map((folder) => folder.path)).toEqual(["/work/a1", "/work/b1"]);
  });

  it("keep the first source when two list one id, and log the clash once, and again when it comes back", () => {
    const second = fakeSource(factsOf("same", { title: "second" }));
    const { store, logs } = build([{ agent: "one", source: fakeSource(factsOf("same", { title: "first" })) }, { agent: "two", source: second }]);
    const clashes = (): number => logs.filter((line) => line.includes("session_id_collision")).length;
    store.poll();
    store.poll();
    expect(store.list()).toMatchObject([{ id: "same", agent: "one", title: "first" }]);
    expect(clashes()).toBe(1);
    second.facts = [];
    store.poll();
    second.facts = [factsOf("same")];
    store.poll();
    expect(clashes()).toBe(2);
  });

  it("do not stop each other: a source that fails is logged, the others are still read, and an asked-for refresh reports it", () => {
    const broken = fakeSource(factsOf("a1"));
    const healthy = fakeSource(factsOf("b1"));
    const { store, logs } = build([{ agent: "one", source: broken }, { agent: "two", source: healthy }]);
    broken.failRefresh = true;
    healthy.facts = [factsOf("b1"), factsOf("b2")];
    store.poll();
    expect(store.list().map((session) => session.id).toSorted()).toEqual(["a1", "b1", "b2"]);
    expect(logs.filter((line) => line.includes("session_refresh_failed"))).toHaveLength(1);
    expect(() => { store.refresh(); }).toThrow("this source cannot be read");
  });

  it("report a failure that is not an Error the same way", () => {
    const broken = fakeSource();
    broken.refresh = (): void => { throw "a plain string" as unknown as Error; };
    expect(() => build([{ agent: "one", source: broken }])).toThrow("a plain string");
  });

  it("leave a session alone when its source no longer knows it at an announced change", () => {
    const source = fakeSource(factsOf("a1"));
    const { store } = build([{ agent: "one", source }]);
    source.facts = [];
    store.changed("a1");
    expect(store.find("a1")?.summary.title).toBe("a1");
  });

  it("fail fast when a source cannot be read at the start", () => {
    const broken = fakeSource();
    broken.failRefresh = true;
    expect(() => build([{ agent: "one", source: broken }])).toThrow("this source cannot be read");
  });

  it("keep the stored colour of a session that exists but is not listed yet, and close every source", () => {
    const source = fakeSource(factsOf("a1"));
    source.present = (): string[] => ["a1", "unread"];
    const assigned: string[][] = [];
    const { store } = build([{ agent: "one", source }], { autoColors: { get: () => null, assign: (_read, present): void => { assigned.push([...present].toSorted()); } } });
    expect(assigned).toEqual([["a1", "unread"]]);
    store.close();
    expect(source.calls.at(-1)).toBe("close");
  });

  it("keep a dismissed wait of a chat that exists but could not be read in one refresh (DSC-16)", () => {
    const waiting = factsOf("a1", { status: "waiting", attentionId: "w1" });
    const source = fakeSource(waiting);
    source.present = (): string[] => ["a1"];
    const dismissals = createAttentionDismissals(join(makeTempDir("fd-store-dismiss-"), "attention-dismissed.json"));
    const { store } = build([{ agent: "one", source }], { dismissals });
    dismissals.dismiss("a1", "w1");
    source.facts = [];
    store.poll();
    expect(dismissals.isDismissed("a1", "w1")).toBe(true);
    source.facts = [waiting];
    store.poll();
    expect(store.find("a1")?.summary.attentionDismissed).toBe(true);
  });
});

describe("a poll whose publishing fails (#288)", () => {
  it("logs a state file that cannot be written, does not throw, serves the list of before, and catches up", () => {
    const folder = makeTempDir("fd-store-state-");
    const source = fakeSource(factsOf("a1"));
    const { store, logs } = build([{ agent: "one", source }], { autoColors: createAutoColourStore(join(folder, "colours.json")) });
    source.facts = [factsOf("a1"), factsOf("b1")];
    chmodSync(folder, 0o500);
    try {
      expect(() => { store.poll(); }).not.toThrow();
    } finally {
      chmodSync(folder, 0o700);
    }
    expect(store.list().map((session) => session.id)).toEqual(["a1"]);
    expect(logs.filter((line) => line.includes("session_publish_failed"))).toHaveLength(1);
    store.poll();
    expect(store.list().map((session) => session.id).toSorted()).toEqual(["a1", "b1"]);
  });

  it("keeps the whole list of before when a summary fails half way", () => {
    const source = fakeSource(factsOf("a1"), factsOf("b1"));
    let failing = false;
    const { store, logs } = build([{ agent: "one", source }], { isMuted: (id) => { if (failing && id === "b1") throw new Error("mute state unreadable"); return false; } });
    failing = true;
    source.facts = [factsOf("a1", { title: "newer" }), factsOf("b1")];
    expect(() => { store.poll(); }).not.toThrow();
    expect(store.list().map((session) => [session.id, session.title]).toSorted()).toEqual([["a1", "a1"], ["b1", "b1"]]);
    expect(logs.some((line) => line.includes("mute state unreadable"))).toBe(true);
    expect(() => { store.refresh(); }).toThrow("mute state unreadable");
  });
});
