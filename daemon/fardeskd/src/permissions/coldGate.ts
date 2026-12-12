// The owner's question before a cold chat is read again (#237): a message to such a chat waits, the phone gets the same
// card as Claude Code's own "Resume this conversation?" dialog (kind cold_resume_quota, so every app that knows that
// dialog shows it), and only the owner's answer sends it: as it is, after /compact, into a new conversation (/clear), or
// not at all. Nothing is dropped on its own: waiting messages are on disk (coldState.ts), a failed answer or a chat that
// stopped meanwhile asks again with one line that says why, and a daemon restart asks again for what still waits.
// The question's row lists the app's messages it holds by client message id, and marks them not sent on "Don't send" (#239)
// or sent, with the chat each went to, once it went out (#246: after "New conversation" the app learns the new chat there).
import { randomUUID } from "node:crypto";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import type { Logger } from "../core/log.js";
import { truncate } from "../feed/text.js";
import type { Broker, BrokerAnswer } from "./broker.js";
import type { HeldOutcome } from "../contract/heldOutcome.js";
import { coldVerdict, idleWords, tokenWords, type Cold, type ColdFacts, type ColdLimits } from "./coldRule.js";
import type { ColdState, HeldMessage, WaitingChat } from "./coldState.js";
import { COLD_RESUME_QUOTA } from "./dialogs.js";

export type ColdChoice = "resume" | "new_conversation" | "compact";
/** The waiting messages are not sent. Not Claude Code's "dismiss": older apps title that "Not now", which reads as "later". */
export const DISCARD = "discard";
/** In the order Claude Code lists them, so the card looks the same. */
export const COLD_CHOICES = ["resume", "new_conversation", "compact", DISCARD];
/** Marks the payload of a question the daemon asks itself (Claude Code's own dialog has no such key). */
export const ASKED_BY = "fardesk";
export const STOPPED_PROBLEM = "The chat stopped while your message waited. Your answer resumes it first.";
/** The most of a held message's words the question's row carries (L-6). */
export const MAX_HELD_TEXT = 500;
/** Why a held message of a device that was revoked or signed out is not sent (L-6). */
export const SENDER_GONE_REASON = "Not sent: the device that sent it was revoked or signed out before the question was answered.";
/** The id a message without a client message id is listed under, so its words show on the row too. */
const DAEMON_ID_PREFIX = "fardesk-";

export type ColdGateDeps = {
  broker: Broker;
  log: Logger;
  limits: ColdLimits;
  now(): number;
  state: ColdState;
  /** The facts of a chat that reads a message now (an idle one); null for every other chat: a busy one is warm, an ended one refuses. */
  facts(sessionId: string): ColdFacts | null;
  /** Carries out the choice (resuming a stopped chat first) and resolves with the chat the messages go to and what sends each. */
  prepare(sessionId: string, choice: ColdChoice): Promise<ColdSending>;
  /** True when the chat a message was being sent to (`sending`) shows it in its transcript since that send began. */
  arrived(message: HeldMessage): boolean;
  /** The ids of the rows of chat `sessionId` that show the message's words already, before it is sent (saved as `sending.seen`). */
  seen(sessionId: string, message: HeldMessage): string[];
};

/** Where the waiting messages go after the answer (the new id after /clear) and what sends one. */
export type ColdSending = { target: string; send: (message: HeldMessage) => Promise<unknown> };

export type ColdGate = {
  /** True when the message waits for the owner (asked now, or a question is already open or being carried out); false: send it now. */
  hold(sessionId: string, message: HeldMessage): boolean;
  /**
   * These devices were revoked or signed out (L-6): every waiting message they sent is dropped and its row says not sent.
   * A question with nothing left to send ends. The machine itself (`master`) is never dropped.
   */
  forget(deviceIds: readonly string[]): void;
  /** The daemon stops: open questions stay in the file and are asked again at the next start. */
  close(): void;
  /** How many chats the gate remembers anything of: not one per chat it ever asked about (#305). */
  remembered(): number;
};

/**
 * `answered`: since when each chat was idle when the owner last answered (that resume is not asked again).
 * `asking`: the request id of each chat's newest question, whose row lists the messages it holds (#239).
 * `went`: per chat, the messages of the newest question that went out already, each with the chat it went to (#246).
 */
type Gate = {
  deps: ColdGateDeps; open: Map<string, WaitingChat>; answered: Map<string, number>; asking: Map<string, string>; went: Map<string, HeldOutcome[]>; closing: boolean;
  /** The chats whose answer is being carried out, and the messages on their way right now (they cannot be called back). */
  releasing: Set<string>; inFlight: Set<HeldMessage>;
};

const persist = (gate: Gate): void => { gate.deps.state.write([...gate.open.values()]); };

