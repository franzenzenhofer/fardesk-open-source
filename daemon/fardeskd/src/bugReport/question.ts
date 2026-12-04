// The owner's question card of a bug report (feature "bug-reports", #219): where the report can go, as options, with the
// whole text as the preview of the first one (the app shows a single preview once, in full, above the buttons). Send makes
// a new issue; "Add to #N" adds the text as one comment to an open issue the search found, or to the issue the failure
// record already names; Do not send posts nothing. Any other answer is a typed new text.
import type { BrokerAnswer } from "../permissions/broker.js";
import { reportText } from "./build.js";
import type { BugReport } from "./build.js";
import type { IssueMatch } from "./search.js";

export const SEND = "Send";
export const DO_NOT_SEND = "Do not send";
/** How many matches of the search the card offers as their own options (a question has at most four). */
export const MAX_OFFERED = 2;
const HEADER = "Bug report";
const NOTHING_POSTED = "Nothing was posted.";
const TYPE_TO_CHANGE = "Read the whole text first. To change it, type the new text of the report (the title stays); it is checked again.";

/** An AskUserQuestion input, as Claude Code would send it: the phone shows it like any question, previews whole. */
export type QuestionOption = { label: string; description?: string; preview?: string };
export type OwnerQuestion = { questions: { question: string; header?: string; multiSelect: boolean; options: QuestionOption[] }[] };

/** Where the text goes: a new issue in the repository, or one comment on an issue there. */
export type Target = { kind: "issue"; repository: string } | { kind: "comment"; repository: string; number: number; url: string; title: string | null };
/** One way the card offers: the button and where it posts. */
export type Way = { label: string; description: string; target: Target };

export const addTo = (number: number): string => `Add to #${String(number)}`;

const commentWay = (target: Extract<Target, { kind: "comment" }>): Way => ({
  label: addTo(target.number),
  description: `Posts the text below as one comment on #${String(target.number)} in ${target.repository}${target.title === null ? "" : `: "${target.title}"`}, with the GitHub command line of this computer.`,
  target,
});

/** What the card asks and the ways it offers before Do not send. */
export type Card = { ask: string; ways: Way[] };

/** Send, then "Add to #N" for the first matches of the search, each named by number and title in the question. */
export function cardFor(repository: string, matches: readonly IssueMatch[]): Card {
  const offered = matches.slice(0, MAX_OFFERED);
  const send: Way = { label: SEND, description: `Posts the text below as a new issue in ${repository} with the GitHub command line of this computer.`, target: { kind: "issue", repository } };
  const ways = [send, ...offered.map((match) => commentWay({ kind: "comment", repository, number: match.number, url: match.url, title: match.title }))];
  const named = offered.map((match) => `#${String(match.number)} "${match.title}"`).join("; ");
  const ask = offered.length === 0
    ? `Post this bug report as a new issue in ${repository}?`
    : `Post this bug report in ${repository}? Open issues that may be about the same thing: ${named}. ${SEND} makes a new issue, "Add to #N" adds the text as one comment to that issue.`;
  return { ask: `${ask} ${TYPE_TO_CHANGE}`, ways };
}

/** Only "Add to #N" for the issue the failure record already names. */
export function notedCard(issue: { repository: string; number: number; url: string }): Card {
  return { ask: `This failure was already reported in ${issue.url}. Add this text there as one comment? ${TYPE_TO_CHANGE}`, ways: [commentWay({ kind: "comment", ...issue, title: null })] };
}

export function questionFor(card: Card, report: BugReport, problem: string | null): OwnerQuestion {
  const options = card.ways.map((way, index): QuestionOption => ({ label: way.label, description: way.description, ...(index === 0 ? { preview: reportText(report) } : {}) }));
  return { questions: [{ question: problem === null ? card.ask : `Your text was not taken. ${problem} ${card.ask}`, header: HEADER, multiSelect: false, options: [...options, { label: DO_NOT_SEND, description: "Nothing is posted." }] }] };
}

export type Decision = { kind: "post"; target: Target } | { kind: "stop"; text: string } | { kind: "edit"; body: string };

const noteOf = (notes: readonly (string | null)[] | undefined): string | null => notes?.find((note): note is string => note !== null && note.trim() !== "") ?? null;

export function decide(answer: BrokerAnswer, ways: readonly Way[]): Decision {
  if (answer.state === "chat") return { kind: "stop", text: `The owner wants to talk about the bug report first${answer.message === undefined ? "" : `: ${answer.message}`}. ${NOTHING_POSTED}` };
  if (answer.state !== "answered") return { kind: "stop", text: `The question about the bug report ended without an answer (${answer.state}). ${NOTHING_POSTED}` };
  const chosen = (answer.answers?.[0] ?? answer.option).trim();
  if (chosen === DO_NOT_SEND) return { kind: "stop", text: `The owner chose not to send the bug report. ${NOTHING_POSTED}` };
  const way = ways.find((candidate) => candidate.label === chosen);
  if (way === undefined) return { kind: "edit", body: chosen };
  const note = noteOf(answer.notes);
  return note === null ? { kind: "post", target: way.target } : { kind: "stop", text: `The owner chose ${way.label} and added a note: ${note}. ${NOTHING_POSTED} Change the report as the note says and call report_bug again.` };
}
