// How a bug report reaches GitHub (feature "bug-reports", #219): through the GitHub command line where it is logged in on
// this computer, else as a link the owner opens himself. The command line is asked whether it is logged in (`gh auth
// status`, which only reads), searched for open issues about the same thing (`gh search issues`, which only reads), and,
// after the owner tapped, told to create exactly one issue or to add exactly one comment to an open one. Nothing else.
import { z } from "zod";
import { runCommand, runCommandWithInput } from "../config/bind.js";
import type { RunCommand, RunWithInput } from "../config/bind.js";
import { FardeskError } from "../core/errors.js";
import { ISSUE_ADDRESS } from "../failures/record.js";
import { MAX_TITLE_CHARS, reportText } from "./build.js";
import type { BugReport } from "./build.js";
import { MAX_SEARCH_RESULTS } from "./search.js";
import type { BugReportSearcher, IssueMatch } from "./search.js";

export const GH_COMMAND = "gh";
/** Browsers and GitHub open longer links unreliably: a link is cut to this many characters. */
export const MAX_LINK_CHARS = 8000;
const CUT_NOTE = "\n\n(The text was cut to fit the link: paste the rest from the Coordinator's answer.)";
/** How much of the body is dropped per step while the link is too long. */
const CUT_STEP_CHARS = 200;

/** Posts a report; `loggedIn` says whether it can. Tests replace it by a fake: no test posts. */
export type BugReportPoster = {
  loggedIn(): Promise<boolean>;
  /** Creates one issue and answers its address. */
  post(repository: string, report: BugReport): Promise<string>;
  /** Adds the whole text (title line and body) as one comment to an issue and answers the comment's address. */
  comment(repository: string, issue: number, report: BugReport): Promise<string>;
};

export type GhCommands = { run: RunCommand; runWithInput: RunWithInput };

const lastLine = (output: string): string => output.split("\n").map((line) => line.trim()).filter((line) => line !== "").at(-1) ?? "";

const cannotPost = (error: unknown): FardeskError =>
  new FardeskError("internal", `the GitHub command line could not post the bug report: ${error instanceof Error ? error.message : String(error)}`);

export function createGhPoster(commands: GhCommands = { run: runCommand, runWithInput: runCommandWithInput }): BugReportPoster {
  const posting = async (args: string[], body: string): Promise<string> => lastLine(await commands.runWithInput(GH_COMMAND, args, body).catch((error: unknown) => Promise.reject(cannotPost(error))));
  return {
    loggedIn: async () => commands.run(GH_COMMAND, ["auth", "status"]).then(() => true, () => false),
    post: async (repository, report) => posting(["issue", "create", "--repo", repository, "--title", report.title, "--body-file", "-"], report.body),
    comment: async (repository, issue, report) => posting(["issue", "comment", String(issue), "--repo", repository, "--body-file", "-"], reportText(report)),
  };
}

/** An issue's address as its repository ("owner/name") and number; null for anything else (a pull request, a comment, another site). */
export function issueOf(address: string): { repository: string; number: number } | null {
  const match = ISSUE_ADDRESS.exec(address);
  return match?.[1] === undefined || match[2] === undefined ? null : { repository: match[1], number: Number(match[2]) };
}

const foundSchema = z.object({ number: z.number().int().positive(), title: z.string(), url: z.string() });

/** A title someone wrote on GitHub, as the card shows it: one line, cut short. */
const oneLine = (title: string): string => {
  const flat = title.replace(/\s+/gu, " ").trim();
  return flat.length > MAX_TITLE_CHARS ? `${flat.slice(0, MAX_TITLE_CHARS)}...` : flat;
};

/** The open issues of the repository whose titles hold every word, best match first: number, title and address only. */
export function createGhSearcher(commands: Pick<GhCommands, "run"> = { run: runCommand }): BugReportSearcher {
  return {
    async search(repository, words): Promise<IssueMatch[]> {
      const args = ["search", "issues", "--repo", repository, "--state", "open", "--match", "title", "--limit", String(MAX_SEARCH_RESULTS), "--json", "number,title,url", "--", ...words];
      const output = await commands.run(GH_COMMAND, args);
      let parsed: unknown;
      try {
        parsed = JSON.parse(output);
      } catch {
        parsed = null;
      }
      if (!Array.isArray(parsed)) throw new FardeskError("internal", "the GitHub command line answered the search with an unexpected text");
      return parsed.flatMap((entry) => {
        const found = foundSchema.safeParse(entry);
        if (!found.success) return [];
        const issue = issueOf(found.data.url);
        const here = issue !== null && issue.number === found.data.number && issue.repository.toLowerCase() === repository.toLowerCase();
        return here ? [{ number: found.data.number, title: oneLine(found.data.title), url: found.data.url }] : [];
      }).slice(0, MAX_SEARCH_RESULTS);
    },
  };
}

const linkOf = (repository: string, title: string, body: string): string => `https://github.com/${repository}/issues/new?${new URLSearchParams({ title, body }).toString()}`;

/** GitHub's new-issue form of the repository with the title and body filled in; a long body is cut and says so. */
export function newIssueLink(repository: string, report: BugReport): string {
  let link = linkOf(repository, report.title, report.body);
  for (let keep = report.body.length - CUT_STEP_CHARS; link.length > MAX_LINK_CHARS && keep > 0; keep -= CUT_STEP_CHARS) {
    link = linkOf(repository, report.title, `${report.body.slice(0, keep)}${CUT_NOTE}`);
  }
  return link;
}
