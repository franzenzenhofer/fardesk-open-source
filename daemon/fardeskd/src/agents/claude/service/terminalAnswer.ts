// Answers a request that was handed off to the terminal by typing the matching keys into the dialog there.
// Uses the same terminal lookup and typing routes as replies (tmux send-keys, Ghostty AppleScript); the answer counts
// as delivered when the session leaves its "waiting at the computer" state. See "Answering a handed-off request" in DAEMON.md.
import type { AgentAnswers } from "../../types.js";
import type { PermissionDecision, PlanChoice } from "../../../contract/schema.js";
import type { Bus } from "../../../core/bus.js";
import { FardeskError } from "../../../core/errors.js";
import type { Logger } from "../../../core/log.js";
import type { AnswerDetails, Broker, HandedOff } from "../../../permissions/broker.js";
import { permissionDialogShown } from "../../../permissions/dialogScreen.js";
import { emptyPromptShown, questionDialogShown, questionMarkOf } from "../../../permissions/questionScreen.js";
import type { QuestionMark } from "../../../permissions/questionScreen.js";
import { linesAboveScreen, linesToRead, screenWithReach, tallCommandShown } from "../../../permissions/screenReach.js";
import { createScreenDialogs } from "./screenDialogs.js";
import type { ScreenAccess, ScreenDialogs } from "./screenDialogs.js";
import { permissionKey, questionKey } from "../../../permissions/terminalKeys.js";
import type { TerminalKey, TerminalReach } from "../../../permissions/terminalKeys.js";
import { sleep } from "../foreign/sleep.js";
import { pollUntil } from "../foreign/timing.js";
import { capturePane, sendEnter, sendEscape, sendLiteral } from "../foreign/tmux.js";
import type { TmuxOptions } from "../foreign/tmux.js";
import { terminalDeps } from "./actions.js";
import { openRequests } from "./atComputer.js";
import { FIX_IT } from "./fixIt.js";
import { lookAgain } from "./lookAgain.js";
import { answerPlanAtTerminal, planAnswerOf, planChoicesOnScreen } from "./planAtTerminal.js";
import type { KeyPad } from "./planAtTerminal.js";
import type { ActionDeps } from "./actions.js";
import { locate, typeIntoPlacement } from "./terminal.js";
import type { Placement } from "./terminal.js";

/** How long a number key may take to close the dialog before Enter is pressed as well. */
export const KEY_SETTLE_MS = 700;
/** How long the empty prompt may take to come back after an escaped question closed, before the message is not typed. */
export const PROMPT_BACK_MS = 3000;

export type TerminalAnswers = AgentAnswers & ScreenDialogs & {
  reach(sessionId: string): Promise<TerminalReach>;
  /** The choices the plan dialog of a handed-off plan shows on its terminal now; empty when it is not on the screen (#204). */
  planOffer(sessionId: string, requestId: string): Promise<PlanChoice[]>;
};

/** Ghostty's names of the keys a dialog takes: "digit1" ... "digit9", and Enter. */
const GHOSTTY_DIGIT = "digit";
const GHOSTTY_ENTER = "enter";

type PanePlacement = Extract<Placement, { kind: "pane" }>;

async function placementOf(deps: ActionDeps, sessionId: string): Promise<Placement> {
  const pid = deps.store.find(sessionId)?.process?.pid ?? null;
  return pid === null ? { kind: "none" } : locate(terminalDeps(deps), pid);
}

function reachOf(placement: Placement): TerminalReach {
  if (placement.kind === "pane" || placement.kind === "ghostty") return placement.kind;
  return "none";
}

async function dialogClosed(deps: ActionDeps, sessionId: string, withinMs: number): Promise<boolean> {
  const closed = await pollUntil(() => {
    deps.store.refresh();
    return deps.store.find(sessionId)?.summary.waitingFor !== "terminal" ? true : null;
  }, { timeoutMs: withinMs, pollMs: deps.config.delivery.pollMs });
  return closed !== null;
}

