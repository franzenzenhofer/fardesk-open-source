import { isDeepStrictEqual } from "node:util";
import type { HeldOutcome } from "../contract/heldOutcome.js";
import type { Activity, PermissionDecision, PermissionState, PlanChoice } from "../contract/schema.js";
import type { FinishedToolCall } from "../feed/toolCall.js";
import type { Bus } from "../core/bus.js";
import { FardeskError } from "../core/errors.js";
import type { QuestionPart } from "./describe.js";
import { describeRequest } from "./describe.js";
import { checkPlanDecision, isPlanChoice, planChoicesFor } from "./plan.js";
import type { PlanAnswer } from "./plan.js";
import { canType, terminalShapeOf } from "./terminalKeys.js";
import type { TerminalReach, TerminalShape } from "./terminalKeys.js";
import type { RequestStore, StoredRequest } from "./requestStore.js";

export const HISTORY_LIMIT = 50;
const PENDING = "pending";
const TERMINAL = "terminal";
/** What a question activity says it was answered with when the user chose to talk first. */
export const CHAT_ANSWER = "Chat about this";
const ANSWER_JOINER = " | ";

/** Beyond the single `option`: `answers` (one per question) and `notes` (one per question, null = none). */
export type AnswerDetails = { answers?: string[] | undefined; notes?: (string | null)[] | undefined };

export type BrokerAnswer =
  | { state: "allowed"; always: boolean }
  | { state: "denied" }
  | ({ state: "planned" } & PlanAnswer)
  | { state: "answered"; option: string; answers?: string[]; notes?: (string | null)[] }
  | { state: "chat"; message?: string }
  | { state: "expired"; timedOut?: true };

/** fallback: what shows the request when the phone does not answer in time. "terminal" (default): Claude Code opens its own dialog at the computer. "none": nothing does (a session this daemon owns), so the request just ends. */
export type AskInput = {
  sessionId: string;
  toolName: string;
  toolInput: unknown;
  cwd: string;
  fallback?: "terminal" | "none";
  /** The most the asker can wait (a hook's own limit): the request hands off at the shorter of this and the broker's timeout. */
  maxWaitMs?: number;
  /** An agent whose tools are not Claude's says itself what a permission card shows (PLAN-AGENT-ADAPTERS): the whole command, the files and their diff. */
  view?: { title: string; summary: string };
  /** False: this session was not started with bypass allowed, so a plan never offers it. Absent: `owned.allowBypass` alone decides. */
  mayBypass?: boolean;
  /** The tool call Claude Code asked with, when it says (a chat the daemon runs): the request row names it (ticket 249). */
  toolUseId?: string;
};
export type AskHandle = { requestId: string; kind: PendingKind; activity: BrokerActivity; answer: Promise<BrokerAnswer> };
export type PendingKind = "permission" | "question" | "dialog";
/**
 * A Claude Code dialog (`request_user_dialog`): kind and payload as Claude Code sent them, `choices` the valid answers.
 * `messages`: only on a question the daemon asks itself, the app's messages it holds back (#239).
 */
export type DialogInput = { sessionId: string; dialogKind: string; payload: Record<string, unknown>; choices: string[]; messages?: HeldOutcome[] };

/** A request that timed out: its dialog now waits at the computer, and may still be answered by typing into it. */
export type HandedOff = { activity: BrokerActivity; shape: TerminalShape | null; typable: boolean };

export type BrokerOptions = {
  timeoutMs: number;
  bus: Bus;
  now: () => Date;
  newId: () => string;
  /** `owned.allowBypass`: a plan request offers "approve and switch to bypass permissions" only where this is on. */
  allowBypass: boolean;
  /** Where the open requests are kept across a restart (#240); none: they live only as long as the daemon. */
  store?: RequestStore;
};

