// On-demand detail of one feed row: a diff (edits), a listing (merged lookups) or an output tail.
import type { ActivityDetail, DetailLine, DetailSection } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { diffSections } from "./diff.js";
import type { TranscriptLine } from "./lineTypes.js";
import { lookupTarget } from "./merge.js";
import type { Row } from "./rowTypes.js";
import { buildRows } from "./rows.js";
import { cleanForTitle, firstLine, splitLines, truncate } from "../../../feed/text.js";
import { field, outputOfCall } from "./toolCalls.js";

export const OUTPUT_TITLE_MAX = 120;

export type DetailOptions = { cwd: string; maxOutputLines: number; maxDiffLines: number };

function plainLines(texts: readonly string[]): DetailLine[] {
  return texts.map((text) => ({ number: null, sign: " ", text }));
}

function sectionOf(title: string, lines: DetailLine[]): DetailSection {
  return { title, subtitle: "", added: 0, removed: 0, lines };
}

// Bash shows the command, everything else the row title.
function outputTitle(row: Row): string {
  const command = cleanForTitle(firstLine(row.members.map((call) => field(call.input, "command")).join("\n")));
  return command === "" ? row.title : truncate(command, OUTPUT_TITLE_MAX);
}

function outputDetail(row: Row, id: string, options: DetailOptions): ActivityDetail {
  const text = row.members.map(outputOfCall).join("\n");
  const all = splitLines(text);
  const kept = all.slice(-options.maxOutputLines);
  const section = sectionOf(outputTitle(row), plainLines(kept));
  return { activityId: id, kind: "output", truncated: kept.length < all.length, sections: [section] };
}

function lookupDetail(row: Row, id: string, options: DetailOptions): ActivityDetail {
  const targets = [...new Set(row.members.map((call) => lookupTarget(call, options.cwd)))];
  const kept = targets.slice(0, options.maxOutputLines);
  const section = sectionOf(row.title, plainLines(kept));
  return { activityId: id, kind: "output", truncated: kept.length < targets.length, sections: [section] };
}

function detailOfRows(rows: readonly Row[], activityId: string, options: DetailOptions): ActivityDetail {
  const row = rows.find((candidate) => candidate.activity.id === activityId);
  if (row === undefined) throw new FardeskError("not_found", `No activity ${activityId}`);
  switch (row.detail) {
    case "diff": {
      const { sections, truncated } = diffSections(row.members, options.cwd, options.maxDiffLines);
      return { activityId, kind: "diff", truncated, sections };
    }
    case "lookup":
      return lookupDetail(row, activityId, options);
    case "output":
      return outputDetail(row, activityId, options);
    case null:
      throw new FardeskError("not_found", `Activity ${activityId} has no detail`);
  }
}

export function buildDetail(lines: readonly TranscriptLine[], activityId: string, options: DetailOptions): ActivityDetail {
  return detailOfRows(buildRows(lines, options.cwd), activityId, options);
}

/** Sessions whose built rows are kept: the few a person has open, not every session the store knows. */
export const MAX_CACHED_SESSIONS = 8;

type CachedRows = { count: number; first: TranscriptLine | undefined; last: TranscriptLine | undefined; cwd: string; rows: Row[] };

export type DetailBuilder = (sessionId: string, lines: readonly TranscriptLine[], activityId: string, options: DetailOptions) => ActivityDetail;

/**
 * Like `buildDetail`, but opening one row after another in the same session maps the transcript once. The rows are
 * reused while the line count, the first and the last line object and the folder are the same: a transcript that grew
 * or was read again from the start is mapped anew.
 */
export function createDetailBuilder(): DetailBuilder {
  const cache = new Map<string, CachedRows>();
  return (sessionId, lines, activityId, options) => {
    const first = lines[0];
    const last = lines.at(-1);
    let entry = cache.get(sessionId);
    if (entry?.count !== lines.length || entry.first !== first || entry.last !== last || entry.cwd !== options.cwd) {
      entry = { count: lines.length, first, last, cwd: options.cwd, rows: buildRows(lines, options.cwd) };
    }
    cache.delete(sessionId);
    cache.set(sessionId, entry);
    if (cache.size > MAX_CACHED_SESSIONS) cache.delete(cache.keys().next().value as string);
    return detailOfRows(entry.rows, activityId, options);
  };
}
