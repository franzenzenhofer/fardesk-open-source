// The Coordinator's chat as everyone outside sees it: one row, one feed and one stream of events, whatever piece it runs in.
import { join } from "node:path";
import type { Config } from "../config/config.js";
import type { Activity, Machine, SessionSummary, StreamEvent } from "../contract/schema.js";
import type { Bus } from "../core/bus.js";
import { COORDINATOR_ID } from "../coordinator/chatId.js";
import type { Diary } from "../coordinator/diary.js";
import { shownRow } from "../coordinator/note.js";
import { COORDINATOR_DIR, COORDINATOR_TITLE } from "../coordinator/session.js";
import type { Coordinator } from "../coordinator/session.js";
import { isSpoken } from "../coordinator/spoken.js";
import { truncate } from "../feed/text.js";
import { sessionFeed } from "../sessions/feed.js";
import type { Core } from "./core.js";
import type { Services } from "./types.js";

/** What works on this chat at any time, and what only while its piece can do it. */
const ALWAYS = ["read", "detail", "live", "message", "attach", "clear", "compact"] as const;
const WHILE_THE_PIECE_CAN: readonly string[] = ["interrupt", "approve", "answer", "question-chat", "dialog", "model"];

/** `shown`: the piece as the list last had it; before the first one, an empty chat. */
export type CoordinatorChat = { core: Core; diary: Diary; coordinator: Pick<Coordinator, "current">; summaryChars: number; shown: { piece: SessionSummary } };

/** The chat before its first message: ready to be written to, and in no list yet (`listed`). */
export function emptyChat({ stateDir, coordinator }: Config, core: Core, agent: string): SessionSummary {
  const now = new Date().toISOString();
  return {
    id: COORDINATOR_ID, title: COORDINATOR_TITLE, cwd: join(stateDir, COORDINATOR_DIR), status: "idle", waitingFor: null, owned: true, agent, replyMode: "composer", canStop: false, background: 0,
    summary: "", model: coordinator.model, pid: null, home: null, muted: core.muteStore.isMuted(COORDINATOR_ID), label: core.labelStore.get(COORDINATOR_ID), autoColor: null,
    permissionMode: coordinator.permissionMode, contextTokens: null, cacheExpiresAt: null, lastTurnAt: null, startedAt: now, updatedAt: now,
  };
}

/** The chat's row in every list: the piece it runs in, under the chat's own id and name. It never shows as stopped. */
function rowOf(piece: SessionSummary, { diary, core, summaryChars }: CoordinatorChat): SessionSummary {
  const facts = { ...piece };
  delete facts.endedWhile;
  delete facts.family;
  const last = piece.lastTurnAt === null ? diary.rows().findLast(({ activity }) => isSpoken(activity))?.activity : undefined;
  return {
    ...facts, id: COORDINATOR_ID, title: COORDINATOR_TITLE, label: core.labelStore.get(COORDINATOR_ID), autoColor: null, replyMode: "composer", status: piece.status === "ended" ? "idle" : piece.status,
    ...(last !== undefined && isSpoken(last) ? { summary: truncate(last.text, summaryChars), updatedAt: last.ts } : {}),
    capabilities: [...ALWAYS, ...(piece.capabilities ?? []).filter((can) => WHILE_THE_PIECE_CAN.includes(can))],
  };
}

/** The row now; a piece the list does not know yet (it began a moment ago) shows as the one before it did. */
export function currentRow(chat: CoordinatorChat): SessionSummary {
  const { core, coordinator, shown } = chat;
  const id = coordinator.current();
  shown.piece = (id === null ? undefined : core.store.find(id)?.summary) ?? shown.piece;
  return rowOf(shown.piece, chat);
}

/** The row for the lists. None before the first message: every app of major 4 was promised no id and no chat until then (`CoordinatorState`). */
export const listed = (chat: CoordinatorChat): SessionSummary[] => (chat.coordinator.current() === null && chat.diary.rows().length === 0 ? [] : [currentRow(chat)]);

type Lists = Pick<Services, "sessions" | "allSessions">;

/** The two lists without the pieces, also those of a time when this computer stood in for its hub. */
export function withoutPieces(diary: Diary, { sessions, allSessions }: Lists): Lists {
  const others = (list: readonly SessionSummary[]): SessionSummary[] => list.filter(({ id }) => !diary.has(id));
  return { sessions: () => others(sessions()), allSessions: () => others(allSessions()) };
}

/** `rows` with each of `others` at its time; `rows` keep their own order. */
export function between(rows: readonly Activity[], others: readonly Activity[]): Activity[] {
  const all: Activity[] = [];
  let next = 0;
  for (const row of rows) {
    for (let other = others[next]; other !== undefined && other.ts <= row.ts; other = others[next]) {
      all.push(other);
      next += 1;
    }
    all.push(row);
  }
  return [...all, ...others.slice(next)];
}

/** Everything said so far: the diary, and in it the running piece as it is now, open questions included. */
export function wholeFeed({ core, coordinator, diary }: CoordinatorChat): readonly Activity[] {
  const id = coordinator.current();
  // The last piece ran on another computer, or its transcript is gone: the diary has all of it.
  if (id === null || core.store.find(id) === undefined) return diary.rows().map(({ activity }) => activity);
  return between(sessionFeed(core.store, core.broker, id).map(shownRow), diary.outside(id));
}

/** `chat`: null while another computer runs the Coordinator. */
type Seen = { diary: Diary; chat: CoordinatorChat | null; machine: () => Machine; sessions: () => SessionSummary[] };

/** An event as everyone outside gets it; null: it is about a piece nobody outside knows. */
function outerEvent({ diary, chat, machine, sessions }: Seen, event: StreamEvent): StreamEvent | null {
  if (event.type === "hello") return { ...event, machine: machine(), sessions: sessions() };
  if (event.type !== "session" && event.type !== "activity") return event;
  const id = event.type === "session" ? event.session.id : event.sessionId;
  if (!diary.has(id)) return event;
  if (chat === null || id !== chat.coordinator.current()) return null;
  return event.type === "session" ? { ...event, session: rowOf(event.session, chat) } : { ...event, sessionId: COORDINATOR_ID, activity: shownRow(event.activity) };
}

export function outerBus(bus: Bus, seen: () => Seen): Bus {
  return {
    publish: (event): void => { bus.publish(event); },
    subscribe: (listener) => bus.subscribe((event) => {
      const outer = outerEvent(seen(), event);
      if (outer !== null) listener(outer);
    }),
  };
}