export type Broker = {
  ask(input: AskInput): AskHandle;
  /** Holds a Claude Code dialog until the phone answers it or the session withdraws it. It never times out: Claude Code owns the deadline. */
  askDialog(input: DialogInput): AskHandle;
  answerDialog(sessionId: string, requestId: string, answer: string): void;
  /** Replaces the held messages of a dialog, in any state, and sends the row again; no-op for a request it no longer keeps. */
  setDialogMessages(sessionId: string, requestId: string, messages: HeldOutcome[]): void;
  /** `message` is what Claude should change in a plan: required for `revise`. The plan decisions only fit a plan request. */
  decide(sessionId: string, requestId: string, decision: PermissionDecision, message?: string): void;
  /** `option` answers the first question and may be the user's own text. `details.answers`: one per question, in order; `details.notes`: one per question (null = none). */
  answer(sessionId: string, requestId: string, option: string, details?: AnswerDetails): void;
  /** The user does not answer but wants to talk first: Claude is told so and the question ends as answered. A question that waits at the terminal answers 409. */
  chat(sessionId: string, requestId: string, message?: string): void;
  /**
   * The handed-off question was escaped in the terminal dialog (Escape sent there) so the user can talk first: it ends
   * as answered with "Chat about this". No-op when it is no longer open at the computer (#143).
   */
  chatAtTerminal(sessionId: string, requestId: string, message?: string): void;
  cancelSession(sessionId: string): void;
  /** The request is moot (the hook connection closed because the dialog was answered in the terminal): no-op when already resolved. */
  cancelRequest(sessionId: string, requestId: string): void;
  /** The transcript holds this tool call's result: its open permission or question request cannot be answered any more. */
  toolFinished(sessionId: string, call: FinishedToolCall): void;
  /**
   * The registry still says the session waits, a while after a plan was answered here, and the transcript holds no
   * result for it (#204): Claude Code did not take the answer and its dialog still waits at the computer. The plan comes
   * back as waiting there, with its text and choices. Returns what came back.
   */
  reopenUnconfirmed(sessionId: string): BrokerActivity[];
  activities(sessionId: string): Activity[];
  pendingKind(sessionId: string): PendingKind | null;
  /** True while a request of this session was handed off to the terminal and is still open there. */
  waitsAtTerminal(sessionId: string): boolean;
  /** The request when it was handed off to the terminal and is still open there, else null. */
  handedOff(sessionId: string, requestId: string): HandedOff | null;
  /**
   * Records whether the terminal of a handed-off request can be typed into (`typable` of its activity). `planOffered`:
   * for a plan, the choices its dialog at the computer shows (read on the screen); they become its `planChoices` (#204).
   */
  markReach(sessionId: string, requestId: string, reach: TerminalReach, planOffered?: PlanChoice[]): void;
  /**
   * Once after a start, when the sessions are known (#240): the requests kept from before the restart whose session
   * still waits come back as waiting at the computer, with everything their card showed; the others are dropped. From
   * then on every change of the open requests is kept.
   */
  restore(stillWaits: (sessionId: string) => boolean): void;
  /** The daemon stops: from now on nothing changes what is kept, so hook connections closing now do not drop a request. */
  stopKeeping(): void;
  /** Ends every open request. What is kept for a restart stays as it was. */
  close(): void;
  /** How many chats the broker holds requests of: a daemon that runs for weeks must not keep one per chat it ever asked about (#305). */
  heldSessions(): number;
};

export type BrokerActivity = Extract<Activity, { kind: PendingKind }>;

type Entry = {
  sessionId: string;
  requestId: string;
  activity: BrokerActivity;
  shape: TerminalShape | null;
  /** The tool the hook asked about (a question is the AskUserQuestion tool): a finished call of it ends the request. */
  toolName: string;
  /** What the hook asked about: a finished tool call only ends the request for exactly this input. */
  toolInput: unknown;
  settle: (answer: BrokerAnswer) => void;
  /** Null for a dialog: Claude Code decides how long it stays open. */
  timer: NodeJS.Timeout | null;
  /** A time-out hands the request to a dialog at the computer (false: no such dialog exists, the request ends). */
  handsOff: boolean;
  /** A plan answered from the phone whose dialog at the computer has not been seen to close yet (#204). */
  confirming: boolean;
};

