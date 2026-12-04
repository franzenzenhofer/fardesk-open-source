// The way of one bug report (feature "bug-reports", #219): built and scrubbed (build.ts), then, with a repository and a
// logged-in GitHub command line, the open issues are searched for one about the same thing (search.ts), and the report is
// shown whole to the owner through the question gate (question.ts) and posted only after his tap: as a new issue, or as
// one comment on a match. A failure record that already names its issue is not searched again: the owner is asked only
// whether to add a comment there. A typed edit is scrubbed again and asked again; a hit never reaches the poster. Without
// the command line the owner gets a prefilled new-issue link, without a repository the text to copy. Every answer says
// whether anything was posted and what the search did.
import { FardeskError } from "../core/errors.js";
import type { BrokerAnswer } from "../permissions/broker.js";
import { buildReport, reportText } from "./build.js";
import type { BugReport, ReportVersions } from "./build.js";
import { issueOf, newIssueLink } from "./gh.js";
import type { BugReportPoster } from "./gh.js";
import { cardFor, decide, notedCard, questionFor, DO_NOT_SEND } from "./question.js";
import type { Card, OwnerQuestion, Target } from "./question.js";
import { refusalText, scrub } from "./scrub.js";
import type { KnownValues } from "./scrub.js";
import { lookForIssues } from "./search.js";
import type { BugReportSearcher } from "./search.js";

export type { BugReportPoster } from "./gh.js";
export type { BugReportSearcher } from "./search.js";
export type { OwnerQuestion, QuestionOption } from "./question.js";
export { addTo, DO_NOT_SEND, SEND } from "./question.js";

/** How often the owner may type a new text before the tool gives up asking. */
export const MAX_ROUNDS = 5;
const NOTHING_POSTED = "Nothing was posted.";

/** What a report needs of the computer: where it goes, what the scrubber knows, the versions, the owner, the poster, the searcher. */
export type BugReportDesk = {
  /** "owner/name" on GitHub; null: none is set. */
  repository: string | null;
  known(): Promise<KnownValues>;
  versions(): ReportVersions;
  /** Asks the owner in the Coordinator's chat and resolves with his answer. */
  ask(question: OwnerQuestion): Promise<BrokerAnswer>;
  poster: BugReportPoster;
  searcher: BugReportSearcher;
};

export type ReportRequest = { title: string; description: string; failure?: Record<string, unknown> | undefined };
/** The answer for the Coordinator, and the address of the issue the text went to (a new one or a commented one); null: nothing was posted. */
export type FiledReport = { text: string; issue: string | null };

async function post(poster: BugReportPoster, target: Target, report: BugReport): Promise<FiledReport> {
  if (target.kind === "issue") {
    const url = await poster.post(target.repository, report);
    return { text: `Posted the bug report: ${url}`, issue: url };
  }
  const url = await poster.comment(target.repository, target.number, report);
  return { text: `Added the bug report as one comment on #${String(target.number)} (${target.url}): ${url}`, issue: target.url };
}

/** Asks until the owner taps a way to post, declines or stops answering; an edit with a hit is refused and the text before it asked again. */
async function askAndPost(desk: BugReportDesk, card: Card, first: BugReport, known: KnownValues): Promise<FiledReport> {
  let report = first;
  let problem: string | null = null;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const decision = decide(await desk.ask(questionFor(card, report, problem)), card.ways);
    if (decision.kind === "stop") return { text: decision.text, issue: null };
    if (decision.kind === "post") return post(desk.poster, decision.target, report);
    const edited = { title: report.title, body: decision.body };
    const checked = scrub(reportText(edited), known);
    report = checked.clean ? edited : report;
    problem = checked.clean ? null : refusalText(checked.hits);
  }
  return { text: `The owner changed the text ${String(MAX_ROUNDS)} times without choosing a way to post or ${DO_NOT_SEND}. ${NOTHING_POSTED} Ask him what the report should say.`, issue: null };
}

const noRepository = (text: string): string =>
  `No repository is set for bug reports on this computer (coordinator.bugReports.repository in config.json), so nothing was posted. Give the owner this text to copy:\n\n${text}`;

const linkAnswer = (repository: string, report: BugReport, text: string): string =>
  `The GitHub command line is not logged in on this computer, so nothing was posted. Nothing was searched either: open issues about the same thing are looked for only with a logged-in command line. Give the owner this link: it opens a new issue in ${repository} with the text filled in, and he posts it himself.\n${newIssueLink(repository, report)}\n\nThe text:\n\n${text}`;

/** The issue a failure record already names (feature "bug-reports"); null: the record was not reported, or there is none. */
const notedIssueOf = (failure: Record<string, unknown> | undefined): string | null => (typeof failure?.["issue"] === "string" ? failure["issue"] : null);

/** A record that was already reported: no search, only "Add to #N" there; without the command line the address to add it himself. */
async function addToNoted(desk: BugReportDesk, noted: string, built: { text: string; report: BugReport }, known: KnownValues): Promise<FiledReport> {
  const issue = issueOf(noted);
  if (issue === null) return { text: `This failure record names ${noted} as its issue, which is no GitHub issue address this tool can comment on. ${NOTHING_POSTED} Tell the owner.`, issue: null };
  if (!(await desk.poster.loggedIn())) {
    return { text: `This failure was already reported in ${noted}. The GitHub command line is not logged in on this computer, so nothing was posted and nothing was searched. Give the owner that address: he adds the text there himself.\n\nThe text:\n\n${built.text}`, issue: null };
  }
  const filed = await askAndPost(desk, notedCard({ ...issue, url: noted }), built.report, known);
  return { ...filed, text: `${filed.text}\n\nThis failure was already reported in ${noted}, so no open issues were searched for.` };
}

/** Builds, checks and files one report; a private value in the Coordinator's text refuses it before the owner is asked. */
export async function fileReport(desk: BugReportDesk, request: ReportRequest): Promise<FiledReport> {
  const known = await desk.known();
  const built = buildReport({ ...request, versions: desk.versions() }, known);
  if (!built.ok) throw new FardeskError("invalid_request", `${built.refusal} Nothing was shown to the owner and nothing was posted: call report_bug again with those lines rewritten.`);
  if (desk.repository === null) return { text: noRepository(built.text), issue: null };
  const noted = notedIssueOf(request.failure);
  if (noted !== null) return addToNoted(desk, noted, built, known);
  if (!(await desk.poster.loggedIn())) return { text: linkAnswer(desk.repository, built.report, built.text), issue: null };
  const search = await lookForIssues(desk.searcher, desk.repository, built.report.title, known);
  const filed = await askAndPost(desk, cardFor(desk.repository, search.matches), built.report, known);
  return { ...filed, text: `${filed.text}\n\n${search.note}` };
}