const paneTarget = (deps: ActionDeps, pane: PanePlacement): TmuxOptions => ({ tmuxBinary: deps.config.tmuxBinary, pane: pane.pane, socket: pane.socket, run: deps.run });

/**
 * Where a key goes. `stillOpen`: asked after a number key, whether the dialog it was meant for is still open (it then
 * wanted Enter as well). It reads the screen again: Enter is never pressed blind (#240, L-2).
 */
type KeyTarget = { sessionId: string; placement: Placement; stillOpen: () => Promise<boolean> };

/** The keys of one terminal, for a permission, a question and a plan alike: a KeyPad without the screen, plus Escape. */
type TerminalKeys = Omit<KeyPad, "read"> & { escape(): Promise<void> };

function paneKeys(deps: ActionDeps, pane: PanePlacement): TerminalKeys {
  const target = paneTarget(deps, pane);
  const text = async (words: string): Promise<void> => sendLiteral({ ...target, text: words });
  const enter = async (): Promise<void> => sendEnter(target);
  return { digit: text, enter, text, textAndEnter: async (words): Promise<void> => { await text(words); await enter(); }, escape: async (): Promise<void> => sendEscape(target) };
}

function ghosttyKeys(deps: ActionDeps, terminalId: string): TerminalKeys {
  const press = async (key: string): Promise<void> => deps.ghostty.press(terminalId, key);
  return {
    digit: async (digit): Promise<void> => press(`${GHOSTTY_DIGIT}${digit}`),
    enter: async (): Promise<void> => press(GHOSTTY_ENTER),
    text: null,
    textAndEnter: async (words): Promise<void> => deps.ghostty.type(terminalId, words),
    escape: async (): Promise<void> => deps.ghostty.escape(terminalId),
  };
}

function keysOf(deps: ActionDeps, sessionId: string, placement: Placement): TerminalKeys {
  if (placement.kind === "pane") return paneKeys(deps, placement);
  if (placement.kind === "ghostty") return ghosttyKeys(deps, placement.terminalId);
  throw new FardeskError("conflict", `the terminal of session ${sessionId} cannot be typed into: ${FIX_IT}`);
}

/** Escape alone; words or a number key, then Enter only while the dialog is still open (Ghostty types words with Enter). */
async function pressAt(deps: ActionDeps, { sessionId, placement, stillOpen }: KeyTarget, key: TerminalKey): Promise<void> {
  const keys = keysOf(deps, sessionId, placement);
  if (key.kind === "escape") {
    await keys.escape();
    return;
  }
  if (key.kind === "select") await keys.digit(key.digit);
  else if (keys.text === null) {
    await keys.textAndEnter(key.text);
    return;
  } else await keys.text(key.text);
  if (await stillOpen()) await keys.enter();
}

/**
 * What a terminal shows. `topUnread`: a dialog on it is taller than the terminal and the lines above the screen that it
 * reaches into could not be read (#254).
 */
type ScreenRead = { text: string; topUnread: boolean };

/**
 * A pane's screen; when the dialog on it is taller than the pane, with exactly the lines of the history it reaches into,
 * taken only when the history ends with the same screen (screenReach.ts). Claude Code's fullscreen renderer keeps none.
 */
async function paneScreen(target: TmuxOptions): Promise<ScreenRead> {
  const screen = await capturePane(target);
  const linesAbove = linesToRead(screen);
  if (linesAbove === 0) return { text: screen, topUnread: linesAboveScreen(screen) > 0 };
  const reached = screenWithReach(screen, await capturePane({ ...target, linesAbove }));
  return reached === null ? { text: screen, topUnread: true } : { text: reached, topUnread: false };
}

/**
 * Ghostty's screen file holds its scrollback above the screen too (Ghostty 1.4: `write_screen_file` writes from the
 * oldest line of the history down), none on the alternate screen. Whether the top of a tall dialog is in it cannot be told
 * from the text, so a count of lines above names that reason when the check fails.
 */
