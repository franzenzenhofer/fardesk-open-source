// The Coordinator: one chat with the owner that never ends. It runs in pieces: each piece is a Claude Code conversation the
// daemon owns, with the fardesk tools. When a piece gets too large, was idle too long or is gone, the next one goes on
// (cut.ts), knowing the memory and the last messages (handover.ts) and the live overview of all chats (overview.ts).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { AgentHostRuntime, SessionExtras } from "../agents/types.js";
import type { StoredAttachment } from "../attachments/store.js";
import type { Config } from "../config/config.js";
import type { Activity, SessionSummary } from "../contract/schema.js";
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { createCoordinatorBackend } from "./backend.js";
import type { LocalServices } from "./backend.js";
import { NOTHING_ELSEWHERE, takePart } from "./chatPart.js";
import type { ChatPart, ChatReport, Elsewhere } from "./chatPart.js";
import { cutDue, isBusy } from "./cut.js";
import type { CutLimits, CutReason, Moment } from "./cut.js";
import type { Diary, DiaryRow } from "./diary.js";
import type { Fleet } from "./fleet.js";
import { handoverText, wasCutOff } from "./handover.js";
import type { Memory } from "./memory.js";
import { isPlace, lineRow, markRow, noteText, placeOf, shownRow, sinceFreshStart } from "./note.js";
import type { MarkKind } from "./note.js";
import { createOverview } from "./overview.js";
import { coordinatorSystemPrompt } from "./prompt.js";
import type { ReportWiring } from "./reportDesk.js";
import { createCoordinatorServer } from "./tools.js";
import { OWN_SERVER_NAME } from "../agents/ownServer.js";
import type { Watches } from "./watches.js";

export const COORDINATOR_TITLE = "Coordinator";
export const COORDINATOR_DIR = "coordinator";

/** Read and Grep plus every fardesk tool, the whole tool set of a coordinator without `coordinator.fullTools`. */
const LIMITED_TOOLS = ["Read", "Grep"];
const LIMITED_ALLOWED = [...LIMITED_TOOLS, `mcp__${OWN_SERVER_NAME}`];

/** A turn a restart cut off goes on by itself only while the owner may still wait for it. */
const GO_ON_WITHIN_MS = 15 * 60_000;
const GO_ON = noteText("The Coordinator was restarted in the middle of an answer and goes on with it.");
/** A failed call for the notes is tried again after this long. */
const NOTES_RETRY_MS = 10 * 60_000;
const BUSY = "the Coordinator is still working: stop it, or try again when it is done";
/** How long an answer may still take once another computer goes on with the chat, and how often it is looked at. */
const LEAVE_WITHIN_MS = 10 * 60_000;
const LEAVE_LOOK_MS = 500;

export type CoordinatorDeps = {
  config: Pick<Config, "name" | "peers" | "coordinator" | "stateDir" | "coldResume" | "claudeHomes" | "hubAddress">;
  /** The agent that runs the pieces (agents/types.ts: what the machine's host agent offers). */
  owned: AgentHostRuntime;
  /** What the tools reach on this machine. */
  services: LocalServices;
  /** Every session of this machine, the pieces too, and the rows of one of them; `look` reads what changed since the last look. */
  sessions: { all(): readonly SessionSummary[]; rows(sessionId: string): readonly Activity[]; look(): void };
  /** A new piece runs: whoever shows the chat gets its row as it is now. */
  began: () => void;
  diary: Diary;
  memory: Memory;
  watches: Watches;
  fleet: Fleet;
  limits: CutLimits;
  /** The question gate and the paired devices for report_bug; absent, report_bug cannot ask the owner. */
  reports?: ReportWiring;
  log: Logger;
  now: () => number;
};