/** A message without a client message id gets one made here: the row lists it, with its words, like any other. */
const withId = (message: HeldMessage): HeldMessage => (message.clientMessageId === undefined ? { ...message, clientMessageId: `${DAEMON_ID_PREFIX}${randomUUID()}` } : message);

/** One row entry: the message's id, what became of it, and its words (cut), so the card shows what an answer sends. */
const outcomeOf = ({ clientMessageId, text }: HeldMessage, outcome: Omit<HeldOutcome, "clientMessageId" | "text">): HeldOutcome[] =>
  clientMessageId === undefined ? [] : [{ clientMessageId, ...outcome, text: truncate(text, MAX_HELD_TEXT) }];

/** The waiting messages, each with one outcome: what the question's row says (#239). */
const outcomes = (chat: WaitingChat, outcome: Omit<HeldOutcome, "clientMessageId" | "text">): HeldOutcome[] => chat.messages.flatMap((message) => outcomeOf(message, outcome));

const HELD = { state: "held" } as const;

/** The row lists, in order, what went out already (and where), then the messages still waiting with `outcome`. */
function showOutcomes(gate: Gate, chat: WaitingChat, outcome: Omit<HeldOutcome, "clientMessageId" | "text">): void {
  const requestId = gate.asking.get(chat.sessionId);
  const went = gate.went.get(chat.sessionId) ?? [];
  if (requestId !== undefined) gate.deps.broker.setDialogMessages(chat.sessionId, requestId, [...went, ...outcomes(chat, outcome)]);
}

/**
 * A message went out to the chat `to` (#246): the question's row says so, so the app shows it there. After "New
 * conversation" that is the new chat, which the app cannot know otherwise: it did not ask for that /clear itself.
 */
function wentOut(gate: Gate, chat: WaitingChat, message: HeldMessage, to: string): void {
  settled(gate, chat, outcomeOf(message, { state: "sent", sessionId: to }));
  showOutcomes(gate, chat, HELD);
}

/** Outcomes that are final (sent, or dropped with its sender) stay on the row ahead of what still waits. */
function settled(gate: Gate, chat: WaitingChat, final: HeldOutcome[]): void {
  if (final.length > 0) gate.went.set(chat.sessionId, [...(gate.went.get(chat.sessionId) ?? []), ...final]);
}

/** Why a message the owner chose not to send was not sent, in the words the app shows under it. */
function notSentReason(gate: Gate, cold: Cold): string {
  return `You chose not to send it: the chat was idle for ${idleWords(cold.inactiveSince, gate.deps.now())} and sending it would read ${tokenWords(cold.contextTokens)} tokens again.`;
}

/** Claude Code's own cold dialog, answered after the chat's last turn: the owner already decided about this resume. */
const isClaudeCodeAnswer = (activity: ReturnType<Broker["activities"]>[number], since: number): boolean =>
  activity.kind === "dialog" && activity.dialogKind === COLD_RESUME_QUOTA && activity.payload["askedBy"] !== ASKED_BY && activity.state === "answered" && Date.parse(activity.ts) >= since;

function answeredBefore(gate: Gate, sessionId: string, cold: Cold): boolean {
  if (gate.answered.get(sessionId) === cold.inactiveSince) return true;
  return gate.deps.broker.activities(sessionId).some((activity) => isClaudeCodeAnswer(activity, cold.inactiveSince));
}

function ask(gate: Gate, chat: WaitingChat): void {
  const { sessionId, cold, problem } = chat;
  const payload = { ...cold, trigger: "send", focusedAction: "none", offersLookUp: false, offersSummary: true, askedBy: ASKED_BY, ...(problem === null ? {} : { problem }) };
  const { requestId, answer } = gate.deps.broker.askDialog({ sessionId, dialogKind: COLD_RESUME_QUOTA, payload, choices: COLD_CHOICES, messages: outcomes(chat, HELD) });
  gate.asking.set(sessionId, requestId);
  // A question asked again lists only what still waits: what went out is on the earlier question's row.
  gate.went.delete(sessionId);
  chat.asked = true;
  persist(gate);
  gate.deps.log.info("cold_resume_asked", { sessionId, idleMinutes: Math.round((gate.deps.now() - cold.inactiveSince) / 60_000), contextTokens: cold.contextTokens, problem });
  void answer.then((answered) => { settle(gate, chat, answered); });
}

/**
 * A message whose send began earlier and that its chat already shows (#239): a terminal chat takes the text at once but
 * confirms it only a few seconds later, so neither a restart in between nor a confirmation that timed out may send it a
 * second time.
 */
