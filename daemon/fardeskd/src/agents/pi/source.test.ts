// The pi session source over real session files in a temp pi home.
import { chmodSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPiHome, piLine } from "../../../test/support/piHome.js";
import { quietStoreDeps } from "../../../test/support/storeDeps.js";
import type { StreamEvent } from "../../contract/schema.js";
import { createBus } from "../../core/bus.js";
import { createLogger } from "../../core/log.js";
import type { StoreDeps } from "../../sessions/storeDeps.js";
import type { SessionSource } from "../types.js";
import type { PiHome } from "./config.js";
import type { FolderCounts, Liveness } from "./liveness.js";
import { NO_OWNED_CHATS, createPiSessionSource } from "./source.js";
import type { OwnedView } from "./source.js";

const ID_A = "019e0000-0000-7000-8000-00000000000a";
const ID_B = "019e0000-0000-7000-8000-00000000000b";
const RECENT_MS = 600_000;

type Rig = { source: SessionSource; events: StreamEvent[]; lines: string[]; counts: Map<string, number>; owned: Map<string, "working" | "idle">; polls: number[]; clock: { now: number }; deps: StoreDeps };

function rig(homes: PiHome[], overrides: Partial<StoreDeps> = {}, rpc = false): Rig {
  const bus = createBus();
  const events: StreamEvent[] = [];
  bus.subscribe((event) => events.push(event));
  const lines: string[] = [];
  const counts = new Map<string, number>();
  const owned = new Map<string, "working" | "idle">();
  const polls: number[] = [];
  const clock = { now: Date.now() };
  const liveness: Liveness = { counts: (): FolderCounts => counts, poll: () => { polls.push(1); }, idle: () => Promise.resolve() };
  const view: OwnedView = { state: (id) => owned.get(id) ?? null, pid: (id) => (owned.has(id) ? 4242 : null) };
  const deps = quietStoreDeps("/no/such/home", { bus, log: createLogger((line) => lines.push(line), () => new Date()), ...overrides });
  const source = createPiSessionSource({ store: deps, homes, recentMs: RECENT_MS, rpc, liveness, owned: view, now: () => clock.now });
  return { source, events, lines, counts, owned, polls, clock, deps };
}

const homeOf = (dir: string): PiHome => ({ name: "pi-test", sessionsDir: join(dir, "sessions") });

