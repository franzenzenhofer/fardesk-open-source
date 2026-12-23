// The Coordinator with a host that keeps its pieces in memory, a clock the test sets and a real diary and memory in a temp
// folder: for the rules of when a piece begins and what it knows. What Claude Code makes of it is in real.test.ts.
import { join } from "node:path";
import type { ModelAsk, SessionExtras } from "../../src/agents/types.js";
import type { Activity, SessionSummary } from "../../src/contract/schema.js";
import { sessionSummaryFixtures } from "../../src/contract/fixturesSessions.js";
import { CUT_LIMITS } from "../../src/coordinator/cut.js";
import { DIARY_FILE, openDiary } from "../../src/coordinator/diary.js";
import type { Diary } from "../../src/coordinator/diary.js";
import { MEMORY_FILE, openMemory } from "../../src/coordinator/memory.js";
import type { Memory } from "../../src/coordinator/memory.js";
import { createWatches } from "../../src/coordinator/watches.js";
import type { Logger } from "../../src/core/log.js";
import { COORDINATOR_DIR, createCoordinator } from "../../src/coordinator/session.js";
import type { Coordinator } from "../../src/coordinator/session.js";
import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { makeTempDir } from "./env.js";

export const START = Date.parse("2026-12-23T09:00:00.000Z");
const MINUTE_MS = 60_000;

export type RigPiece = { id: string; model: string | null; permissionMode: string | undefined; extras: SessionExtras | undefined; sent: string[]; ended: boolean; rows: Activity[]; facts: Partial<SessionSummary> };
export type CoordinatorRig = {
  coordinator: Coordinator;
  diary: Diary;
  memory: Memory;
  pieces: RigPiece[];
  folder: string;
  /** The name of the computer. */
  machine: string;
  warnings: string[];
  /** No next piece can start: Claude Code has no login. */
  failStart(): void;
  /** What the notes were written from, one entry per model call. */
  asked: string[];
  pass(minutes: number): void;
  /** From now on the list of chats shows what it shows now, however often it is looked at: Claude Code has not written down yet what came since. */
  holdList(): void;
  showList(): void;
  /** The newest piece answers: its rows and its size; it is idle afterwards. */
  answer(text: string, facts?: Partial<SessionSummary>): void;
  /** What a piece is told, unseen, with its next message: the handover and the overview. */
  told(piece: RigPiece): Promise<string[]>;
  /** The daemon starts again in the same folders: no piece runs any more. */
  restarted(): CoordinatorRig;
  /** This computer acts again, with the same diary and memory, while the pieces of its last turn still run. */
  nextTurn(): CoordinatorRig;
};

type World = { daemon: TestDaemon; stateDir: string; pieces: RigPiece[]; clock: { at: number }; answers: { notes: string | Error }; held: SessionSummary[] | null; hasLogin: boolean; warnings: string[]; asked: string[] };

const isoAt = (at: number): string => new Date(at).toISOString();

function summaryOf(world: World, piece: RigPiece, folder: string): SessionSummary {
  const base = sessionSummaryFixtures["working"];
  if (base === undefined) throw new Error("fixture missing");
  const plain: SessionSummary = { ...base };
  delete plain.tasks;
  return { ...plain, id: piece.id, cwd: folder, background: 0, contextTokens: null, cacheExpiresAt: null, lastTurnAt: null, startedAt: isoAt(START), updatedAt: isoAt(world.clock.at), ...piece.facts, status: piece.ended ? "ended" : (piece.facts.status ?? "idle") };
}

type Parts = Parameters<typeof createCoordinator>[0];

const askOf = ({ asked, answers }: World): ModelAsk => async (_system, prompt) => {
  asked.push(prompt);
  if (answers.notes instanceof Error) throw answers.notes;
  return Promise.resolve(answers.notes);
};

function hostOf(world: World): Parts["owned"] {
  const { pieces, clock } = world;
  const pieceOf = (id: string): RigPiece => {
    const found = pieces.find((piece) => piece.id === id && !piece.ended);
    if (found === undefined) throw new Error(`no piece ${id} runs`);
    return found;
  };
  return {
    async start({ sessionId, model, permissionMode, prompt }, extras): Promise<string> {
      if (sessionId === undefined || prompt !== undefined) throw new Error("a piece starts under a fixed id and without a prompt");
      if (!world.hasLogin) throw new Error("no login");
      pieces.push({ id: sessionId, model, permissionMode, extras, sent: [], ended: false, rows: [], facts: {} });
      return Promise.resolve(sessionId);
    },
    send(id, text): void {
      const piece = pieceOf(id);
      piece.sent.push(text);
      piece.rows.push({ id: `${id}-u${String(piece.rows.length)}`, ts: isoAt(clock.at), kind: "user", text });
      piece.facts = { ...piece.facts, status: "working" };
    },
    isOwned: (id) => pieces.some((piece) => piece.id === id && !piece.ended),
    isBusy: (id) => pieces.some((piece) => piece.id === id && !piece.ended && (piece.facts.status === "working" || piece.facts.status === "waiting")),
    stop: async (id): Promise<void> => { pieceOf(id).ended = true; return Promise.resolve(); },
    ask: askOf(world),
  };
}