type Ledger = {
  /** From now on (true) every change of the open requests is written to the store, or no longer (false). */
  keep: (on: boolean) => void;
  entriesOf(sessionId: string): Entry[];
  add(entry: Entry): void;
  finish(entry: Entry, answer: BrokerAnswer): void;
  findPending(sessionId: string, requestId: string): Entry;
  expire(entries: Entry[]): void;
  /** Sends the entry's current activity to the clients again. */
  republish(entry: Entry): void;
  /** Lets go of settled entries nothing reads any more; a chat left with none is forgotten (#305). An open one stays. */
  drop(sessionId: string, done: Entry[]): void;
  all(): Entry[][];
  /** Writes what is kept again: a change that sends nothing to the clients. */
  changed: () => void;
};

const DECISION_ANSWERS: Record<"allow" | "allow_always" | "deny", BrokerAnswer> = {
  allow: { state: "allowed", always: false },
  allow_always: { state: "allowed", always: true },
  deny: { state: "denied" },
};

const EXPIRED: BrokerAnswer = { state: "expired" };
const TIMED_OUT: BrokerAnswer = { state: "expired", timedOut: true };

/** The transcript timestamp of a tool call is its tool_use line, written a moment before the hook fires. */
const TOOL_START_SLACK_MS = 5_000;

function permissionState(answer: BrokerAnswer): PermissionState {
  if (answer.state === "allowed") return "allowed";
  if (answer.state === "planned") return answer.choice === "revise" ? "denied" : "allowed";
  return answer.state === "denied" ? "denied" : "expired";
}

function resolvedActivity({ activity, handsOff }: Pick<Entry, "activity" | "handsOff">, answer: BrokerAnswer): BrokerActivity {
  // No answer in time: Claude Code shows its own dialog at the computer, so the request stays visible as "terminal".
  if (handsOff && activity.kind !== "dialog" && answer.state === "expired" && answer.timedOut === true) return { ...activity, state: TERMINAL };
  if (activity.kind === "permission") return { ...activity, state: permissionState(answer) };
  const answered = answer.state === "answered" || answer.state === "chat";
  if (!answered) return { ...activity, state: "expired" };
  return activity.kind === "question" ? { ...activity, state: "answered", answer: answerText(answer) } : { ...activity, state: "answered" };
}

function answerText(answer: Extract<BrokerAnswer, { state: "answered" | "chat" }>): string {
  return answer.state === "chat" ? CHAT_ANSWER : (answer.answers ?? [answer.option]).join(ANSWER_JOINER);
}

/** Broker rows are told apart from transcript rows of the same tool call by this id prefix. */
export const BROKER_ID_PREFIX = "req-";

function buildActivity(input: AskInput, requestId: string, ts: string, allowBypass: boolean): BrokerActivity {
  const description = describeRequest(input.toolName, input.toolInput);
  const link = input.toolUseId === undefined || input.toolUseId === "" ? {} : { toolUseId: input.toolUseId };
  const base = { id: `${BROKER_ID_PREFIX}${requestId}`, ts, requestId, state: PENDING, ...link } as const;
  if (description.kind === "question") {
    return { ...base, kind: "question", text: description.text, options: description.options, questions: description.questions };
  }
  const { destructive, plan } = description;
  const { title, summary } = input.view ?? description;
  const permission = { ...base, kind: "permission", tool: input.toolName, title, summary, cwd: input.cwd, destructive } as const;
  return plan === undefined ? permission : { ...permission, plan, planChoices: planChoicesFor(allowBypass && input.mayBypass !== false) };
}

/** Turns a decision into the answer the waiting hook or session gets; a plan decision must fit the request. */
function answerFor(entry: Entry, decision: PermissionDecision, message: string | undefined): BrokerAnswer {
  if (!isPlanChoice(decision)) return DECISION_ANSWERS[decision];
  const { planChoices } = requireKind(entry, "permission");
  return { state: "planned", ...checkPlanDecision(planChoices, decision, message) };
}

