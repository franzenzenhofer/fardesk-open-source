// The bug report builder (feature "bug-reports", #219): a report is the Coordinator's title and description plus an
// ALLOWLIST of a failure record's fields (failures/record.ts): the route, the status, the code and message the owner saw,
// the error's name, code and message, and the versions. Nothing else of a record goes in (no choices, no log, no process
// lines, no cause, no id, no field a newer machine adds). Those record texts were written by a daemon, so they are made
// general here: tokens redacted, folders cut to "a project folder", computers to "a computer", and so on. The
// Coordinator's own words are not changed: the whole text is scrubbed (scrub.ts) and a hit refuses the report.
import { redact } from "../failures/redact.js";
import { refusalText, rulesFor, scrub, spansIn } from "./scrub.js";
import type { KnownValues, Rule, ScrubHit } from "./scrub.js";

export type ReportVersions = { daemon: string; node: string; platform: string; agents: Record<string, string | null> };
/** `failure`: a failure record as its machine answered it (read tolerantly); `versions`: this computer's, used without a record's. */
export type ReportInput = { title: string; description: string; failure?: Record<string, unknown> | undefined; versions: ReportVersions };
export type BugReport = { title: string; body: string };
export type BuildResult = { ok: true; report: BugReport; text: string } | { ok: false; text: string; hits: ScrubHit[]; refusal: string };

/** The longest title GitHub shows whole in a list. */
export const MAX_TITLE_CHARS = 120;
/** The longest field of a record a report keeps. */
const FIELD_CHARS = 500;
const FOOTER = "Drafted by the Fardesk Coordinator and checked on the computer for names, addresses, folders and tokens.";
/** A path under a home, written out or with "~": cut whole, to the next space or quote. */
const HOME_PATH = /(?:~\/|\/(?:Users|home)\/)[^\s"'`,;)\]}]*/giu;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu;
const PROJECT_FOLDER = "a project folder";

/** The text the owner sees and approves, and whose line numbers a refusal names: the title line, an empty line, the body. */
export const reportText = (report: BugReport): string => `Title: ${report.title}\n\n${report.body}`;

/** The first span of each place: the longest one where several start together; overlapping later ones are dropped. */
function separate(spans: ReturnType<typeof spansIn>): ReturnType<typeof spansIn> {
  const kept: ReturnType<typeof spansIn> = [];
  for (const span of spans) if (kept.every((other) => span.start >= other.end)) kept.push(span);
  return kept;
}

/** A text a daemon wrote, in general words: one line, tokens redacted, every known or private-shaped value replaced. */
function general(text: string, rules: readonly Rule[]): string {
  const flat = redact(text, []).replace(/\s+/gu, " ").trim().replace(HOME_PATH, PROJECT_FOLDER);
  let result = flat;
  for (const span of separate(spansIn(flat, rules)).toReversed()) result = `${result.slice(0, span.start)}${span.rule.replacement}${result.slice(span.end)}`;
  return result.length > FIELD_CHARS ? `${result.slice(0, FIELD_CHARS)}...` : result;
}

const stringOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const objectOf = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function answerLine(record: Record<string, unknown>, rules: readonly Rule[]): string | null {
  const status = typeof record["status"] === "number" ? String(record["status"]) : null;
  const code = stringOf(record["code"]);
  const message = stringOf(record["message"]);
  const head = [status, code].filter((part) => part !== null).join(" ");
  if (head === "" && message === null) return null;
  return `- Answer: ${[head, message === null ? null : general(message, rules)].filter((part) => part !== null && part !== "").join(": ")}`;
}

function errorLine(record: Record<string, unknown>, rules: readonly Rule[]): string | null {
  const error = objectOf(record["error"]);
  if (error === null) return null;
  const name = stringOf(error["name"]) ?? "Error";
  const code = stringOf(error["code"]);
  const message = stringOf(error["message"]);
  const head = general(code === null ? name : `${name} (${code})`, rules);
  return `- Error: ${message === null ? head : `${head}: ${general(message, rules)}`}`;
}

function failureSection(record: Record<string, unknown>, rules: readonly Rule[]): string[] {
  const route = stringOf(record["route"]);
  const lines = [route === null ? null : `- Request: ${general(route.replace(UUID, ":id"), rules)}`, answerLine(record, rules), errorLine(record, rules)];
  const kept = lines.filter((line): line is string => line !== null);
  return kept.length === 0 ? [] : ["## Failure", "", ...kept, ""];
}

/** The record's versions when it has them (they are the failing machine's), else this computer's. */
function versionsOf(record: Record<string, unknown> | undefined, own: ReportVersions): ReportVersions {
  const versions = objectOf(record?.["versions"]);
  if (versions === null) return own;
  const agents = Object.fromEntries(Object.entries(objectOf(versions["agents"]) ?? {}).map(([id, version]) => [id, stringOf(version)]));
  return { daemon: stringOf(versions["daemon"]) ?? own.daemon, node: stringOf(versions["node"]) ?? own.node, platform: stringOf(versions["platform"]) ?? own.platform, agents };
}

function versionSection(versions: ReportVersions, rules: readonly Rule[]): string[] {
  const agents = Object.entries(versions.agents).flatMap(([id, version]) => (version === null ? [] : [`- ${id} ${version}`]));
  const lines = [`- Fardesk ${versions.daemon}`, `- Node ${versions.node}`, `- System ${versions.platform}`, ...agents];
  return ["## Versions", "", ...lines.map((line) => general(line, rules)), ""];
}

/** The report, or the refusal when the scrubber finds a private value in it (by line, never the value). */
export function buildReport(input: ReportInput, known: KnownValues): BuildResult {
  const rules = rulesFor(known);
  const title = input.title.replace(/\s+/gu, " ").trim().slice(0, MAX_TITLE_CHARS);
  const record = input.failure;
  const body = [input.description.trim(), "", ...(record === undefined ? [] : failureSection(record, rules)), ...versionSection(versionsOf(record, input.versions), rules), FOOTER].join("\n");
  const report = { title, body };
  const text = reportText(report);
  const checked = scrub(text, known);
  return checked.clean ? { ok: true, report, text } : { ok: false, text, hits: checked.hits, refusal: refusalText(checked.hits) };
}