async function ghosttyScreen(deps: ActionDeps, terminalId: string): Promise<ScreenRead> {
  const text = await deps.ghostty.screen(terminalId);
  return { text, topUnread: linesAboveScreen(text) > 0 };
}

/** What the terminal shows now; a terminal that cannot be read is never typed into. */
async function screenOf(deps: ActionDeps, sessionId: string, placement: Placement): Promise<ScreenRead> {
  try {
    if (placement.kind === "pane") return await paneScreen(paneTarget(deps, placement));
    if (placement.kind === "ghostty") return await ghosttyScreen(deps, placement.terminalId);
  } catch (error) {
    deps.log.warn("terminal_screen_unreadable", { sessionId, error: error instanceof Error ? error.message : String(error) });
    throw new FardeskError("conflict", `the screen of session ${sessionId} cannot be read, so nothing was typed: ${FIX_IT}`);
  }
  throw new FardeskError("conflict", `the terminal of session ${sessionId} cannot be typed into: ${FIX_IT}`);
}

/** True when a screen shows the dialog of exactly the request being answered. */
type DialogCheck = (screen: string) => boolean;
/** A check with the words for a screen that fails it (a dialog no request describes, #255). */
type ScreenCheck = { isShown: DialogCheck; notShown: string };

/** Why nothing was typed, when the screen did not show the dialog. */
function notShownError(sessionId: string, check: DialogCheck | ScreenCheck, topUnread: boolean): FardeskError {
  if (typeof check !== "function") return new FardeskError("conflict", check.notShown);
  // Deny is Escape, which needs the same proof: in another dialog it declines that one, while Claude works it stops the turn.
  if (topUnread) return new FardeskError("conflict", `the dialog on the screen of session ${sessionId} is taller than the terminal, and its top, with the words of this request, cannot be read there, so nothing was typed (neither Allow nor Deny): ${FIX_IT}`);
  return new FardeskError("conflict", `the dialog of this request is not on the screen of session ${sessionId}, so nothing was typed: ${FIX_IT}`);
}

/**
 * A key into the dialog of a request that waits at the computer (#240 for a permission, L-2 for a question): the screen
 * is read first, and the key is pressed only when it shows the dialog of exactly this request (never into a terminal
 * blind). Allow = "1" alone, Deny = Escape; a question's option = its number alone. Leaves the dialog closed.
 */
async function keyOnScreen(deps: ActionDeps, sessionId: string, check: DialogCheck | ScreenCheck, key: TerminalKey): Promise<void> {
  const isShown = typeof check === "function" ? check : check.isShown;
  const placement = await placementOf(deps, sessionId);
  const shown = async (): Promise<boolean> => isShown((await screenOf(deps, sessionId, placement)).text);
  // The dialog may still be drawing, or a status line may have moved it: look a few times before refusing (#444).
  const first = await lookAgain(async () => screenOf(deps, sessionId, placement), (read) => isShown(read.text));
  if (!isShown(first.text)) throw notShownError(sessionId, check, first.topUnread);
  // Enter follows a number key only when the screen still shows this very dialog a moment later (a failed read presses nothing).
  const stillOpen = async (): Promise<boolean> => {
    await sleep(KEY_SETTLE_MS);
    return shown().catch(() => false);
  };
  await pressAt(deps, { sessionId, placement, stillOpen }, key);
}

async function answerOnScreen(deps: ActionDeps, sessionId: string, isShown: DialogCheck, key: TerminalKey): Promise<void> {
  await keyOnScreen(deps, sessionId, isShown, key);
  await requireClosed(deps, sessionId);
}

/** The question's words as its card showed them; a question too short to be told apart on a screen is never typed (L-2). */
function markOf(handed: HandedOff, sessionId: string): QuestionMark {
  const mark = handed.activity.kind === "question" ? questionMarkOf(handed.activity) : null;
  if (mark === null) throw new FardeskError("conflict", `the question of session ${sessionId} is too short to be told apart on its screen, so nothing was typed: ${FIX_IT}`);
  return mark;
}

