import { statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BROKER_NOW, setupBroker } from "../../test/support/brokerSetup.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { CONFIG_DEFAULTS } from "../config/config.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import type { Activity, SessionSummary } from "../contract/schema.js";
import { createLogger } from "../core/log.js";
import type { Broker } from "../permissions/broker.js";
import type { SessionRecord } from "../sessions/store.js";
import { ASKED_BY, COLD_CHOICES, SENDER_GONE_REASON, STOPPED_PROBLEM, type ColdGate } from "../permissions/coldGate.js";
import { COLD_STATE_FILE, coldStateFile, type HeldMessage } from "../permissions/coldState.js";
import { COLD_RESUME_QUOTA } from "../permissions/dialogs.js";
import { coldMessages, coldWiringOf, type ColdActions } from "./coldMessages.js";

const ID = "sess_cold";
const NEW_ID = "sess_fresh";
const LAST_TURN = "2026-11-15T07:00:00.000Z";
const COLD: SessionSummary = { ...sessionSummaryFixtures["idleResume"] as SessionSummary, id: ID, status: "idle", contextTokens: 150_000, lastTurnAt: LAST_TURN, cacheExpiresAt: "2026-11-15T08:00:00.000Z" };

/**
 * `rows`: the chat's transcript rows as the session store reads them. `confirming`: texts whose send is typed into the
 * terminal and then waits for its transcript line, which never comes in time (the delivery check of a terminal chat).
 */
type Rig = {
  broker: Broker; gate: ColdGate; stateDir: string; calls: string[]; logs: string[]; summary: SessionSummary | undefined; failing: Set<string>;
  hold(text: string, clientMessageId?: string): boolean; closers: (() => void)[]; rows: Activity[]; confirming: Set<string>;
};

/** A gate over the state file in `stateDir`; a second rig on the same folder is the daemon after a restart. */
function rig(stateDir = makeTempDir("fd-cold-state-"), rows: Activity[] = []): Rig {
  const { broker } = setupBroker(60_000);
  const r = { broker, stateDir, calls: [] as string[], logs: [] as string[], summary: COLD as SessionSummary | undefined, failing: new Set<string>(), closers: [] as (() => void)[], rows, confirming: new Set<string>() };
  const step = async <T>(name: string, value: T): Promise<T> => {
    r.calls.push(name);
    return r.failing.has(name.split(" ")[0] ?? "") ? Promise.reject(new Error(`${name.split(" ")[0] ?? ""} broke`)) : Promise.resolve(value);
  };
  const actions: ColdActions = {
    message: async (sessionId, text) => (r.confirming.has(text) ? confirmingForever(r, `message ${sessionId} ${text}`) : step(`message ${sessionId} ${text}`, "delivered")),
    clear: async (sessionId) => step(`clear ${sessionId}`, NEW_ID),
    compact: async (sessionId) => step(`compact ${sessionId}`, undefined),
    resume: async (sessionId) => step(`resume ${sessionId}`, sessionId),
  };
  const logger = createLogger((line) => r.logs.push(line), () => BROKER_NOW);
  const base = coldWiringOf({ coldResume: CONFIG_DEFAULTS.coldResume, stateDir }, { find: () => undefined, refresh: () => { r.calls.push("refresh"); }, activities: () => [] }, logger, (close) => r.closers.push(close));
  const wiring = { ...base, now: (): number => BROKER_NOW.getTime(), summary: (): SessionSummary | undefined => r.summary, rows: (): Activity[] => r.rows };
  const gate = coldMessages(broker, wiring, { actions: () => actions, attached: () => [] });
  return Object.assign(r, { gate, hold: (text: string, clientMessageId?: string): boolean => gate.hold(ID, { text, attachmentIds: [], ...(clientMessageId === undefined ? {} : { clientMessageId }) } satisfies HeldMessage) });
}

/** The text is in the terminal now; its transcript line is still awaited when the daemon stops. */
async function confirmingForever(r: Pick<Rig, "calls">, name: string): Promise<"delivered"> {
  r.calls.push(name);
  return new Promise(() => undefined);
}

/** The user row the chat's transcript shows for `text`, `afterMs` after the fixed clock of the rigs. */
const userRow = (text: string, afterMs: number): Activity => ({ id: `u-${String(afterMs)}`, ts: new Date(BROKER_NOW.getTime() + afterMs).toISOString(), kind: "user", text });

/** The daemon stops: what runs at shutdown, then the broker withdraws every open question. */
function stop(r: Rig): void {
  for (const close of r.closers) close();
  r.broker.close();
}