export type Coordinator = {
  /** The piece the chat runs in now, or ran in last; null before its first message. */
  current(): string | null;
  /** Hands over a message of the owner; it waits for nothing but the start of a next piece, when one is due. */
  send(text: string, attached?: readonly StoredAttachment[]): Promise<void>;
  /** A next piece that knows the memory and the last messages ("compact"), or only the memory ("clear"); `conflict` while it works. */
  startAnew(kind: MarkKind): Promise<void>;
  /** Writes down what was said since; called when a turn ended. */
  keep(): void;
  /** Wakes the Coordinator with a note for each watched chat that is done (tell_when_done). */
  lookForDone(): Promise<void>;
  /** The background look: cuts in advance a piece that is due, while nobody waits. */
  lookQuietly(): Promise<void>;
  /** This computer begins to act: takes over the past, also what was said `elsewhere`, starts the next piece in advance and goes on with a turn that was cut off. */
  comeBack(elsewhere?: () => Promise<Elsewhere>): Promise<void>;
  /** Something was said on another computer: the next piece knows it and goes on with a turn that was cut off there. An answer that is on its way here comes first. True: there was something new. */
  adopt(part: ChatPart | ChatReport): Promise<boolean>;
  /** Another computer goes on with the chat: the answer on its way here is finished, then its piece ends. Gives what was said in that. */
  leave(): Promise<DiaryRow[]>;
};

/** `usedAt`: when it began or last got a message. `knowsAll`: false once something was said on another computer. */
type Piece = { id: string; usedAt: number; knowsAll: boolean };
type Runner = CoordinatorDeps & { folder: string; piece: Piece | null; notesAfter: number };

/** What the chat is told with a message, unseen by the owner: the handover once, the overview each time. */
function contextHooks(runner: Runner): HookCallback[] {
  type Added = Awaited<ReturnType<HookCallback>>;
  const added = (text: string): Added => (text === "" ? {} : { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } });
  const overview = createOverview(runner.fleet, runner.config.coldResume, runner.now);
  let handedOver = false;
  return [
    async (): Promise<Added> => {
      const text = handedOver ? "" : handoverText(runner.memory.notes(), runner.diary.rows().map(({ activity }) => activity));
      handedOver = true;
      return Promise.resolve(added(text));
    },
    async (): Promise<Added> => Promise.resolve(added(overview())),
  ];
}

function extrasFor(runner: Runner): SessionExtras {
  const { config, services, reports } = runner;
  const backend = createCoordinatorBackend(config, services, () => currentOf(runner), reports);
  const server = createCoordinatorServer({ ...runner, backend, pause: config.coldResume });
  return {
    mcpServers: { [OWN_SERVER_NAME]: server },
    systemPrompt: { type: "preset", preset: "claude_code", append: coordinatorSystemPrompt(config.coordinator) },
    title: COORDINATOR_TITLE,
    hooks: { UserPromptSubmit: [{ hooks: contextHooks(runner) }] },
    ...(config.coordinator.fullTools ? {} : { tools: LIMITED_TOOLS, allowedTools: LIMITED_ALLOWED }),
  };
}

const currentOf = ({ piece, diary }: Runner): string | null => piece?.id ?? diary.rows().findLast((row) => !isPlace(row.piece))?.piece ?? null;

const rowsOf = ({ sessions }: Runner, piece: string): DiaryRow[] => sessions.rows(piece).map((activity) => ({ piece, activity: shownRow(activity) }));

/** Writes into the diary what this piece said since. */
function keep(runner: Runner): void {
  const piece = currentOf(runner);
  if (piece !== null) runner.diary.add(rowsOf(runner, piece));
}

async function endPieces({ owned, log }: Runner, pieces: readonly string[]): Promise<void> {
  const running = pieces.filter((id) => owned.isOwned(id));
  await Promise.all(running.map(async (id) => owned.stop(id))).catch((error: unknown) => { log.warn("coordinator_piece_not_ended", errorFields(error)); });
}

/** The pieces the list shows besides the running one. */
const otherPieces = ({ sessions, folder, piece }: Runner): string[] => sessions.all().filter(({ id, cwd }) => cwd === folder && id !== piece?.id).map(({ id }) => id);

/** Ends the pieces before this one; the owner's message does not wait for it. One that still answers belongs to a `leave` that waits for it. */
const retireOthers = async (runner: Runner): Promise<void> => endPieces(runner, otherPieces(runner).filter((id) => !runner.owned.isBusy(id)));

