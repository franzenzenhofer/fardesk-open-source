// The one long chat: when a piece begins, what it knows, and what stays over a cut, a Clear and a restart.
import { afterEach, describe, expect, it } from "vitest";
import { coordinatorRig, START } from "../../test/support/coordinatorRig.js";
import type { CoordinatorRig, RigPiece } from "../../test/support/coordinatorRig.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { NOTHING_ELSEWHERE } from "./chatPart.js";
import type { ChatPart, ChatReport } from "./chatPart.js";

let daemon: TestDaemon | null = null;
afterEach(async () => {
  await daemon?.close();
  daemon = null;
});

async function start(notes?: string | Error): Promise<CoordinatorRig> {
  const made = await coordinatorRig(notes);
  daemon = made.daemon;
  return made.rig;
}

function newest(rig: CoordinatorRig): RigPiece {
  const piece = rig.pieces.at(-1);
  if (piece === undefined) throw new Error("no piece was started");
  return piece;
}

const LARGE = { contextTokens: 130_000 };

describe("the Coordinator's chat goes on in pieces", () => {
  it("puts messages into one piece while it is small and in use", async () => {
    const rig = await start();
    expect(rig.coordinator.current()).toBeNull();
    await rig.coordinator.send("one");
    rig.answer("first");
    await rig.coordinator.send("two");
    expect(rig.pieces).toHaveLength(1);
    expect(newest(rig).sent).toEqual(["one", "two"]);
    expect(rig.coordinator.current()).toBe(newest(rig).id);
  });

  it("starts the next piece for a message that would go into a large one, hands the talk over once and ends the old one", async () => {
    const rig = await start();
    await rig.coordinator.send("the shop runs on Studio");
    rig.answer("noted", LARGE);
    await rig.coordinator.send("where does the shop run?");
    const [old, next] = rig.pieces;
    if (old === undefined || next === undefined) throw new Error("two pieces expected");
    expect(next.sent).toEqual(["where does the shop run?"]);
    expect(old.ended).toBe(true);
    const [handover, overview] = await rig.told(next);
    expect(handover).toContain("Owner: the shop runs on Studio");
    expect(handover).toContain("You: noted");
    expect(overview).toContain("Computers:");
    // The second message brings neither again: nothing changed.
    expect(await rig.told(next)).toEqual([]);
  });

  it("cuts in a quiet moment, before anybody waits", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi", { contextTokens: 90_000 });
    await rig.coordinator.lookQuietly();
    expect(rig.pieces).toHaveLength(1);
    rig.pass(3);
    await rig.coordinator.lookQuietly();
    expect(rig.pieces).toHaveLength(2);
    expect(newest(rig).sent).toEqual([]);
  });

  it("cuts after a long pause, so the old talk is not read again at the full price", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi", { contextTokens: 60_000 });
    rig.pass(61);
    await rig.coordinator.send("still there?");
    expect(rig.pieces).toHaveLength(2);
    expect(newest(rig).sent).toEqual(["still there?"]);
  });

  it("never cuts a piece that works: the message joins the running turn", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi", LARGE);
    newest(rig).facts = { ...newest(rig).facts, status: "working" };
    await rig.coordinator.send("and one more thing");
    expect(rig.pieces).toHaveLength(1);
    await expect(rig.coordinator.startAnew("clear")).rejects.toMatchObject({ code: "conflict" });
  });

  it("goes on in a new piece when the running one is gone", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi");
    newest(rig).ended = true;
    await rig.coordinator.send("still there?");
    expect(rig.pieces).toHaveLength(2);
    expect((await rig.told(newest(rig)))[0]).toContain("Owner: hello");
  });

  it("starts one piece for two messages sent at the same moment", async () => {
    const rig = await start();
    await Promise.all([rig.coordinator.send("one"), rig.coordinator.send("two")]);
    expect(rig.pieces).toHaveLength(1);
    expect(newest(rig).sent).toEqual(["one", "two"]);
  });
});

