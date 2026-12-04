// The coordinator tool that files a bug report (feature "bug-reports", #219): drafted from a failure record or a
// description, scrubbed on this computer, checked against the open issues, shown whole to the owner, posted only after his
// tap (bugReport/flow.ts). A report built from a record that was posted notes the issue on that record.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { MAX_TITLE_CHARS } from "../bugReport/build.js";
import { fileReport } from "../bugReport/flow.js";
import type { FiledReport } from "../bugReport/flow.js";
import { FardeskError } from "../core/errors.js";
import { answer, machine } from "./toolKit.js";
import type { ToolFactory } from "./toolKit.js";
import { checkedId, failureIdSchema } from "./toolsFailure.js";
import type { CoordinatorBackend, FailureReading } from "./types.js";

/** Room for what happened, the steps and what was expected; a report is no log. */
const MAX_DESCRIPTION_CHARS = 4000;

const DESCRIPTION =
  "File a bug report about Fardesk itself in its GitHub repository, in general words only. title: one short line. description: what failed, the steps, what was expected; never names, machine names, addresses, folders, accounts or tokens of the owner (say \"a computer\", \"a project folder\", \"the phone\"). machine and failureId (both, or neither): a failure record whose route, answer, error and versions go in, made general. The text is checked on this computer: a line with a private value is refused by its number, then rewrite that line and call again. Before the owner is asked, the open issues of the repository are searched with a few checked words of the title (read only, as the owner's GitHub account); the owner sees the whole text on his phone and nothing is posted unless he taps Send (a new issue) or Add to #N (one comment on a match); he may also type a new text. A record that already names its issue is not searched again: the owner is only asked whether to add a comment there. Without the GitHub command line the answer is a link that he opens himself; without a repository, the text to give him.";

type FromRecord = { machine: string; failureId: string; failure: FailureReading };

/** After a post, the record the report was built from keeps the issue's address; a failed note never undoes the post. */
async function noteOnRecord(backend: CoordinatorBackend, record: FromRecord, filed: FiledReport): Promise<string> {
  const { issue } = filed;
  if (issue === null || record.failure["issue"] === issue) return filed.text;
  try {
    await backend.noteFailureIssue(record.machine, record.failureId, issue, record.failure["foundOn"] !== undefined);
    return `${filed.text}\n\nThe failure record ${record.failureId} now notes ${issue}, so it is not reported twice.`;
  } catch (error) {
    return `${filed.text}\n\nThe failure record ${record.failureId} could not note the issue (${error instanceof Error ? error.message : String(error)}).`;
  }
}

export const reportBug: ToolFactory = (backend) =>
  tool(
    "report_bug",
    DESCRIPTION,
    {
      title: z.string().min(1).max(MAX_TITLE_CHARS),
      description: z.string().min(1).max(MAX_DESCRIPTION_CHARS),
      machine: machine.optional(),
      failureId: failureIdSchema.optional(),
    },
    async (args) =>
      answer(async () => {
        if ((args.machine === undefined) !== (args.failureId === undefined)) {
          throw new FardeskError("invalid_request", "name both machine and failureId (a report from that failure record), or neither (a report from the description alone)");
        }
        if (args.machine === undefined || args.failureId === undefined) return (await fileReport(backend.bugReports, { title: args.title, description: args.description })).text;
        const failureId = checkedId(args.failureId);
        const failure = await backend.readFailure(args.machine, failureId);
        const filed = await fileReport(backend.bugReports, { title: args.title, description: args.description, failure });
        return noteOnRecord(backend, { machine: args.machine, failureId, failure }, filed);
      }),
  );
