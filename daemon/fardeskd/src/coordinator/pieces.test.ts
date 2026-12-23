// The parts the Coordinator's long chat is made of, each on its own: diary, memory, cut rule, handover, overview, notes.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import type { Activity, SessionSummary } from "../contract/schema.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { between } from "../service/coordinatorChat.js";
import { COORDINATOR_ID, chatIdOf, isCoordinatorChat } from "./chatId.js";
import { CUT_LIMITS, cutDue } from "./cut.js";
import type { PieceFacts } from "./cut.js";
import { DIARY_FILE, MAX_ROWS, openDiary } from "./diary.js";
import type { DiaryRow } from "./diary.js";
import { HOOK_CONTEXT_CHARS, handoverText, wasCutOff } from "./handover.js";
import { EMPTY_MEMORY, MAX_NOTES, MAX_NOTE_CHARS, MEMORY_FILE, merged, openMemory } from "./memory.js";
import type { MemoryState } from "./memory.js";
import { markRow, noteText, shownRow, sinceFreshStart } from "./note.js";
import { createOverview } from "./overview.js";
import type { FleetMachine } from "./fleet.js";

const NOW = Date.parse("2026-12-23T09:00:00.000Z");
const PAUSE = { ask: true, afterMinutes: 60, minTokens: 50_000 };
const at = (seconds: number): string => new Date(NOW + seconds * 1000).toISOString();
const user = (id: string, seconds: number, text = `text of ${id}`): Activity => ({ id, ts: at(seconds), kind: "user", text });
const reply = (id: string, seconds: number, text = `text of ${id}`): Activity => ({ id, ts: at(seconds), kind: "assistant", text });
const row = (piece: string, activity: Activity): DiaryRow => ({ piece, activity });
const silent = { warn: (): void => undefined };

function diaryIn(dir = makeTempDir("fd-diary-")): { path: string; open: (warnings?: string[]) => ReturnType<typeof openDiary> } {
  const path = join(dir, DIARY_FILE);
  return { path, open: (warnings = []) => openDiary(path, { warn: (event): void => { warnings.push(event); } }) };
}