/** Starts the next piece, without a prompt: that costs no tokens, and the first message finds it ready. */
async function begin(runner: Runner, why: CutReason | MarkKind | "gone"): Promise<Piece> {
  const { config, owned, diary, memory, folder, log } = runner;
  const model = memory.state().model ?? config.coordinator.model;
  keep(runner);
  mkdirSync(folder, { recursive: true });
  const sessionId = randomUUID();
  diary.begin(sessionId);
  await owned.start({ cwd: folder, sessionId, worktree: false, model, permissionMode: config.coordinator.permissionMode }, extrasFor(runner));
  log.info("coordinator_piece_started", { why, sessionId, before: currentOf(runner) });
  const piece = { id: sessionId, usedAt: runner.now(), knowsAll: true };
  runner.piece = piece;
  runner.began();
  void retireOthers(runner);
  return piece;
}

const factsOf = ({ sessions, piece }: Runner): SessionSummary | undefined => sessions.all().find(({ id }) => id === piece?.id);

/** The running piece may not end now. The list alone would miss a message that was handed over a moment ago. */
function isAtWork(runner: Runner): boolean {
  const { piece, owned } = runner;
  const facts = factsOf(runner);
  return (piece !== null && owned.isBusy(piece.id)) || (facts !== undefined && isBusy(facts));
}

function dueNow(runner: Runner, moment: Moment): CutReason | null {
  const facts = factsOf(runner);
  if (facts === undefined || isAtWork(runner)) return null;
  if (runner.piece?.knowsAll === false) return "elsewhere";
  return cutDue(facts, moment, { cut: runner.limits, pause: runner.config.coldResume }, runner.now());
}

/** The piece the next message goes into: the running one, or a new one when that is gone or due. */
async function pieceFor(runner: Runner): Promise<Piece> {
  const { piece, owned } = runner;
  if (piece === null || !owned.isOwned(piece.id)) return begin(runner, "gone");
  const due = dueNow(runner, "message");
  return due === null ? piece : begin(runner, due);
}

async function send(runner: Runner, text: string, attached: readonly StoredAttachment[]): Promise<void> {
  const piece = await pieceFor(runner);
  piece.usedAt = runner.now();
  runner.owned.send(piece.id, text, attached);
}

async function startAnew(runner: Runner, kind: MarkKind): Promise<void> {
  if (isAtWork(runner)) throw new FardeskError("conflict", BUSY);
  keep(runner);
  const row = { piece: placeOf(runner.config.name), activity: markRow(kind, new Date(runner.now())) };
  if (kind === "forget") {
    runner.diary.restart(row);
    runner.memory.clear(row.activity.id);
  } else runner.diary.add([row]);
  await begin(runner, kind);
}

/** Nobody used the chat for the quiet time, and nothing runs in it. */
function isQuiet(runner: Runner): boolean {
  const facts = factsOf(runner);
  const { piece, limits, now } = runner;
  return piece !== null && facts !== undefined && !isAtWork(runner) && now() - Math.max(piece.usedAt, Date.parse(facts.lastTurnAt ?? facts.startedAt)) >= limits.quietMs;
}

/** Every conversation in the Coordinator's folder is a piece; of those the daemon did not see end, the rows newer than the diary's last one. */
function takeOverPast(runner: Runner): void {
  const { sessions, diary, folder } = runner;
  const last = diary.rows().at(-1)?.activity.ts ?? "";
  sessions.look();
  for (const { id } of sessions.all().filter(({ cwd }) => cwd === folder)) {
    diary.begin(id);
    diary.add(rowsOf(runner, id).filter(({ activity }) => activity.ts > last));
  }
}

/** The last message was not answered in the piece it went into, that is short ago, and nobody is still at it. */
function isLeftOpen(runner: Runner, { reports, isAll }: Elsewhere): boolean {
  const { diary, piece, owned, now } = runner;
  const last = diary.rows().at(-1);
  if (last === undefined || last.piece === piece?.id || now() - Date.parse(last.activity.ts) >= GO_ON_WITHIN_MS) return false;
  // Whoever is still answering brings that answer: nothing is done twice.
  const isAnswered = !isAll || reports.some(({ busy }) => busy) || isAtWork(runner) || otherPieces(runner).some((id) => owned.isBusy(id));
  return !isAnswered && wasCutOff(sinceFreshStart(diary.rows().map(({ activity }) => activity)));
}