const listedIn = (world: World, folder: string): SessionSummary[] => world.pieces.map((piece) => summaryOf(world, piece, folder));

/** The list of chats: as it is, or as it was when the test held it. */
const sessionsOf = (world: World, folder: string): Parts["sessions"] => ({
  all: () => world.held ?? listedIn(world, folder), look: (): void => undefined, rows: (id) => world.pieces.find((piece) => piece.id === id)?.rows ?? [],
});

async function toldTo({ extras }: RigPiece): Promise<string[]> {
  const callbacks = extras?.hooks?.UserPromptSubmit?.flatMap(({ hooks }) => hooks) ?? [];
  const input = { hook_event_name: "UserPromptSubmit", prompt: "", session_id: "", transcript_path: "", cwd: "" } as const;
  const outputs = await Promise.all(callbacks.map(async (callback) => callback(input, undefined, { signal: AbortSignal.timeout(1000) })));
  return outputs.flatMap((output) => ("hookSpecificOutput" in output && output.hookSpecificOutput.hookEventName === "UserPromptSubmit" ? [output.hookSpecificOutput.additionalContext ?? ""] : []));
}

type Kept = { diary: Diary; memory: Memory };
const logOf = ({ warnings }: World): Logger => ({ info: (): void => undefined, warn: (event): void => { warnings.push(event); }, error: (event): void => { warnings.push(event); } });
const openKept = (world: World): Kept => ({ diary: openDiary(join(world.stateDir, DIARY_FILE), logOf(world)), memory: openMemory(join(world.stateDir, MEMORY_FILE), () => new Date(world.clock.at)) });

const troubles = (world: World, folder: string): Pick<CoordinatorRig, "holdList" | "showList" | "failStart"> => ({
  holdList: (): void => { world.held = listedIn(world, folder); },
  showList: (): void => { world.held = null; },
  failStart: (): void => { world.hasLogin = false; },
});

function rigIn(world: World, kept: Kept = openKept(world)): CoordinatorRig {
  const { daemon, stateDir, pieces, clock, warnings } = world;
  const folder = join(stateDir, COORDINATOR_DIR);
  const log = logOf(world);
  const { diary, memory } = kept;
  const coordinator = createCoordinator({
    config: { ...daemon.config, stateDir, coldResume: { ask: true, afterMinutes: 60, minTokens: 50_000 } },
    owned: hostOf(world), services: daemon.services, diary, memory, watches: createWatches(memory, () => clock.at), limits: CUT_LIMITS, log, now: () => clock.at,
    fleet: () => [{ name: daemon.config.name, online: true, sessions: [] }],
    sessions: sessionsOf(world, folder), began: (): void => undefined,
  });
  return {
    coordinator, diary, memory, pieces, folder, machine: daemon.config.name, warnings, asked: world.asked, told: toldTo,
    pass: (minutes): void => { clock.at += minutes * MINUTE_MS; },
    ...troubles(world, folder),
    answer(text, facts = {}): void {
      const piece = pieces.at(-1);
      if (piece === undefined) throw new Error("no piece runs");
      piece.rows.push({ id: `${piece.id}-a${String(piece.rows.length)}`, ts: isoAt(clock.at), kind: "assistant", text });
      piece.facts = { ...piece.facts, contextTokens: 40_000, status: "idle", lastTurnAt: isoAt(clock.at), cacheExpiresAt: isoAt(clock.at + 60 * MINUTE_MS), ...facts };
      coordinator.keep();
    },
    restarted(): CoordinatorRig {
      for (const piece of pieces) piece.ended = true;
      return rigIn(world);
    },
    nextTurn: () => rigIn(world, kept),
  };
}

/** `notes`: what the small model answers when the notes are written. The test closes the daemon. */
export async function coordinatorRig(notes: string | Error = "[]", coordinator: Record<string, unknown> = {}): Promise<{ rig: CoordinatorRig; daemon: TestDaemon }> {
  const daemon = await startTestDaemon({ coordinator: { enabled: true, ...coordinator }, owned: { allowBypass: true } });
  const world: World = { daemon, stateDir: makeTempDir("fd-coord-"), pieces: [], clock: { at: START }, answers: { notes }, held: null, hasLogin: true, warnings: [], asked: [] };
  return { rig: rigIn(world), daemon };
}