const isPending = (entry: Entry): boolean => entry.activity.state === PENDING;
const isHandedOff = (entry: Entry): boolean => entry.activity.state === TERMINAL;
/** Still unresolved: waiting for the phone, or for the computer after the hand-off. */
const isOpen = (entry: Entry): boolean => isPending(entry) || isHandedOff(entry);
/** The one rule for what is never dropped as history: open, or a plan answered but not confirmed (#204, #524). */
const stillMatters = (entry: Entry): boolean => isOpen(entry) || entry.confirming;

function findPendingEntry(entries: Entry[], sessionId: string, requestId: string): Entry {
  const entry = entries.find((e) => e.requestId === requestId && isPending(e));
  if (entry === undefined) throw new FardeskError("not_found", `no pending request ${requestId} in session ${sessionId}`);
  return entry;
}

function trimHistory(entries: Entry[]): void {
  while (entries.length > HISTORY_LIMIT) {
    const oldestResolved = entries.findIndex((entry) => !stillMatters(entry));
    if (oldestResolved === -1) return;
    entries.splice(oldestResolved, 1);
  }
}

/** Kept across a restart: what still matters of a permission or question whose dialog waits at the computer once the phone is not asked. */
const isKept = (entry: Entry): boolean => stillMatters(entry) && entry.handsOff && entry.activity.kind !== "dialog";

const storedOf = (entry: Entry): StoredRequest =>
  ({ sessionId: entry.sessionId, toolName: entry.toolName, toolInput: entry.toolInput, activity: entry.activity as StoredRequest["activity"] });

/** Writes the open requests to the store after each change while `keep` is on. */
function createKeeper(store: RequestStore | undefined, sessions: Map<string, Entry[]>): Pick<Ledger, "keep" | "changed"> {
  let on = false;
  const save = (): void => {
    if (!on) return;
    const kept = [...sessions.values()].flat().filter(isKept);
    store?.save({ requests: kept.filter(isOpen).map(storedOf), confirming: kept.filter((entry) => entry.confirming).map(storedOf) });
  };
  return {
    keep(value): void {
      on = value;
      save();
    },
    changed: save,
  };
}

function dropDone(sessions: Map<string, Entry[]>, sessionId: string, done: Entry[]): void {
  const left = (sessions.get(sessionId) ?? []).filter((entry) => !done.includes(entry) || stillMatters(entry));
  if (left.length === 0) sessions.delete(sessionId);
  else sessions.set(sessionId, left);
}

function createLedger(bus: Bus, store: RequestStore | undefined): Ledger {
  const sessions = new Map<string, Entry[]>();
  const keeper = createKeeper(store, sessions);
  const entriesOf = (sessionId: string): Entry[] => sessions.get(sessionId) ?? [];
  const publish = (entry: Entry): void => {
    bus.publish({ type: "activity", sessionId: entry.sessionId, activity: entry.activity });
    keeper.changed();
  };
  const finish = (entry: Entry, answer: BrokerAnswer): void => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.activity = resolvedActivity(entry, answer);
    publish(entry);
    trimHistory(entriesOf(entry.sessionId));
    entry.settle(answer);
  };
  return {
    keep: keeper.keep, changed: keeper.changed,
    entriesOf,
    add(entry): void {
      sessions.set(entry.sessionId, [...entriesOf(entry.sessionId), entry]);
      publish(entry);
    },
    finish,
    findPending: (sessionId, requestId): Entry => findPendingEntry(entriesOf(sessionId), sessionId, requestId),
    expire: (entries): void => { for (const entry of entries.filter(isOpen)) finish(entry, EXPIRED); },
    republish: publish,
    drop: (sessionId, done): void => { dropDone(sessions, sessionId, done); },
    all: (): Entry[][] => [...sessions.values()],
  };
}