function alreadyInChat(gate: Gate, sessionId: string, message: HeldMessage): boolean {
  if (message.sending === undefined || !gate.deps.arrived(message)) return false;
  gate.deps.log.info("cold_resume_already_in_chat", { sessionId, to: message.sending.sessionId });
  return true;
}

/** Where the waiting messages went and how many went (the log line of the release). */
type Released = { to: string; sent: number };

/**
 * Sends the waiting messages one by one: each is marked "being sent" in the file first and leaves it as soon as it went
 * out, so a restart never sends it again (a marked one is looked up in its chat's transcript first). The question's row
 * says of each that went out where it went (#246).
 */
async function release(gate: Gate, chat: WaitingChat, choice: ColdChoice): Promise<Released> {
  const { target, send } = await gate.deps.prepare(chat.sessionId, choice);
  let sent = 0;
  for (let next = chat.messages[0]; next !== undefined; next = chat.messages[0]) {
    // One that arrived already went to the chat its earlier send named.
    const arrived = alreadyInChat(gate, chat.sessionId, next);
    const to = arrived ? (next.sending?.sessionId ?? target) : target;
    if (!arrived) {
      next.sending = { sessionId: target, since: gate.deps.now(), seen: gate.deps.seen(target, next) };
      persist(gate);
      gate.inFlight.add(next);
      try {
        await send(next);
      } finally {
        gate.inFlight.delete(next);
      }
    }
    // By identity: a revoke while it was on its way may have dropped others meanwhile (forget), never this one.
    chat.messages = chat.messages.filter((message) => message !== next);
    persist(gate);
    sent += 1;
    wentOut(gate, chat, next, to);
  }
  return { to: target, sent };
}

/** A chat read from the file at start: what arrived before the restart leaves it; false when nothing is left to ask about. */
function stillWaits(gate: Gate, chat: WaitingChat): boolean {
  chat.messages = chat.messages.filter((message) => !alreadyInChat(gate, chat.sessionId, message));
  return chat.messages.length > 0;
}

function finish(gate: Gate, chat: WaitingChat): void {
  gate.open.delete(chat.sessionId);
  gate.went.delete(chat.sessionId);
  // Its row says everything already: nothing writes to the question any more (#305).
  gate.asking.delete(chat.sessionId);
  persist(gate);
}

/** An answer counts for the idle stretch it was given in: once the chat ran again, or is not idle any more, it is spent (#305). */
function forgetSpentAnswers(gate: Gate): void {
  for (const [sessionId, inactiveSince] of gate.answered) {
    const lastTurnAt = gate.deps.facts(sessionId)?.lastTurnAt ?? null;
    if (lastTurnAt === null || Date.parse(lastTurnAt) !== inactiveSince) gate.answered.delete(sessionId);
  }
}

/** The answer could not be carried out: the messages keep waiting and the owner is asked again, told what failed. */
function askAgain(gate: Gate, chat: WaitingChat, problem: string): void {
  chat.problem = problem;
  gate.deps.log.warn("cold_resume_asked_again", { sessionId: chat.sessionId, waiting: chat.messages.length, problem });
  ask(gate, chat);
}

function carryOut(gate: Gate, chat: WaitingChat, choice: ColdChoice): void {
  const { sessionId } = chat;
  gate.answered.set(sessionId, chat.cold.inactiveSince);
  gate.releasing.add(sessionId);
  release(gate, chat, choice).then(
    ({ to, sent }) => {
      gate.releasing.delete(sessionId);
      // Counts and ids only, never the words of a message.
      gate.deps.log.info("cold_resume_released", { sessionId, choice, to, sent });
      finish(gate, chat);
    },
    (error: unknown) => {
      gate.releasing.delete(sessionId);
      // Every waiting message was dropped meanwhile (its sender revoked): nothing is left to ask about.
      if (chat.messages.length === 0) finish(gate, chat);
      else askAgain(gate, chat, failureLine(choice, error));
    },
  );
}

const CHOICE_WORDS: Record<ColdChoice, string> = { resume: "Sending the message", compact: "The summary (/compact)", new_conversation: "The new conversation (/clear)" };

function failureLine(choice: ColdChoice, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `${CHOICE_WORDS[choice]} did not work: ${reason}. Your message still waits: choose again.`;
}

function settle(gate: Gate, chat: WaitingChat, answer: BrokerAnswer): void {
  if (gate.closing || gate.open.get(chat.sessionId) !== chat) return;
  // Withdrawn: the chat ended or was replaced while asking (the broker never times a dialog out). Ask again, the messages stay.
  if (answer.state !== "answered") {
    askAgain(gate, chat, STOPPED_PROBLEM);
    return;
  }
  gate.deps.log.info("cold_resume_answered", { sessionId: chat.sessionId, choice: answer.option, messages: chat.messages.length });
  if (answer.option !== DISCARD) {
    carryOut(gate, chat, answer.option as ColdChoice);
    return;
  }
  gate.deps.log.info("cold_resume_discarded", { sessionId: chat.sessionId, dropped: chat.messages.length });
  gate.answered.set(chat.sessionId, chat.cold.inactiveSince);
  showOutcomes(gate, chat, { state: "not_sent", reason: notSentReason(gate, chat.cold) });
  finish(gate, chat);
}

