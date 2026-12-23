// What the owner and the Coordinator said, as lines a model reads: the one form for the handover, the memory and the
// search in old messages. Tool steps, notes of the program and what other chats wrote into the row are left out.
import type { Activity } from "../contract/schema.js";
import { truncate } from "../feed/text.js";

export type SpokenRow = Extract<Activity, { kind: "user" | "assistant" }>;
/** `maxChars`: one message at most. `totalChars`: all of them together, the newest win. `answers`: who gave the answers; absent: the Coordinator that reads them. */
export type SpokenLimits = { maxChars: number; totalChars: number; answers?: string };

export const isSpoken = (activity: Activity): activity is SpokenRow =>
  (activity.kind === "user" || (activity.kind === "assistant" && activity.origin === undefined)) && activity.text.trim() !== "";

/** "2026-12-23 09:14 Owner: ..." on one line. */
function spokenLine({ ts, kind, text }: SpokenRow, { maxChars, answers = "You" }: SpokenLimits): string {
  const words = truncate(text.replaceAll(/\s+/g, " ").trim(), maxChars);
  return `${ts.slice(0, 10)} ${ts.slice(11, 16)} ${kind === "user" ? "Owner" : answers}: ${words}`;
}

/** The newest messages that fit, oldest first. */
export function spokenRows(rows: readonly Activity[], limits: SpokenLimits): string[] {
  const lines: string[] = [];
  let left = limits.totalChars;
  for (const row of rows.toReversed()) {
    if (!isSpoken(row)) continue;
    const line = spokenLine(row, limits);
    // Each line also takes its line break.
    if (line.length + 1 > left) break;
    left -= line.length + 1;
    lines.unshift(line);
  }
  return lines;
}