function requireKind<K extends PendingKind>(entry: Entry, kind: K): Extract<BrokerActivity, { kind: K }> {
  const { activity } = entry;
  if (activity.kind !== kind) {
    throw new FardeskError("invalid_request", `request ${entry.requestId} is a ${activity.kind}, not a ${kind}`);
  }
  return activity as Extract<BrokerActivity, { kind: K }>;
}

function checkOption(labels: string[], option: string): void {
  if (labels.length > 0 && !labels.includes(option)) {
    throw new FardeskError("invalid_request", `option "${option}" is not one of: ${labels.join(", ")}`);
  }
}

/** The user may answer in their own words, so an answer is any text with something in it; only the count is fixed. */
function checkAnswers(questionCount: number, answers: string[]): void {
  if (answers.length !== questionCount) {
    throw new FardeskError("invalid_request", `the request has ${questionCount} questions, got ${answers.length} answers`);
  }
  if (answers.some((answer) => answer.trim() === "")) throw new FardeskError("invalid_request", "an answer must not be empty");
}

function checkNotes(questionCount: number, notes: (string | null)[]): void {
  if (notes.length !== questionCount) {
    throw new FardeskError("invalid_request", `the request has ${questionCount} questions, got ${notes.length} notes`);
  }
}

/** Validates an answer from the phone against the question request it answers. */
function checkQuestionAnswer(questions: QuestionPart[], option: string, details: AnswerDetails): void {
  const questionCount = Math.max(questions.length, 1);
  // Without `answers` the single `option` answers the first question and the others stay open (an app before 4.5.0).
  if (details.answers === undefined) checkAnswers(1, [option]);
  else checkAnswers(questionCount, details.answers);
  if (details.notes !== undefined) checkNotes(questionCount, details.notes);
}

function buildDialogActivity(input: DialogInput, requestId: string, ts: string): BrokerActivity {
  const { dialogKind, payload, choices, messages } = input;
  const activity = { id: `${BROKER_ID_PREFIX}${requestId}`, ts, requestId, state: PENDING, kind: "dialog", dialogKind, payload, choices } as const;
  return messages === undefined ? activity : { ...activity, messages };
}

/** `waitMs`: how long until the request times out; null for a request that never does (a dialog). */
type Opening = Pick<Entry, "sessionId" | "toolName" | "toolInput" | "shape" | "handsOff"> & { build(requestId: string): BrokerActivity; waitMs: number | null };

function startRequest(ledger: Ledger, options: BrokerOptions, opening: Opening): AskHandle {
  const requestId = options.newId();
  const activity = opening.build(requestId);
  let settle!: (answer: BrokerAnswer) => void;
  const answer = new Promise<BrokerAnswer>((resolve) => {
    settle = resolve;
  });
  const { sessionId, toolName, toolInput, shape, handsOff } = opening;
  const entry: Entry = { sessionId, requestId, activity, shape, toolName, toolInput, settle, timer: null, handsOff, confirming: false };
  if (opening.waitMs !== null) {
    entry.timer = setTimeout(() => {
      ledger.finish(entry, TIMED_OUT);
    }, opening.waitMs);
    entry.timer.unref();
  }
  ledger.add(entry);
  return { requestId, kind: activity.kind, activity, answer };
}

function askOpening(options: BrokerOptions, input: AskInput): Opening {
  const { sessionId, toolName, toolInput } = input;
  const build = (requestId: string): BrokerActivity => buildActivity(input, requestId, options.now().toISOString(), options.allowBypass);
  const waitMs = Math.min(options.timeoutMs, input.maxWaitMs ?? options.timeoutMs);
  return { sessionId, toolName, toolInput, shape: terminalShapeOf(toolName, toolInput), build, waitMs, handsOff: input.fallback !== "none" };
}

/**
 * A request that arrives again (the same tool, the same input) while its earlier copy waits at the computer: the earlier
 * copy is not on the screen any more (Claude Code drew the dialog anew), so it ends as expired and the phone answers only
 * the newest (#444). A request still waiting for the phone is left alone: its hook is held and answers it.
 */