/** The chat is cold and nobody answered for this resume yet; every cold decision that sends without asking is logged. */
function coldToAsk(gate: Gate, sessionId: string): Cold | null {
  const facts = gate.deps.facts(sessionId);
  if (facts === null) return null;
  const verdict = coldVerdict(facts, gate.deps.limits, gate.deps.now());
  if (verdict === "warm") return null;
  if (verdict === "small") {
    gate.deps.log.info("cold_resume_sent_small", { sessionId, contextTokens: facts.contextTokens });
    return null;
  }
  if (!answeredBefore(gate, sessionId, verdict)) return verdict;
  gate.deps.log.info("cold_resume_sent_answered", { sessionId });
  return null;
}

/** A message joins the chat's waiting ones; a resend of one already waiting (same client message id) is not added twice. */
function addWaiting(gate: Gate, chat: WaitingChat, message: HeldMessage): void {
  const { clientMessageId } = message;
  if (clientMessageId !== undefined && chat.messages.some((held) => held.clientMessageId === clientMessageId)) return;
  chat.messages.push(message);
  persist(gate);
  showOutcomes(gate, chat, HELD);
}

/** The device that sent a message is gone: the message waits no longer. One on its way right now cannot be called back. */
const sentBy = (gate: Gate, gone: ReadonlySet<string>) => (message: HeldMessage): boolean =>
  message.sender !== undefined && gone.has(message.sender) && !gate.inFlight.has(message);

/** Drops the waiting messages of devices that were revoked or signed out (L-6); a question with nothing left ends. */
function forgetSenders(gate: Gate, deviceIds: readonly string[]): void {
  const gone = new Set(deviceIds.filter((id) => id !== MASTER_DEVICE_ID));
  const dropped = sentBy(gate, gone);
  for (const chat of [...gate.open.values()]) {
    const leaving = chat.messages.filter(dropped);
    if (leaving.length === 0) continue;
    chat.messages = chat.messages.filter((message) => !dropped(message));
    settled(gate, chat, leaving.flatMap((message) => outcomeOf(message, { state: "not_sent", reason: SENDER_GONE_REASON })));
    showOutcomes(gate, chat, HELD);
    gate.deps.log.info("cold_resume_sender_gone", { sessionId: chat.sessionId, dropped: leaving.length, waiting: chat.messages.length });
    if (chat.messages.length > 0 || gate.releasing.has(chat.sessionId)) {
      persist(gate);
      continue;
    }
    const requestId = gate.asking.get(chat.sessionId);
    finish(gate, chat);
    // After finish, so the withdrawn question is not asked again (settle finds the chat no longer open).
    if (requestId !== undefined) gate.deps.broker.cancelRequest(chat.sessionId, requestId);
  }
}

/** A chat read from a file written before #239 or L-6: a message without an id gets one, so the row lists its words. */
const loaded = (chat: WaitingChat): WaitingChat => ({ ...chat, messages: chat.messages.map(withId) });

export function createColdGate(deps: ColdGateDeps): ColdGate {
  const gate: Gate = { deps, open: new Map(), answered: new Map(), asking: new Map(), went: new Map(), closing: false, releasing: new Set(), inFlight: new Set() };
  const saved = deps.state.read().map(loaded);
  for (const chat of saved) if (stillWaits(gate, chat)) gate.open.set(chat.sessionId, chat);
  if (gate.open.size < saved.length) persist(gate);
  for (const chat of gate.open.values()) ask(gate, chat);
  return {
    hold(sessionId, held): boolean {
      const message = withId(held);
      const waiting = gate.open.get(sessionId);
      if (waiting !== undefined) {
        addWaiting(gate, waiting, message);
        return true;
      }
      forgetSpentAnswers(gate);
      const cold = coldToAsk(gate, sessionId);
      if (cold === null) return false;
      const chat: WaitingChat = { sessionId, cold, messages: [message], asked: false, problem: null };
      gate.open.set(sessionId, chat);
      ask(gate, chat);
      return true;
    },
    forget(deviceIds): void { forgetSenders(gate, deviceIds); },
    close(): void { gate.closing = true; },
    remembered: (): number => new Set([gate.open, gate.answered, gate.asking, gate.went].flatMap((map) => [...map.keys()])).size,
  };
}