/**
 * A key goes into a terminal only while this is the session's one open request. With two open at once (parallel tool
 * calls, or requests brought back after a restart) the terminal shows one dialog, and the words of the other request
 * can stand above it: "1" could allow another command than the one the phone showed (security review of 2026-12-01).
 */
function requireOnlyOpenRequest(broker: Broker, sessionId: string): void {
  const open = openRequests(broker, sessionId);
  if (open.length > 1) throw new FardeskError("conflict", `session ${sessionId} has ${open.length} open requests, so nothing was typed into its terminal: ${FIX_IT}`);
}

/** A request that waits at the computer, and its chat. */
type AtTerminal = { sessionId: string; handed: HandedOff };
type RequestIds = { sessionId: string; requestId: string };

/**
 * One answer at a time per chat (#304): it holds the chat's turn from the checks through the keys to the dialog seen
 * closed. A second answer while the turn is taken types nothing and gets a conflict: its checks would pass on the same
 * screen, and its key would land in the chat once the first one closed the dialog.
 */
async function inTurn(turns: Set<string>, sessionId: string, work: () => Promise<void>): Promise<void> {
  if (turns.has(sessionId)) throw new FardeskError("conflict", `another answer is being typed into the terminal of session ${sessionId} right now, so nothing was typed for this one: look at the chat again`);
  turns.add(sessionId);
  try {
    await work();
  } finally {
    turns.delete(sessionId);
  }
}

/**
 * Answers a request through the broker while the phone is asked; one that waits at the computer is typed into its
 * dialog, inside the chat's turn, with the request looked up again there.
 */
function viaTerminal(broker: Broker, turns: Set<string>): (ids: RequestIds, viaBroker: () => void, typed: (at: AtTerminal) => Promise<void>) => Promise<void> {
  return async ({ sessionId, requestId }, viaBroker, typed): Promise<void> => {
    if (broker.handedOff(sessionId, requestId) === null) {
      viaBroker();
      return;
    }
    await inTurn(turns, sessionId, async () => {
      const handed = broker.handedOff(sessionId, requestId);
      if (handed === null) throw new FardeskError("conflict", `request ${requestId} of session ${sessionId} no longer waits for an answer (it was answered, closed or replaced by a newer ask), so nothing was typed: ${FIX_IT}`);
      await typed({ sessionId, handed });
    });
  };
}

/** The screen and the keys of a terminal, for the plan dialog (#204). */
function keyPadOf(deps: ActionDeps, sessionId: string, placement: Placement): KeyPad {
  const { digit, enter, text, textAndEnter } = keysOf(deps, sessionId, placement);
  return { read: async (): Promise<string> => (await screenOf(deps, sessionId, placement)).text, digit, enter, text, textAndEnter };
}

/** A plan that waits at the computer (#204): its dialog is read on the screen, the answer's option typed, then confirmed closed. */
async function answerPlan(deps: ActionDeps, handed: HandedOff & { shape: { kind: "plan"; mark: string } }, answer: { sessionId: string; decision: PermissionDecision; message: string | undefined }): Promise<void> {
  const { sessionId, decision, message } = answer;
  const choices = handed.activity.kind === "permission" ? handed.activity.planChoices : undefined;
  const planned = planAnswerOf(choices, decision, message);
  const pad = keyPadOf(deps, sessionId, await placementOf(deps, sessionId));
  await answerPlanAtTerminal(pad, handed.shape.mark, planned, KEY_SETTLE_MS);
  await requireClosed(deps, sessionId);
}

async function requireClosed(deps: ActionDeps, sessionId: string): Promise<void> {
  if (await dialogClosed(deps, sessionId, deps.config.delivery.timeoutMs)) return;
  throw new FardeskError("conflict", `the keys were typed but the dialog of session ${sessionId} is still open: ${FIX_IT}`);
}

/**
 * Types what the user wants to say as the next prompt, once the escaped dialog has closed: only when a fresh read shows
 * the dialog gone and Claude Code's empty prompt back (L-2). Whatever else is open there would take the words as its answer.
 */