function supersedeHandedOff(ledger: Ledger, input: AskInput): void {
  const same = (entry: Entry): boolean => isHandedOff(entry) && entry.toolName === input.toolName && isDeepStrictEqual(entry.toolInput, input.toolInput);
  for (const entry of ledger.entriesOf(input.sessionId).filter(same)) ledger.finish(entry, EXPIRED);
}

function dialogOpening(options: BrokerOptions, input: DialogInput): Opening {
  const build = (requestId: string): BrokerActivity => buildDialogActivity(input, requestId, options.now().toISOString());
  return { sessionId: input.sessionId, toolName: "", toolInput: null, shape: null, build, waitMs: null, handsOff: false };
}

function expireWhere(ledger: Ledger, sessionId: string, matches: (entry: Entry) => boolean, open: (entry: Entry) => boolean): void {
  for (const entry of ledger.entriesOf(sessionId).filter((e) => open(e) && matches(e))) ledger.finish(entry, EXPIRED);
}

function handedOffEntry(ledger: Ledger, sessionId: string, requestId: string): Entry | null {
  return ledger.entriesOf(sessionId).find((entry) => entry.requestId === requestId && isHandedOff(entry)) ?? null;
}

function handedOffView(entry: Entry | null): HandedOff | null {
  return entry === null ? null : { activity: entry.activity, shape: entry.shape, typable: entry.activity.kind !== "dialog" && entry.activity.typable === true };
}

type Reach = { sessionId: string; requestId: string; reach: TerminalReach; planOffered: PlanChoice[] | undefined };

function markReach(ledger: Ledger, { sessionId, requestId, reach, planOffered }: Reach): void {
  const entry = handedOffEntry(ledger, sessionId, requestId);
  if (entry === null || entry.activity.kind === "dialog") return;
  const typable = canType(entry.shape, reach, planOffered);
  const choices = entry.shape?.kind === "plan" && typable ? { planChoices: planOffered } : {};
  const next = { ...entry.activity, typable, ...choices };
  if (isDeepStrictEqual(next, entry.activity)) return;
  entry.activity = next;
  ledger.republish(entry);
}

/** A request (permission or question) is for this tool call when it names the tool, carries the same input and was asked right then. */
function isCallOf(entry: Entry, call: FinishedToolCall): boolean {
  if (entry.toolName !== call.tool) return false;
  return Math.abs(Date.parse(entry.activity.ts) - Date.parse(call.startedAt)) <= TOOL_START_SLACK_MS && isDeepStrictEqual(entry.toolInput, call.input);
}

const toolUseIdOf = ({ activity }: Entry): string | undefined => (activity.kind === "dialog" ? undefined : activity.toolUseId);

/**
 * The requests a finished tool call is for (#303): the one that names this call; among those that name no call, the
 * one asked for it only when exactly one fits. Two equal calls a few seconds apart fit the same tool, input and time:
 * then none is ended or named, and each ends another way (its own result by id, the session leaving its wait).
 */
function requestsOfCall(entries: Entry[], call: FinishedToolCall): Entry[] {
  const named = entries.filter((entry) => toolUseIdOf(entry) === call.id);
  if (named.length > 0) return named;
  const fitting = entries.filter((entry) => toolUseIdOf(entry) === undefined && isCallOf(entry, call));
  return fitting.length === 1 ? fitting : [];
}

/**
 * The request row learns the tool call it was asked for (ticket 249), unless it knows one already: the app keeps one row
 * per request, the transcript row of that call. True when the row changed.
 */
function nameToolCall(entry: Entry, toolUseId: string): boolean {
  const { activity } = entry;
  if (activity.kind === "dialog" || activity.toolUseId !== undefined) return false;
  entry.activity = { ...activity, toolUseId };
  return true;
}

/** A plan answered here is confirmed (its dialog closed) by its tool result or by the session leaving its wait. */
function confirm(ledger: Ledger, sessionId: string, matches: (entry: Entry) => boolean): void {
  const confirmed = ledger.entriesOf(sessionId).filter((entry) => entry.confirming && matches(entry));
  if (confirmed.length === 0) return;
  for (const entry of confirmed) entry.confirming = false;
  ledger.changed();
}