describe("the pi session source", () => {
  it("lists a chat of a pi home with its facts, and knows nothing of an unknown id", () => {
    const home = createPiHome();
    const path = home.addSession({ id: ID_A, fixture: "session-with-tools.jsonl" });
    const { source, counts } = rig([homeOf(home.dir)]);
    counts.set("/Users/dev/project", 1);
    source.refresh(true);
    const facts = source.list();
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      id: "00000000-0000-7000-8000-000000000001", cwd: "/Users/dev/project", title: "neutral user request", status: "working", summary: "neutral assistant answer",
      owned: false, replyMode: "takeover", canStop: false, model: "example/small-model", home: "pi-test", pid: null, capabilities: ["list", "read", "live", "name"],
    });
    expect(source.find("00000000-0000-7000-8000-000000000001")).toBe(facts[0]);
    expect(source.activities("00000000-0000-7000-8000-000000000001")).toHaveLength(7);
    expect(source.record?.("00000000-0000-7000-8000-000000000001")).toEqual({ transcriptPath: path, process: null, permissionMode: null, home: null });
    expect(source.present?.()).toEqual(["00000000-0000-7000-8000-000000000001"]);
    expect(source.unreadable()).toBe(0);
    expect([source.find("nope"), source.record?.("nope")]).toEqual([undefined, undefined]);
    expect(source.activities("nope")).toEqual([]);
    expect(() => { source.recompute?.(ID_A); source.close(); }).not.toThrow();
  });

  it("calls a chat without a pi process in its folder ended, and offers resume only when Fardesk may start pi", () => {
    const home = createPiHome();
    home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x"), piLine.user("a", null, "hello"), piLine.assistant("b", "a", "Hi there. Done.")], ageMs: 3_600_000 });
    const plain = rig([homeOf(home.dir)]);
    plain.source.refresh(true);
    expect(plain.source.find(ID_A)).toMatchObject({ status: "ended", replyMode: "resume", summary: "Done.", capabilities: ["list", "read", "live", "name"] });
    const withRpc = rig([homeOf(home.dir)], {}, true);
    withRpc.source.refresh(true);
    expect(withRpc.source.find(ID_A)?.capabilities).toEqual(["list", "read", "live", "name", "resume"]);
  });

  it("takes the state of a chat Fardesk runs from its owner", () => {
    const home = createPiHome();
    home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x"), piLine.user("a", null, "hello"), piLine.assistant("b", "a", "Done.")] });
    const { source, owned } = rig([homeOf(home.dir)], {}, true);
    owned.set(ID_A, "working");
    source.refresh(true);
    expect(source.find(ID_A)).toMatchObject({ status: "working", owned: true, pid: 4242, replyMode: "composer", canStop: true });
    expect(source.find(ID_A)?.capabilities).toEqual(["list", "read", "live", "name", "message", "interrupt", "end"]);
    owned.set(ID_A, "idle");
    source.refresh(false);
    expect(source.find(ID_A)).toMatchObject({ status: "idle", canStop: false });
    expect(source.find(ID_A)?.capabilities).toEqual(["list", "read", "live", "name", "message", "end"]);
  });

  it("announces the rows a followed chat gains, and a tool call that got its result, but not what it held when first followed", () => {
    const home = createPiHome();
    const path = home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x"), piLine.user("a", null, "go"), JSON.stringify({ type: "message", id: "b", parentId: "a", timestamp: "2026-11-24T10:00:02.000Z", message: { role: "assistant", content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }], stopReason: "toolUse" } })] });
    const { source, events, counts } = rig([homeOf(home.dir)]);
    counts.set("/work/x", 1);
    source.refresh(true);
    expect(events).toEqual([]);
    expect(source.activities(ID_A).at(-1)).toMatchObject({ status: "running" });
    home.append(path, [JSON.stringify({ type: "message", id: "c", parentId: "b", timestamp: "2026-11-24T10:00:03.000Z", message: { role: "toolResult", toolCallId: "t1", content: [], isError: false, durationMs: 7 } }), piLine.assistant("d", "c", "All done.")]);
    source.refresh(false);
    const activities = events.flatMap((event) => (event.type === "activity" ? [event.activity] : []));
    expect(activities.map((row) => [row.kind, row.id])).toEqual([["tool", "pi-t1"], ["assistant", "pi-d-0"]]);
    expect(activities[0]).toMatchObject({ status: "ok", durationMs: 7 });
    source.refresh(false);
    expect(events).toHaveLength(2);
  });

  it("starts over when a file shrinks, and keeps the chat when its file is replaced by a shorter one", () => {
    const home = createPiHome();
    const path = home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x"), piLine.user("a", null, "one"), piLine.assistant("b", "a", "two"), piLine.assistant("c", "b", "three")] });
    const { source, events } = rig([homeOf(home.dir)]);
    source.refresh(true);
    expect(source.activities(ID_A)).toHaveLength(3);
    writeFileSync(path, `${[piLine.header(ID_A, "/work/x"), piLine.user("a", null, "one")].join("\n")}\n`);
    source.refresh(true);
    expect(source.activities(ID_A)).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("drops a chat whose file is gone, lists the newest files only, and reads a few unread files per refresh", () => {
    const home = createPiHome();
    const ids = ["01", "02", "03", "04"].map((n) => `019e0000-0000-7000-8000-0000000000${n}`);
    ids.forEach((id, index) => home.addSession({ id, lines: [piLine.header(id, `/work/f${index}`), piLine.user("a", null, `chat ${index}`)], ageMs: (index + 1) * 60_000 }));
    const { source } = rig([homeOf(home.dir)], { limits: { maxEnded: 3, maxEndedReadsPerRefresh: 2, maxFolders: 5 } });
    source.refresh(true);
    expect(source.list().map((facts) => facts.title)).toEqual(["chat 0", "chat 1"]);
    source.refresh(false);
    expect(source.list().map((facts) => facts.title).sort()).toEqual(["chat 0", "chat 1", "chat 2"]);
    source.refresh(false);
    expect(source.list()).toHaveLength(3);
  });

  it("forgets a chat whose file is gone at the next listing, and copes with a file that vanishes before it is read", () => {
    const home = createPiHome();
    const first = home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/a"), piLine.user("a", null, "one")] });
    const second = home.addSession({ id: ID_B, lines: [piLine.header(ID_B, "/work/b"), piLine.user("a", null, "two")], folder: "--b--" });
    const { source } = rig([homeOf(home.dir)], { transcriptScanMs: 600_000, limits: { maxEnded: 10, maxEndedReadsPerRefresh: 1, maxFolders: 5 } });
    source.refresh(true);
    expect(source.list()).toHaveLength(1);
    unlinkSync(first);
    unlinkSync(second);
    source.refresh(false);
    source.refresh(false);
    expect(source.list().map((facts) => facts.id)).toEqual([]);
    source.refresh(true);
    expect(source.present?.()).toEqual([]);
  });

  it("has no chat run by Fardesk when nothing owns one", () => {
    expect(NO_OWNED_CHATS.state(ID_A)).toBeNull();
    expect(NO_OWNED_CHATS.pid(ID_A)).toBeNull();
  });

  it("reads only the files the listing saw change, and the chats that are active, between two scans", () => {
    const home = createPiHome();
    const quiet = home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/q"), piLine.user("a", null, "quiet"), piLine.assistant("z", "a", "calm")], ageMs: 3_600_000 });
    const busy = home.addSession({ id: ID_B, lines: [piLine.header(ID_B, "/work/b"), piLine.user("a", null, "busy")], ageMs: 5000 });
    const { source, clock } = rig([homeOf(home.dir)], { transcriptScanMs: 60_000 });
    source.refresh(true);
    home.append(quiet, [piLine.assistant("b", "z", "late")]);
    home.append(busy, [piLine.assistant("b", "a", "fresh")]);
    clock.now += 1000;
    source.refresh(false);
    expect(source.find(ID_A)?.summary).toBe("calm");
    expect(source.find(ID_B)?.summary).toBe("fresh");
    clock.now += 61_000;
    source.refresh(false);
    expect(source.find(ID_A)?.summary).toBe("late");
  });

  it("counts a file of an unknown format version as unreadable, and lists a header-less file as nothing", () => {
    const home = createPiHome();
    home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x", "2026-11-24T10:00:00.000Z", 9)] });
    home.addSession({ id: ID_B, lines: ["garbage"], folder: "--other--" });
    const { source } = rig([homeOf(home.dir)]);
    source.refresh(true);
    expect(source.list()).toEqual([]);
    expect(source.unreadable()).toBe(1);
    expect(source.present?.()).toEqual([]);
  });

  it("logs a home it cannot read and still lists the others; a home that does not exist lists nothing", () => {
    const good = createPiHome();
    good.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/x"), piLine.user("a", null, "hi")] });
    const bad = createPiHome();
    mkdirSync(join(bad.dir, "sessions"));
    chmodSync(join(bad.dir, "sessions"), 0o000);
    const missing = createPiHome();
    const { source, lines } = rig([{ name: "bad", sessionsDir: join(bad.dir, "sessions") }, homeOf(good.dir), { name: "missing", sessionsDir: join(missing.dir, "nothing") }]);
    source.refresh(true);
    chmodSync(join(bad.dir, "sessions"), 0o755);
    expect(source.list().map((facts) => facts.id)).toEqual([ID_A]);
    expect(lines.some((line) => line.includes("pi_refresh_failed") && line.includes("bad"))).toBe(true);
  });

  it("keeps the chats of a home or folder that cannot be read for one scan, and lists the rest", () => {
    const home = createPiHome();
    home.addSession({ id: ID_A, lines: [piLine.header(ID_A, "/work/a"), piLine.user("a", null, "one")] });
    home.addSession({ id: ID_B, lines: [piLine.header(ID_B, "/work/b"), piLine.user("a", null, "two")], folder: "--b--" });
    const { source, lines } = rig([homeOf(home.dir)]);
    source.refresh(true);
    expect(source.list()).toHaveLength(2);
    const folder = join(home.dir, "sessions", "--b--");
    chmodSync(folder, 0o000);
    try {
      source.refresh(true);
      expect(source.list().map((facts) => facts.id).toSorted()).toEqual([ID_A, ID_B]);
      expect(lines.some((line) => line.includes("pi_refresh_failed") && line.includes("--b--"))).toBe(true);
    } finally {
      chmodSync(folder, 0o755);
    }
    const root = join(home.dir, "sessions");
    chmodSync(root, 0o000);
    try {
      source.refresh(true);
      expect(source.present?.().toSorted()).toEqual([ID_A, ID_B]);
    } finally {
      chmodSync(root, 0o755);
    }
  });

  it("asks the process look to poll on every refresh", () => {
    const { source, polls } = rig([]);
    source.refresh(false);
    source.refresh(false);
    expect(polls).toHaveLength(2);
  });
});