async function typePrompt(deps: ActionDeps, sessionId: string, text: string): Promise<void> {
  const placement = await placementOf(deps, sessionId);
  // Claude Code draws the prompt again a moment after the dialog closed: a few reads, never a key in between.
  const back = await pollUntil(async () => (emptyPromptShown((await screenOf(deps, sessionId, placement).catch(() => ({ text: "" }))).text) ? true : null), { timeoutMs: PROMPT_BACK_MS, pollMs: deps.config.delivery.pollMs });
  if (back === null) {
    throw new FardeskError("conflict", `the dialog of session ${sessionId} was closed, but its screen does not show the empty prompt, so the message was not typed: send it again from the chat`);
  }
  if (await typeIntoPlacement(terminalDeps(deps), placement, text)) return;
  throw new FardeskError("conflict", `the dialog of session ${sessionId} was closed, but the message cannot be typed: send it again from the chat`);
}

/**
 * "Chat about this" on a question that waits at the computer (#143): Escape closes the terminal dialog without an
 * answer (any shape: several questions, multi-select), the question ends as "Chat about this", and the message, if
 * any, is typed as the next prompt. Escape only while the screen shows this question's dialog and it is the session's
 * one open request (L-2). Marked before the wait: the closed dialog soon ends the request another way.
 */
async function chatOn(deps: ActionDeps, broker: Broker, { sessionId, handed }: AtTerminal, message: string | undefined): Promise<void> {
  const { requestId } = handed.activity;
  if (handed.activity.kind !== "question") throw new FardeskError("invalid_request", `request ${requestId} is a ${handed.activity.kind}, not a question`);
  requireOnlyOpenRequest(broker, sessionId);
  const mark = markOf(handed, sessionId);
  await keyOnScreen(deps, sessionId, (screen) => questionDialogShown(screen, mark), { kind: "escape" });
  broker.chatAtTerminal(sessionId, requestId, message);
  await requireClosed(deps, sessionId);
  if (message !== undefined) await typePrompt(deps, sessionId, message);
}

function requireTypable(handed: HandedOff, sessionId: string, kind: "question" | "permission"): void {
  if (handed.activity.kind !== kind) throw new FardeskError("invalid_request", `request ${handed.activity.requestId} is a ${handed.activity.kind}, not a ${kind}`);
  if (!handed.typable) throw new FardeskError("conflict", `this dialog of session ${sessionId} cannot be answered from the phone: ${FIX_IT}`);
}

/** When a request is handed off, finds out whether its terminal can be typed into and tells the broker (the activity's `typable`). */
export function watchHandOffs(parts: { bus: Pick<Bus, "subscribe">; broker: Broker }, answers: TerminalAnswers, log: Logger): () => void {
  return parts.bus.subscribe((event) => {
    if (event.type !== "activity") return;
    const { activity, sessionId } = event;
    if ((activity.kind !== "question" && activity.kind !== "permission") || activity.state !== "terminal" || activity.typable !== undefined) return;
    const planOffer = async (reach: TerminalReach): Promise<PlanChoice[] | undefined> =>
      (activity.kind === "permission" && activity.plan !== undefined && reach !== "none" ? answers.planOffer(sessionId, activity.requestId) : undefined);
    answers.reach(sessionId).then(async (reach) => ({ reach, offered: await planOffer(reach) })).then(
      ({ reach, offered }) => { parts.broker.markReach(sessionId, activity.requestId, reach, offered); },
      (error: unknown) => { log.warn("hand_off_reach_failed", { sessionId, error: error instanceof Error ? error.message : String(error) }); },
    );
  });
}