describe("Clear, Compact and Forget", () => {
  it("Clear starts fresh but keeps the memory; the history stays with a mark in it", async () => {
    const rig = await start();
    await rig.coordinator.send("the old topic");
    rig.answer("ok");
    rig.memory.remember("Answer in short sentences.");
    await rig.coordinator.startAnew("clear");
    const [handover] = await rig.told(newest(rig));
    expect(handover).toContain("Answer in short sentences.");
    expect(handover).not.toContain("the old topic");
    expect(rig.diary.rows().map(({ activity }) => activity.kind)).toEqual(["user", "assistant", "system"]);
  });

  it("Compact hands the talk over", async () => {
    const rig = await start();
    await rig.coordinator.send("the old topic");
    rig.answer("ok");
    await rig.coordinator.startAnew("compact");
    expect((await rig.told(newest(rig)))[0]).toContain("Owner: the old topic");
  });

  it("Forget leaves neither history nor memory", async () => {
    const rig = await start();
    await rig.coordinator.send("the old topic");
    rig.answer("ok");
    rig.memory.remember("Answer in short sentences.");
    await rig.coordinator.startAnew("forget");
    expect(rig.memory.notes()).toEqual([]);
    expect(rig.diary.rows()).toHaveLength(1);
    const [handover] = await rig.told(newest(rig));
    expect(handover).not.toContain("the old topic");
    expect(handover).not.toContain("short sentences");
    const again = rig.restarted();
    await again.coordinator.comeBack();
    expect(again.diary.rows()).toHaveLength(1);
    // The old conversations still belong to the chat: they never show up as chats of their own.
    expect(again.diary.has(rig.pieces[0]?.id ?? "")).toBe(true);
  });
});

describe("the notes", () => {
  it("are written in a quiet moment from what was said, and only once for the same talk", async () => {
    const rig = await start('["The shop runs on Studio."]');
    await rig.coordinator.send("the shop runs on Studio");
    rig.answer("noted");
    rig.pass(3);
    await rig.coordinator.lookQuietly();
    await rig.coordinator.lookQuietly();
    expect(rig.asked).toHaveLength(1);
    expect(rig.asked[0]).toContain("Owner: the shop runs on Studio");
    expect(rig.memory.notes().map(({ text }) => text)).toEqual(["The shop runs on Studio."]);
  });

  it("wait ten minutes after a failed call; the cut goes on without them", async () => {
    const rig = await start(new Error("usage limit"));
    await rig.coordinator.send("hello");
    rig.answer("hi", { contextTokens: 90_000 });
    rig.pass(3);
    await rig.coordinator.lookQuietly();
    expect(rig.pieces).toHaveLength(2);
    expect(rig.warnings).toContain("coordinator_notes_failed");
    rig.pass(3);
    await rig.coordinator.lookQuietly();
    expect(rig.asked).toHaveLength(1);
    rig.pass(8);
    await rig.coordinator.lookQuietly();
    expect(rig.asked).toHaveLength(2);
  });
});

describe("after a daemon start", () => {
  it("does nothing before the first message ever", async () => {
    const rig = await start();
    await rig.coordinator.comeBack();
    expect(rig.pieces).toEqual([]);
  });

  it("has the next piece ready, knowing the talk, and sends it nothing", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi");
    const again = rig.restarted();
    await again.coordinator.comeBack();
    expect(again.pieces).toHaveLength(2);
    expect(newest(again).sent).toEqual([]);
    expect((await again.told(newest(again)))[0]).toContain("Owner: hello");
  });

  it("goes on once with a turn the restart cut off, and only while the owner may still wait", async () => {
    const rig = await start();
    await rig.coordinator.send("start the shop tests");
    rig.coordinator.keep();
    const soon = rig.restarted();
    await soon.coordinator.comeBack();
    expect(newest(soon).sent).toEqual([expect.stringContaining("goes on with it")]);
    expect((await soon.told(newest(soon)))[0]).toContain("cut off in the middle");
    soon.pass(16);
    const late = soon.restarted();
    await late.coordinator.comeBack();
    expect(newest(late).sent).toEqual([]);
  });

  it("takes over what was said in conversations from before the diary, oldest first", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    newest(rig).rows.push({ id: "late", ts: "2026-12-23T09:00:01.000Z", kind: "assistant", text: "said while the daemon was down" });
    const again = rig.restarted();
    await again.coordinator.comeBack();
    expect(again.diary.rows().map(({ activity }) => activity.id)).toEqual([`${rig.pieces[0]?.id ?? ""}-u0`, "late"]);
  });
});