type Dialog = Extract<Activity, { kind: "dialog" }>;
/** The question rows with what became of each message; the words on the rows are checked on their own (L-6, `worded`). */
type Outcome = NonNullable<Dialog["messages"]>[number];
const unworded = ({ clientMessageId, state, reason, sessionId }: Outcome): Outcome => ({ clientMessageId, state, ...(reason === undefined ? {} : { reason }), ...(sessionId === undefined ? {} : { sessionId }) });
const dialogs = (r: Rig): Dialog[] => r.broker.activities(ID).flatMap((a) => (a.kind === "dialog" ? [{ ...a, ...(a.messages === undefined ? {} : { messages: a.messages.map(unworded) }) }] : []));
const worded = (r: Rig): Dialog[] => r.broker.activities(ID).flatMap((a) => (a.kind === "dialog" ? [a] : []));
const pending = (r: Rig): Dialog | undefined => dialogs(r).find((d) => d.state === "pending");
const answer = (r: Rig, choice: string): void => { r.broker.answerDialog(ID, pending(r)?.requestId ?? "", choice); };
const logged = (r: Rig, msg: string): boolean => r.logs.some((line) => (JSON.parse(line) as { msg: string }).msg === msg);
const waitingInFile = (r: Rig): string[] => coldStateFile(r.stateDir).read().flatMap((chat) => chat.messages.map((m) => m.text));
/** What the question's row says of messages that went out: each went to the chat `to` (#246). */
const sentTo = (to: string, ...clientMessageIds: string[]): { clientMessageId: string; state: "sent"; sessionId: string }[] =>
  clientMessageIds.map((clientMessageId) => ({ clientMessageId, state: "sent", sessionId: to }));
const allSent = (r: Rig): boolean => dialogs(r)[0]?.messages?.every((m) => m.state === "sent") === true;
const loggedLines = (r: Rig, msg: string): Record<string, unknown>[] =>
  r.logs.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line["msg"] === msg);