/** A permission or a plan: answered for the hook while the phone is asked, else typed into the dialog at the computer. */
async function decideOn(deps: ActionDeps, broker: Broker, { sessionId, handed }: AtTerminal, given: { decision: PermissionDecision; message: string | undefined }): Promise<void> {
  const { decision, message } = given;
  requireTypable(handed, sessionId, "permission");
  requireOnlyOpenRequest(broker, sessionId);
  if (handed.shape?.kind === "plan") {
    await answerPlan(deps, { ...handed, shape: handed.shape }, { sessionId, decision, message });
    return;
  }
  const key = permissionKey(decision);
  const { shape, activity } = handed;
  if (shape?.kind !== "permission") throw new FardeskError("conflict", `this dialog of session ${sessionId} cannot be answered from the phone: ${FIX_IT}`);
  // Claude Code shows a file's path relative to the chat's folder (M-1): the folder the request was asked in.
  const cwd = activity.kind === "permission" ? activity.cwd : "";
  // A Bash dialog taller than a terminal that keeps no history is proven by the command's end instead of its top (#255).
  const tail = shape.command;
  await answerOnScreen(deps, sessionId, (screen) => permissionDialogShown(screen, shape, cwd) || (tail !== undefined && tallCommandShown(screen, tail)), key);
}

/** An option of a single-choice question that waits at the computer: its number, typed only into its own dialog (L-2). */
async function answerOn(deps: ActionDeps, broker: Broker, { sessionId, handed }: AtTerminal, given: { option: string; details: AnswerDetails | undefined }): Promise<void> {
  const { option, details } = given;
  requireTypable(handed, sessionId, "question");
  if (details?.notes !== undefined) throw new FardeskError("conflict", `notes cannot be typed into the terminal dialog of session ${sessionId}: ${FIX_IT}`);
  const { shape } = handed;
  if (shape?.kind !== "question") throw new FardeskError("conflict", `this question of session ${sessionId} is not a single choice: ${FIX_IT}`);
  const key = questionKey(shape, option);
  requireOnlyOpenRequest(broker, sessionId);
  const mark = markOf(handed, sessionId);
  await answerOnScreen(deps, sessionId, (screen) => questionDialogShown(screen, mark, shape.labels), key);
}

export function createTerminalAnswers(deps: ActionDeps, broker: Broker): TerminalAnswers {
  const turns = new Set<string>();
  const answer = viaTerminal(broker, turns);
  return {
    reach: async (sessionId) => reachOf(await placementOf(deps, sessionId)),
    async planOffer(sessionId, requestId): Promise<PlanChoice[]> {
      const shape = broker.handedOff(sessionId, requestId)?.shape;
      if (shape?.kind !== "plan") return [];
      return planChoicesOnScreen(keyPadOf(deps, sessionId, await placementOf(deps, sessionId)), shape.mark, KEY_SETTLE_MS);
    },
    decide: async (sessionId, requestId, decision, message) =>
      answer({ sessionId, requestId }, () => { broker.decide(sessionId, requestId, decision, message); }, async (at) => decideOn(deps, broker, at, { decision, message })),
    chat: async (sessionId, requestId, message) =>
      answer({ sessionId, requestId }, () => { broker.chat(sessionId, requestId, message); }, async (at) => chatOn(deps, broker, at, message)),
    answer: async (sessionId, requestId, option, details) =>
      answer({ sessionId, requestId }, () => { broker.answer(sessionId, requestId, option, details); }, async (at) => answerOn(deps, broker, at, { option, details })),
    ...createScreenDialogs(deps, broker, screenAccess(deps, turns)),
  };
}

/** The readers and the checked key press, for a dialog no request describes (#255). A terminal that cannot be read: null. */
function screenAccess(deps: ActionDeps, turns: Set<string>): ScreenAccess {
  return {
    async read(sessionId): Promise<string | null> {
      const placement = await placementOf(deps, sessionId);
      if (placement.kind === "none") return null;
      return (await screenOf(deps, sessionId, placement).catch(() => null))?.text ?? null;
    },
    // A key into a dialog no request describes takes the same turn: never at once with an answer typed into that chat.
    press: async (sessionId, check, key) => inTurn(turns, sessionId, async () => keyOnScreen(deps, sessionId, check, key)),
  };
}