function reopenUnconfirmed(ledger: Ledger, sessionId: string): BrokerActivity[] {
  const reopened = ledger.entriesOf(sessionId).filter((entry) => entry.confirming);
  for (const entry of reopened) {
    entry.confirming = false;
    entry.activity = atComputer(entry.activity as StoredRequest["activity"]);
    ledger.republish(entry);
  }
  return reopened.map((entry) => entry.activity);
}

function endMethods(ledger: Ledger): Pick<Broker, "cancelSession" | "cancelRequest" | "toolFinished" | "reopenUnconfirmed"> {
  return {
    cancelSession: (sessionId): void => {
      confirm(ledger, sessionId, () => true);
      ledger.expire(ledger.entriesOf(sessionId));
    },
    // The hook connection also closes after a time-out hand-off, so only a pending request is moot here.
    cancelRequest: (sessionId, requestId): void => { expireWhere(ledger, sessionId, (entry) => entry.requestId === requestId, isPending); },
    toolFinished: (sessionId, call): void => {
      const matched = requestsOfCall(ledger.entriesOf(sessionId), call);
      confirm(ledger, sessionId, (entry) => matched.includes(entry));
      for (const entry of matched) {
        const named = nameToolCall(entry, call.id);
        // An open request ends (its row says so, with the call named, in one event); a settled one is sent again named.
        if (isOpen(entry)) ledger.finish(entry, EXPIRED);
        else if (named) ledger.republish(entry);
      }
      // Its transcript row is the record of the call from now on: the activity page shows no settled permission or
      // question, so nothing reads these entries any more (#305).
      ledger.drop(sessionId, matched);
    },
    reopenUnconfirmed: (sessionId): BrokerActivity[] => reopenUnconfirmed(ledger, sessionId),
  };
}

function setDialogMessages(ledger: Ledger, sessionId: string, requestId: string, messages: HeldOutcome[]): void {
  const entry = ledger.entriesOf(sessionId).find((e) => e.requestId === requestId);
  if (entry?.activity.kind !== "dialog" || isDeepStrictEqual(entry.activity.messages, messages)) return;
  entry.activity = { ...entry.activity, messages };
  ledger.republish(entry);
}

function dialogMethods(ledger: Ledger, options: BrokerOptions): Pick<Broker, "askDialog" | "answerDialog" | "setDialogMessages"> {
  return {
    askDialog: (input): AskHandle => startRequest(ledger, options, dialogOpening(options, input)),
    answerDialog: (sessionId, requestId, answer): void => {
      const entry = ledger.findPending(sessionId, requestId);
      checkOption(requireKind(entry, "dialog").choices, answer);
      ledger.finish(entry, { state: "answered", option: answer });
    },
    setDialogMessages: (sessionId, requestId, messages): void => { setDialogMessages(ledger, sessionId, requestId, messages); },
  };
}

function chatOn(ledger: Ledger, sessionId: string, requestId: string, message: string | undefined): void {
  if (handedOffEntry(ledger, sessionId, requestId) !== null) {
    throw new FardeskError("conflict", `the question of session ${sessionId} waits at the computer: chatting about it cannot be typed into the terminal dialog, answer it there`);
  }
  const entry = ledger.findPending(sessionId, requestId);
  requireKind(entry, "question");
  ledger.finish(entry, { state: "chat", ...(message === undefined ? {} : { message }) });
}