describe("the cold question before a message (#237)", () => {
  it("holds a message to a cold chat, asks with Claude Code's own card, and sends every waiting message after Resume", async () => {
    const r = rig();
    expect(r.hold("first")).toBe(true);
    expect(r.hold("second")).toBe(true);
    expect(r.calls).toEqual([]);
    expect(dialogs(r)).toMatchObject([{ dialogKind: COLD_RESUME_QUOTA, choices: COLD_CHOICES, state: "pending", payload: { inactiveSince: Date.parse(LAST_TURN), contextTokens: 150_000, askedBy: ASKED_BY, focusedAction: "none" } }]);
    expect(r.broker.pendingKind(ID)).toBe("dialog");
    answer(r, "resume");
    await waitUntil(() => r.calls.length === 3);
    expect(r.calls).toEqual(["refresh", `message ${ID} first`, `message ${ID} second`]);
    expect(waitingInFile(r)).toEqual([]);
    // The same resume is not asked again: the answer came for this last turn.
    expect(r.hold("third")).toBe(false);
    expect(logged(r, "cold_resume_sent_answered")).toBe(true);
    // A later turn that went cold again is a new resume: asked again.
    r.summary = { ...COLD, lastTurnAt: "2026-11-15T07:30:00.000Z", cacheExpiresAt: "2026-11-15T08:30:00.000Z" };
    expect(r.hold("fourth")).toBe(true);
    expect(dialogs(r).filter((d) => d.state === "pending")).toHaveLength(1);
  });

  it("compacts first, or starts a new conversation and sends the messages there, or sends nothing on Don't send", async () => {
    const compacting = rig();
    compacting.hold("after summary");
    answer(compacting, "compact");
    await waitUntil(() => compacting.calls.length === 3);
    expect(compacting.calls).toEqual(["refresh", `compact ${ID}`, `message ${ID} after summary`]);
    const fresh = rig();
    fresh.hold("in the new chat");
    answer(fresh, "new_conversation");
    await waitUntil(() => fresh.calls.length === 3);
    expect(fresh.calls).toEqual(["refresh", `clear ${ID}`, `message ${NEW_ID} in the new chat`]);
    const declined = rig();
    declined.hold("not wanted");
    answer(declined, "discard");
    await waitUntil(() => logged(declined, "cold_resume_discarded"));
    expect(declined.calls).toEqual([]);
    expect(waitingInFile(declined)).toEqual([]);
  });

  it("lists the messages it holds by client id on the question's row, and marks them not sent with the reason on Don't send (#239)", async () => {
    const r = rig();
    r.hold("one", "c1");
    r.hold("two", "c2");
    expect(pending(r)?.messages).toEqual([{ clientMessageId: "c1", state: "held" }, { clientMessageId: "c2", state: "held" }]);
    answer(r, "discard");
    await waitUntil(() => dialogs(r)[0]?.messages?.[0]?.state === "not_sent");
    const reason = "You chose not to send it: the chat was idle for 3 h and sending it would read 150k tokens again.";
    expect(dialogs(r)[0]?.messages).toEqual([{ clientMessageId: "c1", state: "not_sent", reason }, { clientMessageId: "c2", state: "not_sent", reason }]);
    expect(r.calls).toEqual([]);
  });

  it("puts the words of every held message on the row, also of one sent without an id (L-6)", () => {
    const r = rig();
    r.hold("one", "c1");
    r.hold("without an id");
    const [first, second] = worded(r)[0]?.messages ?? [];
    expect(first).toEqual({ clientMessageId: "c1", state: "held", text: "one" });
    expect(second).toMatchObject({ state: "held", text: "without an id" });
    expect(second?.clientMessageId).toMatch(/^fardesk-[0-9a-f-]{36}$/);
    // The made id is kept on disk: after a restart the row lists the message under the same id.
    expect(coldStateFile(r.stateDir).read()[0]?.messages[1]?.clientMessageId).toBe(second?.clientMessageId);
  });

  it("drops the waiting messages of a revoked device but never one already on its way (L-6)", async () => {
    const r = rig();
    r.confirming.add("on its way");
    r.gate.hold(ID, { text: "on its way", attachmentIds: [], clientMessageId: "c1", sender: "dev-gone" });
    r.gate.hold(ID, { text: "still waiting", attachmentIds: [], clientMessageId: "c2", sender: "dev-gone" });
    r.gate.hold(ID, { text: "from the machine", attachmentIds: [], clientMessageId: "c3", sender: "master" });
    answer(r, "resume");
    await waitUntil(() => r.calls.includes(`message ${ID} on its way`));
    r.gate.forget(["dev-gone", "master"]);
    expect(waitingInFile(r)).toEqual(["on its way", "from the machine"]);
    expect(worded(r)[0]?.messages).toEqual([
      { clientMessageId: "c2", state: "not_sent", reason: SENDER_GONE_REASON, text: "still waiting" },
      { clientMessageId: "c1", state: "held", text: "on its way" },
      { clientMessageId: "c3", state: "held", text: "from the machine" },
    ]);
    expect(logged(r, "cold_resume_sender_gone")).toBe(true);
  });

  it("reads a file written before the sender was kept, and keeps its messages: they count as the machine's own", () => {
    const stateDir = makeTempDir("fd-cold-old-");
    coldStateFile(stateDir).write([{ sessionId: ID, cold: { inactiveSince: Date.parse(LAST_TURN), contextTokens: 150_000 }, messages: [{ text: "older words", attachmentIds: [], clientMessageId: "c1" }], asked: true, problem: null }]);
    const r = rig(stateDir);
    r.gate.forget(["dev-any"]);
    expect(worded(r)[0]?.messages).toEqual([{ clientMessageId: "c1", state: "held", text: "older words" }]);
  });

  it("keeps a message held on the answered question's row until it went out, then says where it went (#246)", async () => {
    const r = rig();
    r.confirming.add("two");
    r.hold("one", "c1");
    answer(r, "compact");
    r.hold("two", "c2");
    await waitUntil(() => r.calls.length === 4);
    // "two" is on its way (a terminal chat confirms it from the transcript): still held, "one" went out.
    expect(dialogs(r)).toMatchObject([{ state: "answered", messages: [sentTo(ID, "c1")[0], { clientMessageId: "c2", state: "held" }] }]);
  });

  it("keeps waiting messages on disk: after a restart the question comes again and the messages go out once, in order", async () => {
    const before = rig();
    before.hold("one", "c1");
    before.hold("two", "c2");
    expect(before.hold("one again", "c1")).toBe(true);
    expect(waitingInFile(before)).toEqual(["one", "two"]);
    expect(statSync(join(before.stateDir, COLD_STATE_FILE)).mode & 0o777).toBe(0o600);
    stop(before);
    expect(waitingInFile(before)).toEqual(["one", "two"]);
    const after = rig(before.stateDir);
    expect(pending(after)).toMatchObject({ dialogKind: COLD_RESUME_QUOTA, payload: { askedBy: ASKED_BY, contextTokens: 150_000 }, messages: [{ clientMessageId: "c1", state: "held" }, { clientMessageId: "c2", state: "held" }] });
    expect(after.hold("three", "c3")).toBe(true);
    answer(after, "resume");
    await waitUntil(() => after.calls.length === 4);
    expect(after.calls).toEqual(["refresh", `message ${ID} one`, `message ${ID} two`, `message ${ID} three`]);
    expect(waitingInFile(after)).toEqual([]);
  });

  it("never sends a message twice when the daemon restarts while a terminal chat's delivery is being confirmed (#239)", async () => {
    const before = rig();
    before.confirming.add("typed once");
    before.hold("typed once", "c1");
    before.hold("still waiting", "c2");
    answer(before, "resume");
    await waitUntil(() => before.calls.includes(`message ${ID} typed once`));
    stop(before);
    // The terminal wrote the message to the transcript after the daemon stopped looking.
    const after = rig(before.stateDir, [userRow("typed once", 500)]);
    const askedAgain = pending(after)?.messages;
    answer(after, "resume");
    await waitUntil(() => after.calls.includes(`message ${ID} still waiting`));
    expect([...before.calls, ...after.calls].filter((call) => call === `message ${ID} typed once`)).toHaveLength(1);
    expect(after.calls).toEqual(["refresh", `message ${ID} still waiting`]);
    expect(askedAgain).toEqual([{ clientMessageId: "c2", state: "held" }]);
    expect(logged(after, "cold_resume_already_in_chat")).toBe(true);
    expect(waitingInFile(after)).toEqual([]);
  });

  it("keeps a message waiting after a restart when only an older row with the same words is there (CXG-7)", async () => {
    // Typed at the computer half a second before the send began: inside the clock slack, but not this message.
    const older = [userRow("yes", -500)];
    const before = rig(undefined, older);
    before.confirming.add("yes");
    before.hold("yes", "c1");
    answer(before, "resume");
    await waitUntil(() => before.calls.includes(`message ${ID} yes`));
    stop(before);
    const after = rig(before.stateDir, older);
    expect(pending(after)?.messages).toEqual([{ clientMessageId: "c1", state: "held" }]);
    expect(waitingInFile(after)).toEqual(["yes"]);
    expect(logged(after, "cold_resume_already_in_chat")).toBe(false);
  });

  it("still finds a message after a restart in a state file written before the mark existed", () => {
    const stateDir = makeTempDir("fd-cold-state-");
    const since = BROKER_NOW.getTime();
    coldStateFile(stateDir).write([{ sessionId: ID, cold: { inactiveSince: Date.parse(LAST_TURN), contextTokens: 150_000 }, messages: [{ text: "older file", attachmentIds: [], clientMessageId: "c1", sending: { sessionId: ID, since } }], asked: true, problem: null }]);
    const after = rig(stateDir, [userRow("older file", 300)]);
    expect(pending(after)).toBeUndefined();
    expect(waitingInFile(after)).toEqual([]);
  });

  it("asks nothing after a restart when the message being sent was all that waited and it arrived", async () => {
    const before = rig();
    before.confirming.add("only one");
    before.hold("only one", "c1");
    answer(before, "resume");
    await waitUntil(() => before.calls.length === 2);
    stop(before);
    // Claude Code may join queued messages into one user turn: the message is found inside it.
    const after = rig(before.stateDir, [userRow("an older line", -60_000), { ...userRow("Earlier words. only one", 900), id: "u-joined" }]);
    expect(pending(after)).toBeUndefined();
    expect(waitingInFile(after)).toEqual([]);
  });

  it("sends a message without words again after a restart: no row of the chat can show that it arrived", async () => {
    const before = rig();
    before.confirming.add("");
    before.hold("", "c1");
    answer(before, "resume");
    await waitUntil(() => before.calls.length === 2);
    stop(before);
    const after = rig(before.stateDir, [userRow("another message", 500)]);
    expect(pending(after)?.messages).toEqual([{ clientMessageId: "c1", state: "held" }]);
    expect(logged(after, "cold_resume_already_in_chat")).toBe(false);
  });

  it("does not send again a message whose confirmation failed but that reached the chat late", async () => {
    const r = rig();
    r.failing.add("message");
    r.hold("late", "c1");
    answer(r, "resume");
    await waitUntil(() => pending(r)?.payload["problem"] !== undefined);
    r.rows = [userRow("late", 2000)];
    r.failing.clear();
    answer(r, "resume");
    await waitUntil(() => waitingInFile(r).length === 0);
    expect(r.calls.filter((call) => call === `message ${ID} late`)).toHaveLength(1);
  });

  it("looks a message up only in a chat the store lists: right after a start a missing chat has no rows yet", () => {
    const row = userRow("listed", 0);
    const store = { find: (id: string): SessionRecord | undefined => (id === ID ? { summary: COLD } as unknown as SessionRecord : undefined), refresh: (): void => undefined, activities: (): Activity[] => [row] };
    const wiring = coldWiringOf({ coldResume: CONFIG_DEFAULTS.coldResume, stateDir: makeTempDir("fd-cold-rows-") }, store, createLogger(() => undefined, () => BROKER_NOW), () => undefined);
    expect(wiring.rows(ID)).toEqual([row]);
    expect(wiring.rows("sess_unknown")).toEqual([]);
  });

  it("sends it once after a restart when the send never reached the chat", async () => {
    const before = rig();
    before.confirming.add("lost on the way");
    before.hold("lost on the way", "c1");
    answer(before, "resume");
    await waitUntil(() => before.calls.length === 2);
    stop(before);
    // An older identical line does not count: only what the chat wrote since the send began.
    const after = rig(before.stateDir, [userRow("lost on the way", -60_000)]);
    expect(pending(after)?.messages).toEqual([{ clientMessageId: "c1", state: "held" }]);
    answer(after, "resume");
    await waitUntil(() => after.calls.length === 2);
    expect(after.calls).toEqual(["refresh", `message ${ID} lost on the way`]);
  });

  it("asks again with what failed when the answer cannot be carried out, and the messages still go out after the next answer", async () => {
    const r = rig();
    r.failing.add("compact");
    r.hold("kept");
    answer(r, "compact");
    await waitUntil(() => pending(r)?.payload["problem"] !== undefined);
    expect(pending(r)?.payload["problem"]).toBe("The summary (/compact) did not work: compact broke. Your message still waits: choose again.");
    expect(waitingInFile(r)).toEqual(["kept"]);
    answer(r, "resume");
    await waitUntil(() => r.calls.includes(`message ${ID} kept`));
    expect(waitingInFile(r)).toEqual([]);
  });

  it("asks again when the chat stops while asking, and resumes the stopped chat before sending", async () => {
    const r = rig();
    r.hold("after the end");
    r.broker.cancelSession(ID);
    await waitUntil(() => pending(r)?.payload["problem"] === STOPPED_PROBLEM);
    r.summary = { ...COLD, status: "ended" };
    answer(r, "resume");
    await waitUntil(() => r.calls.length === 3);
    expect(r.calls).toEqual(["refresh", `resume ${ID}`, `message ${ID} after the end`]);
  });

  it("does not ask when Claude Code's own cold dialog was answered after the last turn", () => {
    const r = rig();
    const own = r.broker.askDialog({ sessionId: ID, dialogKind: COLD_RESUME_QUOTA, payload: { inactiveSince: Date.parse(LAST_TURN), contextTokens: 150_000 }, choices: ["resume", "dismiss"] });
    r.broker.answerDialog(ID, own.requestId, "resume");
    expect(r.hold("after Claude Code asked")).toBe(false);
  });

  it("sends at once to a warm, small, busy or unknown chat", () => {
    const r = rig();
    r.summary = { ...COLD, cacheExpiresAt: "2026-11-15T11:00:00.000Z" };
    expect(r.hold("warm")).toBe(false);
    r.summary = { ...COLD, contextTokens: 10_000 };
    expect(r.hold("small")).toBe(false);
    expect(logged(r, "cold_resume_sent_small")).toBe(true);
    r.summary = { ...COLD, status: "working" };
    expect(r.hold("busy")).toBe(false);
    r.summary = undefined;
    expect(r.hold("unknown")).toBe(false);
    expect(dialogs(r)).toEqual([]);
  });

  it("keeps a message that comes while the answer is carried out behind the waiting ones", async () => {
    const r = rig();
    r.hold("one");
    answer(r, "compact");
    expect(r.hold("two")).toBe(true);
    await waitUntil(() => r.calls.length === 4);
    expect(r.calls).toEqual(["refresh", `compact ${ID}`, `message ${ID} one`, `message ${ID} two`]);
  });
});

