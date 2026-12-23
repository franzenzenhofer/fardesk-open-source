// The Coordinator's diary: every row of its one long chat, over all the pieces (Claude Code conversations) it ran in, in
// time order. It is the only record of the past: the phone's history, the handover to the next piece, the search in old
// messages and the copy on another computer all read it. One JSON line per row, only ever appended.
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../config/fileModes.js";
import { activitySchema } from "../contract/schema.js";
import type { Activity } from "../contract/schema.js";
import { parseJsonOrNull } from "../core/json.js";
import type { Logger } from "../core/log.js";
import { isForgetMark } from "./note.js";

export const DIARY_FILE = "coordinator-diary.jsonl";
/** A long-lived chat must not grow without end: past `MAX_ROWS + SLACK_ROWS` the file is written anew with the newest `MAX_ROWS`. */
export const MAX_ROWS = 10_000;
const SLACK_ROWS = 2_000;

export const diaryRowSchema = z.object({ piece: z.string().min(1), activity: activitySchema });
/** One row and the piece (session id) it was said in. */
export type DiaryRow = z.infer<typeof diaryRowSchema>;

export type Diary = {
  /** Every row, oldest first. */
  rows(): readonly DiaryRow[];
  /** Adds the rows that are not in the diary yet, each at its time; gives those. A row from before a restart() stays out, and the mark of a restart() on another computer restarts this diary too. */
  add(rows: readonly DiaryRow[]): DiaryRow[];
  /** Every row said after the row `id`; all of them when the diary does not have it. */
  after(id: string | null): readonly DiaryRow[];
  /** A piece begins: it belongs to the chat from now on, before its first row. */
  begin(piece: string): void;
  /** Whether this session is, or was, a piece of the chat. */
  has(sessionId: string): boolean;
  /** The rows said outside `piece`: what the phone shows around it. */
  outside(piece: string): readonly Activity[];
  /** The piece a row was said in; undefined for a row the diary does not have. */
  pieceOf(activityId: string): string | undefined;
  /** Forgets every row; `first` is the only one left. */
  restart(first: DiaryRow): void;
  /** Called with every row that came in. */
  onAdded(listener: (rows: readonly DiaryRow[]) => void): void;
};

const lineOf = (row: DiaryRow): string => `${JSON.stringify(row)}\n`;

/** Puts `row` behind every row of its time or earlier; a new row is nearly always the newest. */
function insert(rows: DiaryRow[], row: DiaryRow): void {
  let at = rows.length;
  while (at > 0 && (rows[at - 1]?.activity.ts ?? "") > row.activity.ts) at -= 1;
  rows.splice(at, 0, row);
}

function readLines(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** A line of a newer version, or one cut off by a power failure, is skipped and counted, never a reason to lose the rest. */
function readRows(path: string, log: Pick<Logger, "warn">): DiaryRow[] {
  const lines = readLines(path);
  const rows = lines.flatMap((line) => diaryRowSchema.safeParse(parseJsonOrNull(line)).data ?? []);
  if (rows.length < lines.length) log.warn("coordinator_diary_lines_skipped", { skipped: lines.length - rows.length });
  return rows.toSorted((a, b) => a.activity.ts.localeCompare(b.activity.ts));
}

function rewrite(path: string, rows: readonly DiaryRow[]): void {
  const temp = `${path}.${String(process.pid)}.tmp`;
  writeFileSync(temp, rows.map(lineOf).join(""), { mode: PRIVATE_FILE_MODE });
  renameSync(temp, path);
}

/** The rows in memory: in time order, with the piece of each. `pieces` also holds those without a row. */
type Book = { path: string; rows: DiaryRow[]; pieceOfRow: Map<string, string>; pieces: Set<string>; listeners: ((rows: readonly DiaryRow[]) => void)[] };

function bookIn(path: string, log: Pick<Logger, "warn">): Book {
  mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE });
  const rows = readRows(path, log);
  const pieceOfRow = new Map(rows.map(({ activity, piece }) => [activity.id, piece]));
  return { path, rows, pieceOfRow, pieces: new Set(pieceOfRow.values()), listeners: [] };
}

function take({ rows, pieceOfRow, pieces }: Book, row: DiaryRow): void {
  insert(rows, row);
  pieceOfRow.set(row.activity.id, row.piece);
  pieces.add(row.piece);
}

/** Whether the row belongs in: not there yet, and not said before the owner had everything forgotten. */
function isNew({ rows: [first], pieceOfRow }: Book, { id, ts }: Activity): boolean {
  return !pieceOfRow.has(id) && !(first !== undefined && isForgetMark(first.activity) && ts <= first.activity.ts);
}

/** Drops the oldest rows of a book that has grown too long; false when it has not. */
function trimmed({ rows, pieceOfRow }: Book): boolean {
  if (rows.length <= MAX_ROWS + SLACK_ROWS) return false;
  for (const { activity } of rows.splice(0, rows.length - MAX_ROWS)) pieceOfRow.delete(activity.id);
  return true;
}

const newOnes = (book: Book, candidates: readonly DiaryRow[]): DiaryRow[] =>
  [...new Map(candidates.filter(({ activity }) => isNew(book, activity)).map((row) => [row.activity.id, row])).values()];

function restart(book: Book, first: DiaryRow): void {
  const { path, rows, pieceOfRow, listeners } = book;
  rewrite(path, [first]);
  rows.length = 0;
  pieceOfRow.clear();
  take(book, first);
  for (const listener of listeners) listener([first]);
}

function append(book: Book, added: readonly DiaryRow[]): void {
  const { path, rows, listeners } = book;
  if (added.length === 0) return;
  appendFileSync(path, added.map(lineOf).join(""), { mode: PRIVATE_FILE_MODE });
  for (const row of added) take(book, row);
  if (trimmed(book)) rewrite(path, rows);
  for (const listener of listeners) listener(added);
}

export function openDiary(path: string, log: Pick<Logger, "warn">): Diary {
  const book = bookIn(path, log);
  const { rows, pieceOfRow, pieces, listeners } = book;
  return {
    rows: () => rows,
    restart: (first): void => { restart(book, first); },
    onAdded: (listener): void => { listeners.push(listener); },
    after: (id) => rows.slice(rows.findLastIndex(({ activity }) => activity.id === id) + 1),
    add(candidates): DiaryRow[] {
      const forgotten = newOnes(book, candidates).filter(({ activity }) => isForgetMark(activity)).slice(-1);
      for (const mark of forgotten) restart(book, mark);
      const added = newOnes(book, candidates);
      append(book, added);
      return [...forgotten, ...added];
    },
    begin: (piece): void => { pieces.add(piece); },
    has: (sessionId) => pieces.has(sessionId),
    outside: (piece) => rows.filter((row) => row.piece !== piece).map(({ activity }) => activity),
    pieceOf: (activityId) => pieceOfRow.get(activityId),
  };
}
