// One failure record (feature "failure-records", #218): what a failed request was, how it failed and what happened just
// before it, written on the computer where it failed. A model reads it and it may later go into a bug report, so it holds
// no token, no header, no environment and no whole message text (failures/build.ts decides what goes in).
import { z } from "zod";

/** The file in the state folder; mode 600 like every state file (core/jsonState.ts). */
export const FAILURES_FILE = "failures.json";
/** How many records a computer keeps: the newest ones. */
export const MAX_FAILURES = 50;

const choiceValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** The address of one GitHub issue: its repository ("owner/name") and its number, nothing after it. */
export const ISSUE_ADDRESS = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9]\d{0,9})$/u;
/** The longest issue address a record keeps. */
const MAX_ISSUE_CHARS = 300;
export const issueAddressSchema = z.string().max(MAX_ISSUE_CHARS).regex(ISSUE_ADDRESS, "an issue address is https://github.com/<owner>/<name>/issues/<number>");
/** POST /v1/failures/:id/issue (feature "bug-reports"): the issue the record was reported in. */
export const failureIssueRequestSchema = z.object({ issue: issueAddressSchema });

export const failureRecordSchema = z.object({
  /** What the error answer carried as `failureId`: "f-" and 16 hex characters. */
  id: z.string().min(1),
  /** When it failed first. */
  at: z.string().min(1),
  /** Method and path, without the query: "POST /v1/sessions/new". */
  route: z.string().min(1),
  status: z.number().int(),
  /** The error code and message of the answer: what the owner saw. */
  code: z.string().min(1),
  message: z.string(),
  /** The error behind it: for an internal error the real one, which the answer does not show. */
  error: z.object({ name: z.string(), message: z.string(), code: z.string().nullable(), cause: z.string().nullable() }),
  /** Only when a process caused it: how it ended and the first lines it wrote to its error output. */
  process: z.object({ exit: z.string(), lines: z.array(z.string()) }).optional(),
  /** What the request chose (folder, agent, model, the first 200 characters of a message, ...): an allowlist, never the whole body. */
  choices: z.record(z.string(), choiceValueSchema),
  /** This daemon, Node, the system, and each coding agent with its version (null when not known). */
  versions: z.object({ daemon: z.string(), node: z.string(), platform: z.string(), agents: z.record(z.string(), z.string().nullable()) }),
  /** The newest log lines of the daemon before it failed, oldest first. */
  log: z.array(z.string()),
  /** How often the same failure came again right after (same route, code and message within a minute), and when last. */
  repeats: z.number().int().min(0),
  lastAt: z.string().min(1),
  /**
   * The issue it was reported in (feature "bug-reports", an addition): written after report_bug posted a report built from
   * this record, as a new issue or a comment. Absent: not reported. A reader that does not know it drops it.
   */
  issue: z.string().optional(),
});

export type FailureRecord = z.infer<typeof failureRecordSchema>;
/** A record before the store gives it an id and its times. */
export type FailureDraft = Omit<FailureRecord, "id" | "at" | "repeats" | "lastAt">;

export const failureFileSchema = z.object({ records: z.array(failureRecordSchema) });