// #246: the owner chose "New conversation" and did not see his message again: it went into the new chat, and nothing told
// the app. Each branch: where the waiting messages go, once each, and what the question's row and the log say about it.
describe("where the held messages go after each answer (#246)", () => {
  it("Resume: every waiting message goes to the same chat once, and the row says it went there", async () => {
    const r = rig();
    r.hold("one", "c1");
    r.hold("two", "c2");
    answer(r, "resume");
    await waitUntil(() => allSent(r));
    expect(r.calls).toEqual(["refresh", `message ${ID} one`, `message ${ID} two`]);
    expect(dialogs(r)[0]?.messages).toEqual(sentTo(ID, "c1", "c2"));
    expect(loggedLines(r, "cold_resume_released")).toMatchObject([{ sessionId: ID, to: ID, sent: 2 }]);
  });

  it("Summary: the summary runs first, then the message goes to the same chat once", async () => {
    const r = rig();
    r.hold("after the summary", "c1");
    answer(r, "compact");
    await waitUntil(() => allSent(r));
    expect(r.calls).toEqual(["refresh", `compact ${ID}`, `message ${ID} after the summary`]);
    expect(dialogs(r)[0]?.messages).toEqual(sentTo(ID, "c1"));
    expect(loggedLines(r, "cold_resume_released")).toMatchObject([{ sessionId: ID, to: ID, sent: 1 }]);
  });

  it("New conversation: the messages are the first ones of the new chat, each once, never sent to the old one, and the row names the new chat", async () => {
    const r = rig();
    r.hold("first words", "c1");
    r.hold("second words", "c2");
    answer(r, "new_conversation");
    await waitUntil(() => allSent(r));
    expect(r.calls).toEqual(["refresh", `clear ${ID}`, `message ${NEW_ID} first words`, `message ${NEW_ID} second words`]);
    expect(r.calls.filter((call) => call.startsWith(`message ${ID} `))).toEqual([]);
    expect(dialogs(r)[0]?.messages).toEqual(sentTo(NEW_ID, "c1", "c2"));
    expect(loggedLines(r, "cold_resume_released")).toMatchObject([{ sessionId: ID, to: NEW_ID, sent: 2 }]);
    // The log never carries the words of a message.
    expect(loggedLines(r, "cold_resume_released").some((line) => JSON.stringify(line).includes("words"))).toBe(false);
    expect(waitingInFile(r)).toEqual([]);
  });

  it("New conversation: a resend of the same message (same client id) while it is carried out is not sent a second time", async () => {
    const r = rig();
    r.confirming.add("only once");
    r.hold("only once", "c1");
    answer(r, "new_conversation");
    await waitUntil(() => r.calls.includes(`message ${NEW_ID} only once`));
    expect(r.hold("only once", "c1")).toBe(true);
    expect(r.calls.filter((call) => call.endsWith("only once"))).toEqual([`message ${NEW_ID} only once`]);
  });

  it("forgets a chat once its question is answered and the chat ran again, not before (#305)", async () => {
    const r = rig();
    r.hold("kept back", "c1");
    answer(r, "discard");
    await waitUntil(() => logged(r, "cold_resume_discarded"));
    // The answer still counts while the chat waits in the same idle stretch: it is not asked again.
    expect(r.hold("again")).toBe(false);
    expect(r.gate.remembered()).toBe(1);
    r.summary = { ...COLD, status: "working" };
    expect(r.hold("while it works")).toBe(false);
    expect(r.gate.remembered()).toBe(0);
  });

  it("Don't send: nothing goes anywhere and nothing is released", async () => {
    const r = rig();
    r.hold("kept back", "c1");
    answer(r, "discard");
    await waitUntil(() => dialogs(r)[0]?.messages?.[0]?.state === "not_sent");
    expect(r.calls).toEqual([]);
    expect(loggedLines(r, "cold_resume_released")).toEqual([]);
  });

  it("a question asked again after a failed clear lists only what still waits, and the new row says where it went", async () => {
    const r = rig();
    r.failing.add("clear");
    r.hold("still here", "c1");
    answer(r, "new_conversation");
    await waitUntil(() => pending(r)?.payload["problem"] !== undefined);
    expect(pending(r)?.messages).toEqual([{ clientMessageId: "c1", state: "held" }]);
    r.failing.clear();
    answer(r, "new_conversation");
    await waitUntil(() => dialogs(r)[1]?.messages?.[0]?.state === "sent");
    expect(dialogs(r)[1]?.messages).toEqual(sentTo(NEW_ID, "c1"));
    expect(r.calls.filter((call) => call.startsWith("message"))).toEqual([`message ${NEW_ID} still here`]);
  });
});