describe("with what was said on another computer", () => {
  const at = (seconds: number): string => new Date(START + seconds * 1000).toISOString();
  const asked = (rig: CoordinatorRig, text: string): ChatPart => ({ rows: [{ piece: "piece-elsewhere", activity: { id: `there-${text}`, ts: at(1), kind: "user", text } }], memory: rig.memory.state() });
  const said = (rig: CoordinatorRig, text: string): ChatPart => {
    const { rows, memory } = asked(rig, text);
    return { rows: [...rows, { piece: "piece-elsewhere", activity: { id: `answer-${text}`, ts: at(2), kind: "assistant", text: "ok" } }], memory };
  };
  const report = (part: ChatPart, busy: boolean): ChatReport => ({ ...part, known: null, busy });

  it("has a next piece ready that knows it, once, and leaves an answer on its way alone", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    await rig.coordinator.adopt(said(rig, "ship on Friday"));
    expect(rig.pieces).toHaveLength(1);
    rig.answer("hi");
    await rig.coordinator.send("and now?");
    expect(rig.pieces).toHaveLength(2);
    expect((await rig.told(newest(rig)))[0]).toContain("ship on Friday");
    rig.answer("now we ship");
    await rig.coordinator.adopt(said(rig, "ship on Friday"));
    expect(rig.pieces).toHaveLength(2);
    await rig.coordinator.adopt(said(rig, "not before noon"));
    expect(rig.pieces).toHaveLength(3);
    expect(newest(rig).sent).toEqual([]);
  });

  it("does not go on with a turn another computer is still answering", async () => {
    const rig = await start();
    await rig.coordinator.send("start the shop tests");
    rig.coordinator.keep();
    const again = rig.restarted();
    await again.coordinator.comeBack(async () => Promise.resolve({ ...NOTHING_ELSEWHERE, reports: [report(asked(rig, "faster"), true)] }));
    expect(newest(again).sent).toEqual([]);
    expect((await again.told(newest(again)))[0]).toContain("faster");
  });

  it("finishes the answer on its way before it leaves the chat to another computer", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    const left = rig.coordinator.leave();
    rig.answer("hi");
    expect((await left).map(({ activity }) => activity.kind)).toEqual(["user", "assistant"]);
    expect(rig.pieces.map(({ ended }) => ended)).toEqual([true]);
  });

  it("keeps a message that was handed over a moment ago, which the list of chats does not show yet", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi");
    rig.holdList();
    await rig.coordinator.send("and one more thing");
    await rig.coordinator.adopt(said(rig, "ship on Friday"));
    expect(rig.pieces.map(({ ended }) => ended)).toEqual([false]);
    rig.showList();
    rig.answer("done");
    rig.holdList();
    await rig.coordinator.send("last thing");
    const left = rig.coordinator.leave();
    rig.answer("bye");
    expect((await left).at(-1)?.activity).toMatchObject({ kind: "assistant", text: "bye" });
  });

  it("goes on with a turn that was left open there, once it is over there, and not while a computer is missing", async () => {
    const rig = await start();
    await rig.coordinator.send("hello");
    rig.answer("hi");
    await rig.coordinator.adopt(report(asked(rig, "start the shop tests"), true));
    expect(rig.pieces.flatMap(({ sent }) => sent)).toEqual(["hello"]);
    await rig.coordinator.adopt(report({ rows: [], memory: rig.memory.state() }, false));
    expect(newest(rig).sent).toEqual([expect.stringContaining("goes on with it")]);

    const again = rig.restarted();
    await again.coordinator.adopt(asked(rig, "and the site tests"));
    const missing = again.restarted();
    await missing.coordinator.comeBack(async () => Promise.resolve({ reports: [], isAll: false }));
    expect(newest(missing).sent).toEqual([]);
    await missing.coordinator.comeBack();
    expect(newest(missing).sent).toEqual([expect.stringContaining("goes on with it")]);
  });

  it("does not wait for an open question: the computer that goes on asks it again", async () => {
    const rig = await start();
    await rig.coordinator.send("deploy the shop");
    const piece = newest(rig);
    piece.facts = { ...piece.facts, status: "waiting" };
    expect((await rig.coordinator.leave()).map(({ activity }) => activity.kind)).toEqual(["user"]);
    expect(piece.ended).toBe(true);
  });

  it("acts again while the last turn still finishes: that answer is neither stopped nor asked for twice", async () => {
    const rig = await start();
    await rig.coordinator.send("start the shop tests");
    const left = rig.coordinator.leave();
    const next = rig.nextTurn();
    await next.coordinator.comeBack();
    const [first, second] = rig.pieces;
    expect([first?.ended, second?.ended, second?.sent]).toEqual([false, false, []]);
    if (first === undefined) throw new Error("no piece runs");
    first.rows.push({ id: "late-answer", ts: at(3), kind: "assistant", text: "all green" });
    first.facts = { ...first.facts, status: "idle" };
    await next.coordinator.adopt({ rows: await left, memory: rig.memory.state() });
    expect([first.ended, newest(next).ended]).toEqual([true, false]);
    expect((await next.told(newest(next)))[0]).toContain("all green");
  });

  it("tells the owner in the chat what it could not be woken for", async () => {
    const rig = await start();
    rig.memory.watch([{ machine: rig.machine, sessionId: "gone", title: "Shop tests", at: START, worked: true }]);
    rig.failStart();
    await expect(rig.coordinator.lookForDone()).rejects.toThrow("no login");
    expect(rig.diary.rows().map(({ activity }) => activity)).toMatchObject([{ kind: "system", text: expect.stringContaining("Shop tests") as string }]);
  });
});