function answerMethods(ledger: Ledger): Pick<Broker, "decide" | "answer" | "chat" | "chatAtTerminal"> {
  return {
    decide: (sessionId, requestId, decision, message): void => {
      const entry = ledger.findPending(sessionId, requestId);
      const answer = answerFor(entry, decision, message);
      // A plan's dialog shows at the computer while the phone is asked: it is confirmed closed later (#204).
      entry.confirming = entry.handsOff && requireKind(entry, "permission").plan !== undefined;
      ledger.finish(entry, answer);
    },
    answer: (sessionId, requestId, option, details = {}): void => {
      const entry = ledger.findPending(sessionId, requestId);
      checkQuestionAnswer(requireKind(entry, "question").questions ?? [], option, details);
      const { answers, notes } = details;
      ledger.finish(entry, { state: "answered", option, ...(answers === undefined ? {} : { answers }), ...(notes === undefined ? {} : { notes }) });
    },
    chat: (sessionId, requestId, message): void => {
      chatOn(ledger, sessionId, requestId, message);
    },
    chatAtTerminal: (sessionId, requestId, message): void => {
      const entry = handedOffEntry(ledger, sessionId, requestId);
      if (entry === null) return;
      requireKind(entry, "question");
      ledger.finish(entry, { state: "chat", ...(message === undefined ? {} : { message }) });
    },
  };
}

/** A kept request as it comes back: waiting at the computer, its terminal not looked at yet (`typable` follows). */
function atComputer(activity: StoredRequest["activity"]): BrokerActivity {
  const shown: StoredRequest["activity"] = { ...activity, state: TERMINAL };
  delete shown.typable;
  return shown;
}

const noAnswerExpected = (): void => undefined;

/**
 * A plan answered but not confirmed comes back like any kept request, waiting at the computer (#525): no key is typed
 * for it, and its buttons come only after its dialog was read on the screen. Not while its chat waits with another
 * request: then the dialog on the screen is that one, and the plan's is gone.
 */
function keptFrom(store: RequestStore | undefined): StoredRequest[] {
  const { requests, confirming } = store?.load() ?? { requests: [], confirming: [] };
  const waiting = new Set(requests.map((request) => request.sessionId));
  return [...requests, ...confirming.filter((plan) => !waiting.has(plan.sessionId))];
}

function restoreKept(ledger: Ledger, store: RequestStore | undefined, stillWaits: (sessionId: string) => boolean): void {
  for (const { sessionId, toolName, toolInput, activity } of keptFrom(store)) {
    const known = ledger.entriesOf(sessionId).some((entry) => entry.requestId === activity.requestId);
    if (known || !stillWaits(sessionId)) continue;
    // No hook waits for it any more: an answer from the phone is typed into the dialog at the computer.
    const shape = terminalShapeOf(toolName, toolInput);
    ledger.add({ sessionId, requestId: activity.requestId, activity: atComputer(activity), shape, toolName, toolInput, settle: noAnswerExpected, timer: null, handsOff: true, confirming: false });
  }
  ledger.keep(true);
}

export function createBroker(options: BrokerOptions): Broker {
  const ledger = createLedger(options.bus, options.store);
  return {
    ask: (input): AskHandle => {
      supersedeHandedOff(ledger, input);
      return startRequest(ledger, options, askOpening(options, input));
    },
    ...dialogMethods(ledger, options),
    ...answerMethods(ledger),
    ...endMethods(ledger),
    activities: (sessionId): Activity[] => ledger.entriesOf(sessionId).map((entry) => entry.activity),
    pendingKind: (sessionId): PendingKind | null => ledger.entriesOf(sessionId).find(isPending)?.activity.kind ?? null,
    waitsAtTerminal: (sessionId): boolean => ledger.entriesOf(sessionId).some(isHandedOff),
    handedOff: (sessionId, requestId): HandedOff | null => handedOffView(handedOffEntry(ledger, sessionId, requestId)),
    markReach: (sessionId, requestId, reach, planOffered): void => {
      markReach(ledger, { sessionId, requestId, reach, planOffered: planOffered?.filter((choice) => choice !== "approve_bypass" || options.allowBypass) });
    },
    restore: (stillWaits): void => { restoreKept(ledger, options.store, stillWaits); },
    stopKeeping: (): void => { ledger.keep(false); },
    close(): void {
      ledger.keep(false);
      for (const entries of ledger.all()) ledger.expire(entries);
    },
    heldSessions: (): number => ledger.all().length,
  };
}