describe("the diary", () => {
  it("keeps each row once, in time order, over a restart", () => {
    const { open } = diaryIn();
    const diary = open();
    expect(diary.add([row("p1", user("a", 1)), row("p1", reply("c", 3))])).toHaveLength(2);
    expect(diary.add([row("p1", user("a", 1)), row("p1", reply("b", 2))]).map(({ activity }) => activity.id)).toEqual(["b"]);
    const again = open();
    expect(again.rows().map(({ activity }) => activity.id)).toEqual(["a", "b", "c"]);
    expect([again.has("p1"), again.has("p2"), again.pieceOf("b"), again.pieceOf("x")]).toEqual([true, false, "p1", undefined]);
  });

  it("gives what was said outside a piece, and that stands at its time around the piece's own rows", () => {
    const diary = diaryIn().open();
    diary.add([row("p1", user("a", 1)), row("p2", user("b", 2)), row("elsewhere", reply("late", 3)), row("elsewhere", user("last", 9))]);
    diary.begin("p3");
    expect(diary.outside("p2").map(({ id }) => id)).toEqual(["a", "late", "last"]);
    expect(diary.outside("p3").map(({ id }) => id)).toEqual(["a", "b", "late", "last"]);
    expect(diary.has("p3")).toBe(true);
    const shown = between([user("b", 2), reply("c", 4), user("queued", 3)], diary.outside("p2"));
    expect(shown.map(({ id }) => id)).toEqual(["a", "b", "late", "c", "queued", "last"]);
  });

  it("writes only the new row, readable for the owner alone, and skips a line it cannot read", () => {
    const { path, open } = diaryIn();
    const diary = open();
    diary.add([row("p1", user("a", 1))]);
    const before = readFileSync(path, "utf8");
    diary.add([row("p1", user("b", 2))]);
    expect(readFileSync(path, "utf8").startsWith(before)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const warnings: string[] = [];
    expect(openDiary(path, silent).rows()).toHaveLength(2);
    expect(open(warnings).rows()).toHaveLength(2);
    expect(warnings).toEqual([]);
  });

  it("does not grow without end and can start over", () => {
    const { open } = diaryIn();
    const diary = open();
    diary.add(Array.from({ length: MAX_ROWS + 2_001 }, (_, index) => row("p1", user(`r${String(index)}`, index))));
    expect(diary.rows()).toHaveLength(MAX_ROWS);
    expect(open().rows()[0]?.activity.id).toBe("r2001");
    const mark = markRow("forget", new Date(NOW + 5_000_000_000));
    diary.restart(row("p1", mark));
    expect(diary.add([row("p1", user("r1", 1))])).toEqual([]);
    expect(open().add([row("p1", user("r1", 1))])).toEqual([]);
    expect(open().rows().map(({ activity }) => activity.id)).toEqual([mark.id]);
  });

  it("gives every piece the one id of the chat, and leaves every other id alone", () => {
    const diary = diaryIn().open();
    diary.begin("p1");
    expect([chatIdOf(diary, "p1"), chatIdOf(diary, "other")]).toEqual([COORDINATOR_ID, "other"]);
    expect([isCoordinatorChat(diary, "p1"), isCoordinatorChat(diary, COORDINATOR_ID), isCoordinatorChat(diary, "other")]).toEqual([true, true, false]);
  });
});

describe("the memory", () => {
  const open = (dir = makeTempDir("fd-memory-")): { memory: ReturnType<typeof openMemory>; reopen: () => ReturnType<typeof openMemory> } => {
    let seconds = 0;
    const make = (): ReturnType<typeof openMemory> => openMemory(join(dir, MEMORY_FILE), () => new Date(NOW + (seconds += 1) * 1000));
    return { memory: make(), reopen: make };
  };
  const talk = [row("p1", user("a", 1)), row("p1", reply("b", 2))];

  it("is written from the talk, keeps the id of a note that stays, and survives a restart", async () => {
    const { memory, reopen } = open();
    const kept = memory.remember("Answer in   short\nsentences.");
    expect(kept.text).toBe("Answer in short sentences.");
    expect(await memory.update(talk, async () => Promise.resolve('```json\n["Answer in short sentences.", "The shop runs on Studio."]\n```'))).toBe(true);
    expect(memory.notes().map(({ text }) => text)).toEqual(["Answer in short sentences.", "The shop runs on Studio."]);
    expect(memory.notes()[0]?.id).toBe(kept.id);
    expect(reopen().notes()).toEqual(memory.notes());
    expect(await memory.update(talk, async () => Promise.reject(new Error("nothing new was said, so nothing is asked")))).toBe(false);
  });

  it("stays as it was when the model answers no list", async () => {
    const { memory } = open();
    memory.remember("keep me");
    await expect(memory.update(talk, async () => Promise.resolve("I cannot do that."))).rejects.toMatchObject({ code: "internal" });
    expect(memory.notes()).toHaveLength(1);
  });

  it("lets a line the owner deletes while the model writes stay deleted", async () => {
    const { memory } = open();
    const note = memory.remember("the old plan");
    const wrote = await memory.update(talk, async () => {
      memory.forget(note.id);
      return Promise.resolve('["the old plan"]');
    });
    expect(wrote).toBe(false);
    expect(memory.notes()).toEqual([]);
    expect(() => { memory.forget(note.id); }).toThrow("no note");
  });

  it("holds at most its number of short lines, the newest ones", () => {
    const { memory } = open();
    for (let index = 0; index <= MAX_NOTES; index += 1) memory.remember(`note ${String(index)} ${"x".repeat(MAX_NOTE_CHARS)}`);
    expect(memory.notes()).toHaveLength(MAX_NOTES);
    expect(memory.notes()[0]?.text.startsWith("note 1 ")).toBe(true);
    expect(memory.notes().every(({ text }) => text.length <= MAX_NOTE_CHARS)).toBe(true);
    expect(() => memory.remember("  \n ")).toThrow("empty line");
  });

  const texts = ({ notes }: Pick<MemoryState, "notes">): string[] => notes.map(({ text }) => text);

  it("knows what either of two computers was told, and what either of them deleted", () => {
    const [here, there] = [open().memory, open().memory];
    const old = here.remember("the old plan");
    expect(there.adopt(here.state())).toBe(true);
    expect(there.adopt(here.state())).toBe(false);
    // Both change something before they meet again.
    here.remember("taken on the hub");
    there.forget(old.id);
    there.remember("taken on the stand-in");
    const [mine, theirs] = [here.state(), there.state()];
    expect(here.adopt(theirs)).toBe(true);
    expect(there.adopt(mine)).toBe(true);
    expect(texts(here.state()).toSorted()).toEqual(["taken on the hub", "taken on the stand-in"]);
    expect(here.state()).toEqual(there.state());
  });

  it("brings back nothing that was forgotten, from a computer that slept meanwhile and wrote notes since", () => {
    const [here, there] = [open().memory, open().memory];
    here.remember("the secret plan");
    there.adopt(here.state());
    here.clear("mark");
    for (let index = 0; index < 5; index += 1) there.remember(`more about the secret plan ${String(index)}`);
    here.adopt(there.state());
    expect(texts(here.state())).toEqual([]);
    expect(here.state().through).toBe("mark");
    there.adopt(here.state());
    expect(texts(there.state())).toEqual([]);
  });

  it("of the model the newer choice counts, and a watch that fired on one computer is gone on both", () => {
    const watch = { machine: "Studio", sessionId: "s1", title: "Shop tests", at: NOW, worked: false };
    const before: MemoryState = { ...EMPTY_MEMORY, model: "opus", watches: [watch], changedAt: at(1) };
    const after: MemoryState = { ...EMPTY_MEMORY, model: "sonnet", watches: [], gone: [`s1@${String(NOW)}`], changedAt: at(2) };
    expect(merged(before, after)).toMatchObject({ model: "sonnet", watches: [] });
    expect(merged(after, before)).toEqual(merged(before, after));
  });
});

describe("the cut rule", () => {
  const facts = (over: Partial<PieceFacts>): PieceFacts => ({ status: "idle", background: 0, contextTokens: 40_000, cacheExpiresAt: at(3_600), lastTurnAt: at(0), ...over });
  const due = (over: Partial<PieceFacts>, moment: "quiet" | "message", pause = PAUSE): string | null => cutDue(facts(over), moment, { cut: CUT_LIMITS, pause }, NOW);

  it("cuts by size, earlier in a quiet moment than for a waiting owner", () => {
    expect([due({}, "quiet"), due({ contextTokens: 79_999 }, "quiet"), due({ contextTokens: 80_000 }, "quiet")]).toEqual([null, null, "size"]);
    expect([due({ contextTokens: 80_000 }, "message"), due({ contextTokens: 120_000 }, "message")]).toEqual([null, "size"]);
    expect(due({ contextTokens: null }, "message")).toBeNull();
  });

  it("cuts a cold piece, also when the owner is not asked about other cold chats", () => {
    const cold = { contextTokens: 60_000, cacheExpiresAt: at(-10), lastTurnAt: at(-7_200) };
    expect(due(cold, "message")).toBe("pause");
    expect(due(cold, "message", { ...PAUSE, ask: false })).toBe("pause");
  });

  it("never cuts a piece that works, waits for an answer or has work in the background", () => {
    const large = { contextTokens: 900_000 };
    expect([due({ ...large, status: "working" }, "quiet"), due({ ...large, status: "waiting" }, "message"), due({ ...large, background: 1 }, "message")]).toEqual([null, null, null]);
  });
});

describe("the handover", () => {
  const note = { id: "n1", text: "Answer in short sentences.", at: at(0) };

  it("is empty without a past, and holds the memory and the newest messages otherwise", () => {
    expect(handoverText([], [])).toBe("");
    const text = handoverText([note], [user("a", 1, "the shop"), reply("b", 2, "runs")]);
    expect(text).toContain("- Answer in short sentences.");
    expect(text.indexOf("Owner: the shop")).toBeLessThan(text.indexOf("You: runs"));
    expect(text).not.toContain("cut off in the middle");
  });

  it("always fits into one hook callback, with full notes and a long talk, and drops the oldest messages", () => {
    const notes = Array.from({ length: MAX_NOTES }, (_, index) => ({ ...note, id: String(index), text: "n".repeat(MAX_NOTE_CHARS) }));
    const rows = Array.from({ length: 200 }, (_, index) => user(`m${String(index)}`, index, `${String(index)} ${"w".repeat(2_000)}`));
    const text = handoverText(notes, rows);
    expect(text.length).toBeLessThanOrEqual(HOOK_CONTEXT_CHARS);
    expect(text).toContain("Owner: 199 ");
    expect(text).not.toContain("Owner: 0 ");
    expect(text).toContain("cut off in the middle");
  });

  it("sees a turn that ended in the middle", () => {
    const tool: Activity = { id: "t", ts: at(2), kind: "tool", tool: "Bash", title: "ls", status: "running", hasDetail: false, durationMs: null };
    expect([wasCutOff([]), wasCutOff([user("a", 1)]), wasCutOff([user("a", 1), tool]), wasCutOff([user("a", 1), tool, reply("b", 3)])]).toEqual([false, true, true, false]);
  });
});

describe("Fardesk's own lines in the chat", () => {
  it("shows a note as a system line and the owner's words as they are", () => {
    expect(shownRow(user("a", 1, noteText("The shop is done.")))).toEqual({ id: "a", ts: at(1), kind: "system", text: "The shop is done." });
    expect(shownRow(user("a", 1, "The shop is done."))).toMatchObject({ kind: "user" });
  });

  it("starts fresh after Clear and Forget, not after Compact", () => {
    const rows = (kind: "clear" | "compact" | "forget"): number => sinceFreshStart([user("a", 1), markRow(kind, new Date(NOW)), user("b", 3)]).length;
    expect([rows("clear"), rows("forget"), rows("compact")]).toEqual([1, 1, 3]);
  });
});

describe("the overview", () => {
  const base = sessionSummaryFixtures["working"];
  if (base === undefined) throw new Error("fixture missing");
  const chat = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({ ...base, id, title: `Chat ${id}`, cwd: `/work/${id}`, summary: "", ...over });
  const machine = (sessions: SessionSummary[], over: Partial<FleetMachine> = {}): FleetMachine => ({ name: "studio", online: true, sessions, ...over });

  it("gives everything once, the chats that wait first, then only what changed, then nothing", () => {
    let fleet = [machine([chat("a"), chat("b", { status: "waiting", waitingFor: "permission" })], { displayName: "Big one" })];
    const overview = createOverview(() => fleet, PAUSE, () => NOW);
    const first = overview();
    expect(first).toContain("Computers: Big one (studio).");
    expect(first).toContain("All chats (2)");
    expect(first.indexOf("Chat b")).toBeLessThan(first.indexOf("Chat a"));
    expect(overview()).toBe("");
    fleet = [machine([chat("a", { status: "idle", background: 0 })])];
    const second = overview();
    expect(second).toContain("Chat a");
    expect(second).toContain("1 chats left the list.");
    expect(second).not.toContain("All chats");
  });

  it("says once on which computer the Coordinator runs, so it needs no command for that", () => {
    let fleet = [machine([chat("a")], { name: "laptop", displayName: "Travel Mac" }), machine([], { online: false })];
    const overview = createOverview(() => fleet, PAUSE, () => NOW);
    expect(overview()).toContain("Computers: Travel Mac (laptop), studio. You run on the first one.");
    fleet = [machine([chat("a", { status: "idle" })], { name: "laptop" }), machine([], { online: false })];
    expect(overview()).not.toContain("You run on");
  });

  it("says when a computer goes away and comes back, and does not count its chats as gone", () => {
    let fleet = [machine([chat("a")]), machine([chat("c")], { name: "laptop" })];
    const overview = createOverview(() => fleet, PAUSE, () => NOW);
    overview();
    fleet = [machine([chat("a")]), machine([], { name: "laptop", online: false })];
    const away = overview();
    expect(away).toContain("Not reachable now: laptop.");
    expect(away).not.toContain("left the list");
    fleet = [machine([chat("a")]), machine([chat("c")], { name: "laptop" })];
    expect(overview()).toContain("laptop is reachable again.");
  });

  it("stays short enough for one hook callback with hundreds of chats", () => {
    const text = createOverview(() => [machine(Array.from({ length: 400 }, (_, index) => chat(String(index), { summary: "s".repeat(500) })))], PAUSE, () => NOW)();
    expect(text.length).toBeLessThan(HOOK_CONTEXT_CHARS);
    expect(text).toMatch(/\(\d+ more: list_sessions\)/);
  });
});