/** After a change of computers: goes on with a turn that was cut off, else it has the next piece ready. */
async function goOn(runner: Runner, elsewhere: Elsewhere): Promise<void> {
  if (isLeftOpen(runner, elsewhere)) await send(runner, GO_ON, []);
  else if (runner.diary.rows().length > 0) await pieceFor(runner);
}

/** Writes down what was said elsewhere, and goes on from there when nothing runs here. */
async function adopt(runner: Runner, part: ChatPart | ChatReport): Promise<boolean> {
  runner.sessions.look();
  keep(runner);
  const isNews = takePart(runner, part).length > 0;
  if (isNews && runner.piece !== null) runner.piece.knowsAll = false;
  await goOn(runner, { ...NOTHING_ELSEWHERE, reports: "busy" in part ? [part] : [] });
  return isNews;
}

/** An open question is not waited for: nobody can answer it here any more, so the computer that goes on asks it again. */
async function leave(runner: Runner): Promise<DiaryRow[]> {
  const until = runner.now() + LEAVE_WITHIN_MS;
  while (isAtWork(runner) && factsOf(runner)?.status !== "waiting" && runner.now() < until) await sleep(LEAVE_LOOK_MS, undefined, { ref: false });
  const { piece, sessions } = runner;
  if (piece === null) return [];
  runner.piece = null;
  await endPieces(runner, [piece.id]);
  sessions.look();
  return rowsOf(runner, piece.id);
}

async function comeBack(runner: Runner, elsewhere: () => Promise<Elsewhere>): Promise<void> {
  takeOverPast(runner);
  const known = await elsewhere();
  for (const report of known.reports) takePart(runner, report);
  await goOn(runner, known);
}

/** Wakes the Coordinator for the chats that are done. When it cannot start, the owner reads it in the chat: nothing is lost. */
async function tell(runner: Runner, text: string): Promise<void> {
  try {
    await send(runner, noteText(text), []);
  } catch (error) {
    runner.diary.add([{ piece: placeOf(runner.config.name), activity: lineRow(text, new Date(runner.now())) }]);
    throw error;
  }
}

/** One step after the other: a message that arrives while a next piece starts goes into that piece. */
function inOrder(): <T>(step: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return async (step) => {
    const result = last.then(step);
    last = result.catch(() => null);
    return result;
  };
}

/** The notes, in a quiet moment and outside the order of the messages: no message ever waits for the model that writes them. */
async function writeNotes(runner: Runner): Promise<void> {
  const { memory, diary, owned, log, now } = runner;
  if (owned.ask === null || now() < runner.notesAfter) return;
  try {
    await memory.update(diary.rows(), owned.ask);
  } catch (error) {
    // Offline, a usage limit: nothing is lost, the next try reads from the same place.
    runner.notesAfter = now() + NOTES_RETRY_MS;
    log.warn("coordinator_notes_failed", errorFields(error));
  }
}

export function createCoordinator(deps: CoordinatorDeps): Coordinator {
  const runner: Runner = { ...deps, folder: join(deps.config.stateDir, COORDINATOR_DIR), piece: null, notesAfter: 0 };
  const next = inOrder();
  return {
    current: () => currentOf(runner),
    send: async (text, attached = []) => next(async () => send(runner, text, attached)),
    startAnew: async (kind) => next(async () => startAnew(runner, kind)),
    keep: (): void => { keep(runner); },
    async lookForDone(): Promise<void> {
      const due = runner.watches.due(runner.fleet());
      if (due.length > 0) await next(async () => tell(runner, due.join(" ")));
    },
    async lookQuietly(): Promise<void> {
      if (!isQuiet(runner)) return;
      keep(runner);
      await writeNotes(runner);
      await next(async () => {
        const due = isQuiet(runner) ? dueNow(runner, "quiet") : null;
        if (due !== null) await begin(runner, due);
      });
    },
    comeBack: async (elsewhere = async (): Promise<Elsewhere> => Promise.resolve(NOTHING_ELSEWHERE)) => next(async () => comeBack(runner, elsewhere)),
    adopt: async (part) => next(async () => adopt(runner, part)),
    leave: async () => next(async () => leave(runner)),
  };
}
